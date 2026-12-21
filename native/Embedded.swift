import Foundation

// The DSH webview owns the controls. This helper never creates an assistant window.
struct ProfileInput: Decodable {
    let provider: Provider
    let base, model, key: String?
    let images: Bool?
    let fingerprint: String?

    func handle(_ op: String) async throws -> JSON {
        let profiles = try OnlineProfile.store.read().filter { $0.provider == provider && $0.vision == true }
        let saved = fingerprint == nil ? profiles.last : profiles.first { $0.reference.fingerprint == fingerprint }
        if fingerprint != nil && saved == nil { throw Failure("配置已变化，请刷新模型列表") }
        if op == "forget" {
            if let saved { try OnlineProfile.store.remove(saved.reference) }
            return ["saved":false]
        }
        var profile = saved ?? OnlineProfile(provider)
        profile.vision = true
        if op == "profile" {
            return ["base":profile.base,"model":profile.model,"images":profile.images,"saved":saved != nil,
                    "fingerprint":saved?.reference.fingerprint ?? "",
                    "options":profiles.map { $0.reference.fields }]
        }
        let url = (base ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
        let secret = (key ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
        guard url == profile.base || !secret.isEmpty else { throw Failure("地址变化后请重新输入密钥。") }
        profile.base = url
        profile.model = (model ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
        profile.images = images == true
        if !secret.isEmpty && secret != profile.key { profile.key = secret; profile.revision = UUID() }
        _ = try profile.endpoint()
        if op == "test" {
            _ = try await profile.complete(system:"Reply only OK.",prompt:"ping")
            return ["connected":true]
        }
        guard op == "save" else { throw Failure("未知设置") }
        try profile.save()
        return ["remote":profile.reference.fields]
    }
}

@MainActor func listenOnce() async -> JSON {
    let voice = VoiceInput()
    return await withCheckedContinuation { result in
        let once = Once()
        voice.changed = { partial, error in
            if let partial { reply(["partial":partial]) }
            if !error.isEmpty && once.take() { result.resume(returning:["problem":error]) }
        }
        voice.submit = { intent in
            guard once.take() else { return }
            var message: JSON = [:]
            switch intent {
            case .board: message["action"] = "board"
            case .pause: message["action"] = "pause"
            case .resume: message["action"] = "resume"
            case .stop: message["action"] = "stop"
            case .discard: message["action"] = "discard"
            case .task(let goal, let length):
                message["action"] = "add"
                message["goal"] = goal
                if let length { message["kind"] = length }
            }
            result.resume(returning:message)
        }
        // This pipe has no second, local click to authorize a cloud upload.
        voice.toggle(allowCloud:false)
    }
}
