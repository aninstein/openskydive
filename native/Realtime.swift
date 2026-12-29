import Foundation
import Security
import AppKit

enum LiveTransport: String, Codable, CaseIterable, Identifiable {
    case realtime, chat, responses, sash
    var id:String { rawValue }
    var title:String {
        switch self {
        case .realtime: return "Realtime · WebSocket"
        case .chat: return "Chat Completions · HTTPS"
        case .responses: return "Responses · HTTPS"
        case .sash: return "SASH · HTTPS"
        }
    }
    var path:String {
        switch self {
        case .realtime: return "/realtime"
        case .chat: return "/chat/completions"
        case .responses: return "/responses"
        case .sash: return ""
        }
    }
    var example:String {
        switch self {
        case .realtime: return "wss://api.openai.com/v1/realtime"
        case .sash: return "https://gateway.example.com"
        default: return "https://api.openai.com/v1"+path
        }
    }
    func normalize(_ value:String) throws -> String {
        let raw=value.trimmingCharacters(in:.whitespacesAndNewlines)
        guard var url=URLComponents(string:raw),url.host?.isEmpty==false,
              url.scheme=="https" || (self == .realtime && url.scheme=="wss"),
              url.user==nil,url.password==nil,url.query==nil,url.fragment==nil,
              !raw.contains("\\"),raw.count<2048,!raw.contains(where:{$0.isWhitespace}) else {
            throw Failure("请填写安全的服务地址，不含密钥、查询参数或片段。")
        }
        if self == .realtime { url.scheme="wss" }
        while url.percentEncodedPath.hasSuffix("/") { url.percentEncodedPath.removeLast() }
        if self != .sash {
            if url.percentEncodedPath.isEmpty { url.percentEncodedPath="/v1" }
            if url.percentEncodedPath.hasSuffix("/v1") { url.percentEncodedPath+=path }
        }
        guard let result=url.url else { throw Failure("请检查服务地址。") }
        return result.absoluteString
    }
}

struct RealtimeModel: Codable, Equatable, Identifiable {
    let id:String
    static let mini=Self("gpt-realtime-2.1-mini")
    static let standard=Self("gpt-realtime-2.1")
    static let motor=Self("openskydive-9b-preview")
    static let recommendations=[mini,standard,motor]
    private init(_ id:String){ self.id=id }
    init(validating value:String) throws {
        let name=value.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !name.isEmpty,name != "host",name.utf16.count<=256,
              !name.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains) else {
            throw Failure("请填写服务商提供的模型 ID。")
        }
        id=name
    }
    init(from decoder:Decoder) throws {
        try self.init(validating:decoder.singleValueContainer().decode(String.self))
    }
    func encode(to encoder:Encoder) throws {
        var data=encoder.singleValueContainer()
        try data.encode(id)
    }
    var title:String {
        switch self {
        case .motor: return "OpenSkydive-9B v0.2 Preview"
        case .mini: return "GPT-Realtime-2.1 mini"
        case .standard: return "GPT-Realtime-2.1"
        default: return id
        }
    }
    var detail: String {
        self == .motor ? "Approximate Labs 桌面动作模型，需要独立的 SASH 网关。适合指引和键鼠操作，不提供通用问答。" :
        self == .mini ? "适合日常问答、查找控件和短指令，优先考虑响应速度与成本。" :
            "适合核对复杂页面、跨窗口操作和多步任务。"
    }
}

// Only the native side resolves endpoints and credentials. Older selections
// omitted the transport and used the model name to indicate a SASH gateway.
struct RealtimeConfig: Codable, Equatable {
    var model: RealtimeModel?
    var revision = UUID()
    var endpoint: String?
    var transport: LiveTransport?
    var kind:LiveTransport { transport ?? (model == .motor ? .sash : .realtime) }
    func matches(_ other:Self) -> Bool { model == other.model && revision == other.revision && kind == other.kind }
    static func motorEndpoint(_ value:String) throws -> String { try LiveTransport.sash.normalize(value) }
    func address() throws -> String {
        let fallback = kind == .realtime ? LiveTransport.realtime.example : ""
        return try kind.normalize(endpoint ?? fallback)
    }
    func requestURL() throws -> URL {
        guard let model, var url=URLComponents(string:try address()) else { throw Failure("请先配置 Live 模型。") }
        if kind == .realtime {
            let allowed=CharacterSet.alphanumerics.union(CharacterSet(charactersIn:"-._~"))
            guard let encoded=model.id.addingPercentEncoding(withAllowedCharacters:allowed) else { throw Failure("模型 ID 无效。") }
            url.percentEncodedQuery="model="+encoded
        }
        guard let result=url.url else { throw Failure("请检查服务地址。") }
        return result
    }
    var account:String {
        let address=(try? self.address()) ?? ""
        if kind == .sash { return "motor:"+address }
        if address==kind.example { return "api.openai.com" }
        return kind.rawValue+":"+address
    }
    static var file: URL {
        URL.applicationSupportDirectory.appendingPathComponent("OpenSkydive/realtime.json")
    }
    static func load(from url: URL = file) -> Self {
        guard let data = try? Data(contentsOf:url),
              let value = try? JSONDecoder().decode(Self.self,from:data),
              value.model == nil || (try? value.requestURL()) != nil else { return Self() }
        return value
    }
    func save(to url: URL = file) throws {
        try FileManager.default.createDirectory(at:url.deletingLastPathComponent(),withIntermediateDirectories:true,
                                                attributes:[.posixPermissions:0o700])
        try JSONEncoder().encode(self).write(to:url,options:.atomic)
    }
}

enum RealtimeKey {
    static var environment: String? {
        let key = ProcessInfo.processInfo.environment["OPENSKYDIVE_OPENAI_API_KEY"]?.trimmingCharacters(in:.whitespacesAndNewlines)
        return key?.isEmpty == false ? key : nil
    }
    private static func query(_ account:String) -> [String:Any] { [
        kSecClass as String:kSecClassGenericPassword,
        kSecAttrService as String:"io.github.aninstein.openskydive.realtime",
        kSecAttrAccount as String:account
    ] }
    static func validate(_ key:String) throws -> String {
        guard !key.isEmpty, key.utf8.count <= 4096,
              key.utf8.allSatisfy({ $0 > 32 && $0 < 127 }) else { throw Failure("请检查 API Key 格式。") }
        return key
    }
    static func read(_ account:String) throws -> String {
        if account=="api.openai.com", let key = environment { return try validate(key) }
        var item: CFTypeRef?
        var q = query(account)
        q[kSecReturnData as String] = true
        guard SecItemCopyMatching(q as CFDictionary,&item) == errSecSuccess,
              let data = item as? Data, let value = String(data:data,encoding:.utf8)
        else { throw Failure("请在 Live 模型页填写 API Key，或允许访问钥匙串。") }
        return try validate(value)
    }
    static func store(_ value:String, account:String) throws {
        let query = query(account)
        let data = [kSecValueData as String:Data(try validate(value).utf8)]
        var status = SecItemUpdate(query as CFDictionary,data as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(data){_,b in b} as CFDictionary,nil)
        }
        guard status == errSecSuccess else { throw Failure("写入钥匙串失败。") }
    }
    static func remove(_ account:String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure("移除密钥失败。") }
    }
}

struct RealtimeInput: Decodable {
    let instructions, prompt: String
    let images: [String]
    let tokens: Int
    var cursor: [Int]? = nil
    private func parts() throws -> [JSON] {
        guard !prompt.isEmpty, prompt.utf8.count + instructions.utf8.count <= 512_000,
              images.count <= 8, images.reduce(0,{$0+$1.utf8.count}) <= 14_000_000 else {
            throw Failure("Live 输入过长，请缩小范围。")
        }
        var parts = try images.map { image -> JSON in
            guard let bytes = Data(base64Encoded:image) else { throw Failure("图片编码错误") }
            let mime: String
            if bytes.starts(with:[255,216,255]) { mime="jpeg" }
            else if bytes.starts(with:[137,80,78,71,13,10,26,10]) { mime="png" }
            else { throw Failure("仅支持 JPEG 或 PNG") }
            return ["type":"input_image","image_url":"data:image/"+mime+";base64,"+image]
        }
        parts.append(["type":"input_text","text":prompt])
        return parts
    }
    func event() throws -> String {
        let parts=try parts()
        // Isolate responses on the persistent socket. Only the explicitly
        // bounded history in the prompt may cross turns or screen changes.
        let response: JSON = [
            "conversation":"none", "instructions":instructions, "tools":[],
            "input":[["type":"message","role":"user","content":parts] as JSON],
            "output_modalities":["text"], "max_output_tokens":min(8192,max(1024,tokens))
        ]
        let data = try JSONSerialization.data(withJSONObject:["type":"response.create","response":response])
        return String(decoding:data,as:UTF8.self)
    }
}

final class RealtimeConnection {
    private var session: URLSession?
    private var socket: URLSessionWebSocketTask?
    private var selection: RealtimeConfig?
    func close() {
        socket?.cancel(with:.goingAway,reason:nil)
        session?.invalidateAndCancel()
        socket=nil
        session=nil
        selection=nil
    }
    deinit { close() }

    static func result(_ event:JSON) throws -> String? {
        if event["type"] as? String == "error" { throw Failure("Live 请求被拒绝，请检查密钥、模型权限和额度。") }
        guard event["type"] as? String == "response.done" else { return nil }
        guard let response = event["response"] as? JSON, response["status"] as? String == "completed",
              let output = response["output"] as? [JSON] else { throw Failure("Live 未完成回复。") }
        let text = output.filter { $0["type"] as? String == "message" }
            .flatMap { $0["content"] as? [JSON] ?? [] }
            .compactMap { $0["type"] as? String == "output_text" ? $0["text"] as? String : nil }
            .joined().trimmingCharacters(in:.whitespacesAndNewlines)
        guard !text.isEmpty, text.utf8.count <= 131072 else { throw Failure("Live 回复格式异常。") }
        return text
    }

    func generate(_ input:RealtimeInput, config:RealtimeConfig, testKey:String? = nil,
                  partial:((String)->Void)? = nil) async throws -> String {
        if config.kind == .chat || config.kind == .responses {
            let request=try input.httpRequest(config:config,key:testKey ?? RealtimeKey.read(config.account))
            let options=URLSessionConfiguration.ephemeral
            options.httpCookieStorage=nil
            options.urlCredentialStorage=nil
            options.urlCache=nil
            let client=URLSession(configuration:options,delegate:NoRedirects(),delegateQueue:nil)
            defer { client.invalidateAndCancel() }
            let (bytes,reply)=try await client.bytes(for:request)
            guard let http=reply as? HTTPURLResponse else { throw Failure("在线服务未返回 HTTP 响应。") }
            guard (200..<300).contains(http.statusCode) else { throw Failure("在线服务返回 HTTP \(http.statusCode)，请检查地址、密钥和模型 ID。") }
            var data=Data()
            for try await byte in bytes {
                guard data.count<2_097_152 else { throw Failure("模型响应过长。") }
                data.append(byte)
            }
            return try Self.httpResult(data,kind:config.kind)
        }
        if config.kind == .sash {
            return try await motor(input,config:config,testKey:testKey)
        }
        guard config.model != nil else { throw Failure("请先配置 Live 模型。") }
        let event = try input.event()
        if selection != config || socket?.state != .running || testKey != nil {
            close()
            let key = try testKey ?? RealtimeKey.read(config.account)
            let url = try config.requestURL()
            var request = URLRequest(url:url,timeoutInterval:45)
            request.setValue("Bearer "+key,forHTTPHeaderField:"Authorization")
            let options = URLSessionConfiguration.ephemeral
            options.httpCookieStorage=nil
            options.urlCredentialStorage=nil
            options.urlCache=nil
            let session = URLSession(configuration:options,delegate:NoRedirects(),delegateQueue:nil)
            let task = session.webSocketTask(with:request)
            task.maximumMessageSize=16_000_000
            self.session=session
            socket=task
            selection=config
            task.resume()
        }
        guard let task = socket else { throw Failure("无法启动 Live。") }
        let timeout = Task {
            try await Task.sleep(for:.seconds(45))
            task.cancel(with:.goingAway,reason:nil)
        }
        defer { timeout.cancel() }
        do {
            try await task.send(.string(event))
            while true {
                try Task.checkCancellation()
                let data: Data
                switch try await task.receive() {
                case .data(let raw): data=raw
                case .string(let text): data=Data(text.utf8)
                @unknown default: continue
                }
                guard let event = try JSONSerialization.jsonObject(with:data) as? JSON else { throw Failure("Live 事件异常。") }
                if event["type"] as? String == "response.output_text.delta", let delta=event["delta"] as? String {
                    partial?(delta)
                }
                if let text = try Self.result(event) { return text }
            }
        } catch {
            close()
            throw error as? Failure ?? Failure("Live 连接失败，请检查网络、密钥和模型权限。")
        }
    }
}

// The SASH protocol is stateful. Only a dedicated, authenticated HTTPS
// gateway is accepted. Never reuse an OpenAI credential for this endpoint.
extension RealtimeConnection {
    static func motorFrame(_ input:RealtimeInput) throws -> String {
        guard input.images.count==1, input.images[0].utf8.count<14_000_000,
              let data=Data(base64Encoded:input.images[0]),
              let image=NSBitmapImageRep(data:data)?.cgImage,
              let cursor=input.cursor, cursor.count==2,
              (0..<1280).contains(cursor[0]), (0..<720).contains(cursor[1]),
              let ctx=CGContext(data:nil,width:1280,height:720,bitsPerComponent:8,bytesPerRow:0,
                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw Failure("9B 需要当前画面和指针位置。") }
        ctx.draw(image,in:CGRect(x:0,y:0,width:1280,height:720))
        ctx.translateBy(x:CGFloat(cursor[0]),y:720-CGFloat(cursor[1]))
        ctx.scaleBy(x:1,y:-1)
        ctx.addLines(between:[(0,0),(0,16),(4,12),(7,19),(10,18),(7,11),(12,11)].map{CGPoint(x:$0.0,y:$0.1)})
        ctx.closePath()
        ctx.setFillColor(CGColor(gray:0.08,alpha:1))
        ctx.setStrokeColor(CGColor(gray:1,alpha:1))
        ctx.setLineWidth(1.5)
        ctx.drawPath(using:.fillStroke)
        guard let result=ctx.makeImage(),let bytes=NSBitmapImageRep(cgImage:result).representation(using:.jpeg,properties:[.compressionFactor:0.78])
        else { throw Failure("9B 图像转换失败。") }
        return "data:image/jpeg;base64,"+bytes.base64EncodedString()
    }

    func motor(_ input:RealtimeInput,config:RealtimeConfig,testKey:String?) async throws -> String {
        let base=try RealtimeConfig.motorEndpoint(config.endpoint ?? "")
        let key=try testKey ?? RealtimeKey.read(config.account)
        let options=URLSessionConfiguration.ephemeral
        options.httpCookieStorage=nil
        options.urlCredentialStorage=nil
        options.urlCache=nil
        let client=URLSession(configuration:options,delegate:NoRedirects(),delegateQueue:nil)
        defer { client.invalidateAndCancel() }
        func call(_ path:String,_ body:JSON?=nil) async throws -> JSON {
            guard let url=URL(string:base+path) else { throw Failure("请检查 9B 地址。") }
            var request=URLRequest(url:url,timeoutInterval:30)
            request.httpMethod=path=="/health" ? "GET" : "POST"
            request.setValue("Bearer "+key,forHTTPHeaderField:"Authorization")
            if let body {
                request.setValue("application/json",forHTTPHeaderField:"Content-Type")
                request.httpBody=try JSONSerialization.data(withJSONObject:body)
            }
            let (data,response)=try await client.data(for:request)
            guard let http=response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  data.count<262144, let object=try JSONSerialization.jsonObject(with:data) as? JSON
            else { throw Failure("9B 请求失败，请检查网关、密钥和服务状态。") }
            return object
        }
        if testKey != nil {
            guard try await call("/health")["status"] as? String=="ok" else { throw Failure("9B 服务暂不可用。") }
            return "OK"
        }
        let image=try Self.motorFrame(input)
        if selection != config || input.prompt=="reset" {
            guard try await call("/reset")["status"] as? String=="ok" else { throw Failure("9B 会话重置失败。") }
            selection=config
        }
        let part:JSON=["type":"image_url","image_url":["url":image]]
        let messages:[JSON]=[["role":"system","content":input.instructions],["role":"user","content":[part]]]
        var body:JSON=["messages":messages,"max_tokens":384,"stream":false]
        if let model=config.model { body["model"]=model.id }
        let reply=try await call("/v1/chat/completions",body)
        guard let choices=reply["choices"] as? [JSON], let message=choices.first?["message"] as? JSON,
              let value=message["content"] as? String,!value.isEmpty,value.utf8.count<65536
        else { throw Failure("9B 回复格式异常。") }
        return value
    }
}

extension RealtimeInput {
    func httpRequest(config:RealtimeConfig,key:String) throws -> URLRequest {
        guard let model=config.model else { throw Failure("请填写模型 ID。") }
        let parts=try parts()
        var body:JSON=["model":model.id,"stream":false]
        if config.kind == .responses {
            body["instructions"]=instructions
            body["input"]=[["role":"user","content":parts] as JSON]
            body["store"]=false
        } else {
            let chat:[JSON]=parts.map { item in
                if let url=item["image_url"] as? String { return ["type":"image_url","image_url":["url":url]] }
                return ["type":"text","text":prompt]
            }
            var user:JSON=["role":"user","content":prompt]
            if !images.isEmpty { user["content"]=chat }
            body["messages"]=[["role":"system","content":instructions],user]
        }
        var request=URLRequest(url:try config.requestURL(),timeoutInterval:45)
        request.httpMethod="POST"
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        request.setValue("Bearer "+key,forHTTPHeaderField:"Authorization")
        request.httpBody=try JSONSerialization.data(withJSONObject:body)
        return request
    }
}

extension RealtimeConnection {
    static func httpResult(_ data:Data,kind:LiveTransport) throws -> String {
        guard let reply=try JSONSerialization.jsonObject(with:data) as? JSON else { throw Failure("模型响应格式异常。") }
        if kind == .responses {
            guard let value=try Self.result(["type":"response.done","response":reply]) else { throw Failure("模型回复不完整。") }
            return value
        }
        guard let choice=(reply["choices"] as? [JSON])?.first,
              (choice["finish_reason"] as? String ?? "stop")=="stop",
              let message=choice["message"] as? JSON, message["tool_calls"]==nil || message["tool_calls"] is NSNull,
              let text=(message["content"] as? String)?.trimmingCharacters(in:.whitespacesAndNewlines),
              !text.isEmpty,text.utf8.count<=131072 else { throw Failure("模型未返回完整文字，请检查接口协议和模型 ID。") }
        return text
    }
}
