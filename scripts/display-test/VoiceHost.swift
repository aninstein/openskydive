// Opt-in local acoustic loopback. Never export microphone samples or words.
import AVFoundation
import Foundation
struct Failure: Error { init(_ description:String) {} }

@main struct VoiceHost {
    @MainActor static func main() async throws {
        guard #available(macOS 26,*), AVCaptureDevice.authorizationStatus(for:.audio) == .authorized else {exit(2)}
        let engine = AVAudioEngine()
        let node = engine.inputNode
        let format = node.outputFormat(forBus:0)
        let speech = try await LocalDictation(format:format)
        let player = Process()
        player.executableURL = URL(fileURLWithPath:"/usr/bin/say")
        player.arguments = ["-v","Tingting","你好，打开日历。打开日历。正在测试本机语音识别。测试结束。"]
        node.installTap(onBus:0,bufferSize:2048,format:format){buffer,_ in
            speech.append(buffer)
        }
        try engine.start()
        defer {
            node.removeTap(onBus:0)
            engine.stop()
            speech.finish()
            if player.isRunning {player.terminate()}
        }
        var stopped=false
        let recognition = Task {
            try await speech.recognize { words in
                guard !stopped, player.isRunning, ["打开","日历","语音","识别","测试"].contains(where:words.contains) else {return}
                stopped=true
                print("overlap")
                fflush(stdout)
                player.terminate()
            }
        }
        try await Task.sleep(for:.milliseconds(350))
        try player.run()
        for _ in 0..<160 {
            try await Task.sleep(for:.milliseconds(50))
            if !player.isRunning {break}
        }
        recognition.cancel()
        guard !player.isRunning else {exit(3)}
        print("ended")
    }
}
