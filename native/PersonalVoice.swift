import AVFoundation
import Security
import SwiftUI

enum Doubao {
    static let speaker = "zh_female_vv_uranus_bigtts"
    static let purchase = URL(string:"https://console.volcengine.com/speech/new/purchase?ResourceID=volc.speech.mt&projectName=default")!
    static let keys = URL(string:"https://console.volcengine.com/speech/new/setting/apikeys?ResourceID=volc.seedicl.default&projectName=default")!
    private static let query: JSON = [
        kSecClass as String:kSecClassGenericPassword,
        kSecAttrService as String:"io.github.aninstein.openskydive.personal.voice",
        kSecAttrAccount as String:"volcengine"
    ]

    static func setKey(_ key:String?) throws {
        guard let key else {
            guard [errSecSuccess,errSecItemNotFound].contains(SecItemDelete(query as CFDictionary))
            else { throw Failure("无法删除钥匙串中的密钥。") }
            return
        }
        guard (1...4096).contains(key.utf8.count),key.utf8.allSatisfy({ (33...126).contains($0) })
        else { throw Failure("请核对 API Key，不能有空格或换行。") }
        var item = query
        let data = Data(key.utf8)
        item[kSecValueData as String] = data
        var result = SecItemAdd(item as CFDictionary,nil)
        if result == errSecDuplicateItem {
            result = SecItemUpdate(query as CFDictionary,[kSecValueData as String:data] as CFDictionary)
        }
        guard result == errSecSuccess else { throw Failure("无法保存到登录钥匙串。") }
    }

    private static func post(_ path:String, resource:String, payload:JSON, asr:Bool) async throws -> Data {
        var lookup = query
        lookup[kSecReturnData as String] = true
        var item:CFTypeRef?
        guard SecItemCopyMatching(lookup as CFDictionary,&item) == errSecSuccess,
              let data = item as? Data,let key = String(data:data,encoding:.utf8)
        else { throw Failure("请在语音设置保存豆包 API Key，并允许访问钥匙串。") }
        var req = URLRequest(url:URL(string:"https://openspeech.bytedance.com/api/v3/"+path)!,timeoutInterval:40)
        req.httpMethod = "POST"
        req.setValue("application/json",forHTTPHeaderField:"Content-Type")
        req.setValue(key,forHTTPHeaderField:"X-Api-Key")
        req.setValue(resource,forHTTPHeaderField:"X-Api-Resource-Id")
        req.setValue(UUID().uuidString,forHTTPHeaderField:"X-Api-Request-Id")
        if asr { req.setValue("-1",forHTTPHeaderField:"X-Api-Sequence") }
        req.httpBody = try JSONSerialization.data(withJSONObject:payload)
        let session = URLSession(configuration:.ephemeral,delegate:NoRedirects(),delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        let (bytes,response) = try await session.bytes(for:req)
        guard let http = response as? HTTPURLResponse,(200...299).contains(http.statusCode)
        else { throw Failure("豆包语音请求失败，请检查密钥和服务开通状态。") }
        if let code = http.value(forHTTPHeaderField:"X-Api-Status-Code"),code != "20000000" {
            throw Failure("豆包识别失败，状态码 \(code)。")
        }
        var result = Data()
        for try await byte in bytes {
            guard result.count < 8_388_608 else { throw Failure("语音数据过大。") }
            result.append(byte)
        }
        return result
    }

    static func recognize(_ wave:Data) async throws -> String {
        let body:JSON = ["user":["uid":"openskydive"],"audio":["data":wave.base64EncodedString()],
                         "request":["model_name":"bigmodel"]]
        let data = try await post("auc/bigmodel/recognize/flash",resource:"volc.bigasr.auc_turbo",payload:body,asr:true)
        guard let res = try? JSONSerialization.jsonObject(with:data) as? JSON,
              let result = res["result"] as? JSON, let text = result["text"] as? String,!text.isEmpty
        else { throw Failure("未识别到文字，请检查录音和极速版识别服务。") }
        return text
    }

    static func synthesize(_ text:String) async throws -> Data {
        let voice = UserDefaults.standard.string(forKey:"speaker") ?? speaker
        let params:JSON = ["text":text,"speaker":voice.isEmpty ? speaker : voice,
                           "audio_params":["format":"mp3","sample_rate":24000] as JSON]
        let data = try await post("tts/unidirectional",resource:"seed-tts-2.0",
                                  payload:["user":["uid":"openskydive"],"req_params":params],asr:false)
        return try decodeAudio(data)
    }

    static func decodeAudio(_ data:Data) throws -> Data {
        var mp3 = Data()
        for line in data.split(separator:10) {
            guard let chunk = try? JSONSerialization.jsonObject(with:line) as? JSON,let code = chunk["code"] as? Int,
                  code == 0 || code == 20000000 else { throw Failure("豆包合成失败，请核对语音服务与音色 ID。") }
            if let audio = chunk["data"] as? String,let bytes = Data(base64Encoded:audio) { mp3.append(bytes) }
            if code == 20000000 && !mp3.isEmpty { return mp3 }
        }
        throw Failure("未收到完整音频。")
    }
}

@MainActor
final class Reader {
    private let system = AVSpeechSynthesizer()
    private var player:AVAudioPlayer?
    private var request:Task<Void,Never>?
    private var stoppedAt = -Double.infinity
    var recentlySpeaking:Bool {
        system.isSpeaking || player?.isPlaying == true || ProcessInfo.processInfo.systemUptime-stoppedAt < 0.6
    }
    func stop() {
        if system.isSpeaking || player?.isPlaying == true {stoppedAt=ProcessInfo.processInfo.systemUptime}
        request?.cancel()
        player?.stop()
        system.stopSpeaking(at:.immediate)
    }
    func speak(_ text:String, failed:@escaping (String)->Void) {
        stop()
        if !UserDefaults.standard.bool(forKey:"cloudTTS") {
            let voice = AVSpeechUtterance(string:text)
            voice.voice = AVSpeechSynthesisVoice(language:"zh-CN")
            system.speak(voice)
            return
        }
        guard text.count <= 500 else { failed("豆包朗读限 500 字，可切回系统朗读。"); return }
        request = Task {
            do {
                let data = try await Doubao.synthesize(text)
                try Task.checkCancellation()
                player = try AVAudioPlayer(data:data)
                if player?.play() != true { failed("无法播放音频。") }
            } catch { if !Task.isCancelled { failed(error.localizedDescription) } }
        }
    }
}

struct SpeechSettings:View {
    @AppStorage("cloudASR") var asr = false
    @AppStorage("cloudTTS") var tts = false
    @AppStorage("speaker") var speaker = Doubao.speaker
    @AppStorage("autoSpeak") var autoSpeak = false
    @State private var key = ""
    @State private var message = ""
    @Environment(\.dismiss) var dismiss
    var body:some View {
        VStack(alignment:.leading,spacing:18) {
            HStack { Text("语音设置").font(.title2.bold()); Spacer(); Button("完成") { dismiss() } }
            Text("语音对话持续在本机听写，点挂断结束。豆包识别仅用于单次听写。")
            Toggle("自动朗读新的助理回复",isOn:$autoSpeak)
            Divider()
            Text("豆包语音 · 可选").font(.headline)
            Toggle("使用豆包识别（录音文件识别极速版）",isOn:$asr)
            Toggle("使用豆包朗读（语音合成 2.0）",isOn:$tts)
            Text("开启后，识别会在点停止时上传本次录音，朗读会上传回复文字。服务可能计费，失败时不会自动切换服务。")
                .foregroundStyle(.orange).fixedSize(horizontal:false,vertical:true)
            HStack { Link("购买语音服务 ↗",destination:Doubao.purchase); Link("管理 API Key ↗",destination:Doubao.keys) }
            TextField("音色 ID",text:$speaker)
            SecureField("粘贴新 API Key，更换时重新保存",text:$key)
            HStack {
                Button("保存到钥匙串") {
                    do { try Doubao.setKey(key); key = ""; message = "已保存" } catch { message = error.localizedDescription }
                }.disabled(key.isEmpty)
                Button("删除密钥") {
                    do { try Doubao.setKey(nil); key = ""; asr = false; tts = false; message = "已删除" }
                    catch { message = error.localizedDescription }
                }
                Text(message).foregroundStyle(.secondary)
            }
        }.padding(26).frame(width:510).textFieldStyle(.roundedBorder)
    }
}
