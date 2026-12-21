import Foundation
import CryptoKit

enum Provider: String, Codable, CaseIterable {
    case deepseek = "DeepSeek", glm = "智谱 GLM", gemini = "Google Gemini", grok = "xAI Grok"
    case openai = "OpenAI", custom = "自定义兼容接口"

    var defaults: (String,String) {
        switch self {
        case .deepseek: return ("https://api.deepseek.com", "deepseek-flash")
        case .glm: return ("https://open.bigmodel.cn/api/paas/v4", "glm-5.4")
        case .gemini: return ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-4-hydrogen")
        case .grok: return ("https://api.x.ai/v1", "grok-4.7")
        case .openai: return ("https://api.openai.com/v1", "gpt-4.1-mini")
        case .custom: return ("","")
        }
    }
}

// The queue only receives this reference. Keys and URLs stay in the native client.
enum ModelRole: String, Codable, CaseIterable {
    case chat = "对话", vision = "桌面视觉"
}

// Only nonsecret references are persisted in preferences.
struct ModelAssignments: Codable {
    private var profiles: [OnlineReference] = []
    private var active: [String:String] = [:]
    private static let key = "model.assignments.v2"

    static func load(_ defaults: UserDefaults = .standard) -> Self {
        var value = defaults.data(forKey:key).flatMap { try? JSONDecoder().decode(Self.self,from:$0) } ?? Self()
        if defaults === UserDefaults.standard, let stored = try? OnlineProfile.store.read() {
            value.profiles = stored.map { $0.reference }
        }
        return value
    }
    func save(_ defaults: UserDefaults = .standard) {
        defaults.set(try? JSONEncoder().encode(self),forKey:Self.key)
    }
    func options(_ role: ModelRole) -> [OnlineReference] {
        profiles.filter { ($0.vision == true) == (role == .vision) }
    }
    func selected(_ role: ModelRole) -> OnlineReference? {
        options(role).first { $0.fingerprint == active[role.rawValue] }
    }
    mutating func select(_ role: ModelRole, _ ref: OnlineReference?) {
        if let ref {
            guard (ref.vision == true) == (role == .vision) else { return }
            profiles.removeAll { $0.slot == ref.slot }
            profiles.append(ref)
        }
        active[role.rawValue] = ref?.fingerprint
    }
    mutating func remove(_ role: ModelRole, _ ref: OnlineReference) {
        profiles.removeAll { $0 == ref }
        if active[role.rawValue] == ref.fingerprint { active.removeValue(forKey:role.rawValue) }
    }
}

struct OnlineReference: Codable, Equatable, Identifiable {
    var role:ModelRole { vision == true ? .vision : .chat }
    var id:String { slot }
    let provider: Provider
    let model, fingerprint: String
    let images: Bool
    var vision: Bool? = nil
    var slot: String { (vision == true ? "vision/" : "chat/") + provider.rawValue + "/" + model }
    var fields: JSON {
        var result: JSON = ["provider":provider.rawValue,"model":model,"fingerprint":fingerprint,"images":images]
        if vision == true { result["vision"] = true }
        return result
    }
}

final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session:URLSession, task:URLSessionTask, willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest, completionHandler:@escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct OnlineProfile: Codable {
    let provider: Provider
    var base, model, key: String
    var images = false
    var revision = UUID()
    var vision: Bool?

    init(_ provider: Provider) {
        self.provider = provider
        (base,model) = provider.defaults
        key = ""
    }
    var reference: OnlineReference {
        let identity = [provider.rawValue, base, model, String(images), revision.uuidString].joined(separator:"\n")
        let digest = SHA256.hash(data: Data(identity.utf8)).map { String(format:"%02x",$0) }.joined()
        return OnlineReference(provider:provider,model:model,fingerprint:digest,images:images,vision:vision)
    }

    func endpoint() throws -> URL {
        guard provider == .custom || base == provider.defaults.0,
              let url = URL(string:base), url.scheme == "https", let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              !base.contains("\\"), base.count <= 360, base.unicodeScalars.allSatisfy({ $0.value > 32 && $0.value < 127 })
        else { throw Failure("请填写 HTTPS Base URL，不含用户名、参数或密钥。") }
        guard !model.isEmpty, model.count <= 120, !key.isEmpty, key.count <= 4096,
              (key+model).unicodeScalars.allSatisfy({ $0.value > 32 && $0.value < 127 })
        else { throw Failure("请核对模型 ID 和 API Key，不能包含空格或换行。") }
        return url.path.hasSuffix("/chat/completions") ? url : url.appendingPathComponent("chat/completions")
    }

    static let store = ProfileFile(directory:URL.applicationSupportDirectory.appendingPathComponent("OpenSkydive"))
    static func read(_ provider: Provider, vision:Bool = false, matching ref:OnlineReference? = nil) throws -> Self? {
        try store.read().last { $0.provider == provider && ($0.vision == true) == vision &&
            (ref == nil || $0.reference == ref) }
    }
    func save() throws { try Self.store.upsert(self) }
    static func remove(_ provider:Provider, vision:Bool = false, matching ref: OnlineReference? = nil) throws {
        if let profile = try read(provider,vision:vision,matching:ref) { try store.remove(profile.reference) }
    }

    func request(system:String, prompt:String, jpeg:String?) throws -> URLRequest {
        var req = URLRequest(url:try endpoint(),timeoutInterval:90)
        req.httpMethod = "POST"
        req.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
        req.setValue("application/json",forHTTPHeaderField:"Content-Type")
        var content: Any = prompt
        if images, let jpeg {
            content = [["type":"text","text":prompt],
                       ["type":"image_url","image_url":["url":"data:image/jpeg;base64," + jpeg]]] as [JSON]
        }
        let messages: [JSON] = [["role":"system","content":system],["role":"user","content":content]]
        req.httpBody = try JSONSerialization.data(withJSONObject:["model":model,"messages":messages,"stream":false])
        return req
    }

    static func response(_ data:Data, status:Int) throws -> String {
        guard (200..<300).contains(status) else { throw Failure("API \(status)") }
        guard let body = try? JSONSerialization.jsonObject(with:data) as? JSON,
              let choices = body["choices"] as? [JSON], let message = choices.first?["message"] as? JSON,
              let text = message["content"] as? String, !text.isEmpty, text.utf8.count <= 8192
        else { throw Failure("API 返回格式异常，请核对模型和接口。") }
        return text
    }

    func complete(system:String, prompt:String, jpeg:String? = nil) async throws -> String {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration:config,delegate:NoRedirects(),delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        let req = try request(system:system,prompt:prompt,jpeg:jpeg)
        do {
            let (bytes,response) = try await session.bytes(for:req)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<300).contains(code) else { throw Failure("API \(code)") }
            var data = Data()
            for try await byte in bytes {
                guard data.count < 1_048_576 else { throw Failure("API 返回过长。") }
                data.append(byte)
            }
            return try Self.response(data,status:code)
        } catch let error as URLError {
            throw Failure(error.code == .timedOut ? "在线请求超时" : "在线服务连接失败")
        }
    }
}

// Machine-local only. Lock the directory for the complete read/modify/replace operation.
struct ProfileFile {
    let directory:URL
    var file:URL {directory.appendingPathComponent("online-credentials.json")}
    private let invalid = Failure("请检查本机在线模型配置文件的格式和权限。")
    func read() throws -> [OnlineProfile] {
        let fd = open(file.path,O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        if fd < 0 {
            if errno == ENOENT { return [] }
            throw invalid
        }
        let handle = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer {try? handle.close()}
        var info = stat()
        guard fstat(fd,&info)==0,info.st_mode & S_IFMT == S_IFREG,info.st_uid == getuid(),
              info.st_size <= 1048576,let data = try? handle.readToEnd(),
              let values = try? JSONDecoder().decode([OnlineProfile].self,from:data)
        else { throw invalid }
        return values
    }
    func upsert(_ value: OnlineProfile, replacing old:OnlineReference? = nil, inserting:Bool = false) throws {
        _ = try value.endpoint()
        try change { rows in
            if let old, !rows.contains(where:{ $0.reference == old }) {
                throw Failure("模型已被修改，请重新打开配置。")
            }
            if (inserting || old != nil), rows.contains(where:{ $0.reference.slot == value.reference.slot && $0.reference != old }) {
                throw Failure("该用途下已有同名模型，请在列表中编辑。")
            }
            rows.removeAll { $0.reference.slot == value.reference.slot || $0.reference == old }
            rows.append(value)
        }
    }
    func remove(_ ref: OnlineReference) throws {
        try change { $0.removeAll { $0.reference == ref } }
    }
    private func change(_ edit:(inout [OnlineProfile]) throws ->Void) throws {
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,
                                                attributes:[.posixPermissions:0o700])
        let lock = open(directory.path,O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_EXLOCK | O_NONBLOCK)
        guard lock >= 0 else { throw invalid }
        defer {close(lock)}
        var values = try read()
        try edit(&values)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted,.sortedKeys,.withoutEscapingSlashes]
        let data = try encoder.encode(values)
        guard data.count <= 1048576 else { throw invalid }
        let temp = directory.appendingPathComponent(".online-credentials."+UUID().uuidString)
        let fd = open(temp.path,O_WRONLY | O_CREAT | O_EXCL,0o600)
        guard fd >= 0 else { throw invalid }
        defer {unlink(temp.path)}
        let handle = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        try handle.write(contentsOf:data)
        try handle.close()
        guard rename(temp.path,file.path)==0 else { throw invalid }
    }
}
