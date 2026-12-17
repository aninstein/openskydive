import Foundation
import Security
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
struct OnlineReference: Decodable, Equatable {
    let provider: Provider
    let model, fingerprint: String
    let images: Bool
    var fields: JSON { ["provider":provider.rawValue,"model":model,"fingerprint":fingerprint,"images":images] }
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

    init(_ provider: Provider) {
        self.provider = provider
        (base,model) = provider.defaults
        key = ""
    }
    var reference: OnlineReference {
        let identity = [provider.rawValue, base, model, String(images), revision.uuidString].joined(separator:"\n")
        let digest = SHA256.hash(data: Data(identity.utf8)).map { String(format:"%02x",$0) }.joined()
        return OnlineReference(provider:provider,model:model,fingerprint:digest,images:images)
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

    private static func query(_ provider:Provider) -> JSON {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrService as String:(Bundle.main.bundleIdentifier ?? "io.github.aninstein.openskydive") + ".online",
         kSecAttrAccount as String:provider.rawValue]
    }
    static func read(_ provider: Provider) throws -> OnlineProfile? {
        var query = query(provider)
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary,&item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data,
              let profile = try? JSONDecoder().decode(Self.self,from:data), profile.provider == provider
        else { throw Failure("无法读取钥匙串，请检查访问权限。") }
        return profile
    }
    func save() throws {
        _ = try endpoint()
        var attrs = Self.query(provider)
        let payload = try JSONEncoder().encode(self)
        attrs[kSecValueData as String] = payload
        var status = SecItemAdd(attrs as CFDictionary,nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(Self.query(provider) as CFDictionary,[kSecValueData as String:payload] as CFDictionary)
        }
        guard status == errSecSuccess else { throw Failure("无法保存到登录钥匙串。") }
    }
    static func remove(_ provider:Provider) throws {
        let result = SecItemDelete(query(provider) as CFDictionary)
        guard [errSecSuccess,errSecItemNotFound].contains(result) else { throw Failure("未能删除钥匙串中的配置。") }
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
        let (bytes,response) = try await session.bytes(for:req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw Failure("API \(code)") }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 1_048_576 else { throw Failure("API 返回过长。") }
            data.append(byte)
        }
        return try Self.response(data,status:code)
    }
}
