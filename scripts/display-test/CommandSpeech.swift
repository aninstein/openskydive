// Test host only. No raw microphone buffers or unrelated transcripts leave
// this process. The file path feeds generated audio into the local recognizer.
import AVFoundation
import Foundation

@main struct CommandSpeech {
    static func emit(_ event:String, _ fields:JSON=[:]) {
        var payload=fields
        payload["event"]=event
        reply(payload)
    }

    @MainActor static func main() async {
        guard #available(macOS 26,*), CommandLine.arguments.count==3 else {exit(2)}
        let human=CommandLine.arguments[1]=="--human"
        let microphone=human || CommandLine.arguments[1]=="--mic"
        let stop=CommandLine.arguments[2]=="stop"
        let phrase=stop ? "取消当前任务。" : "先点击保存，然后点击设置，最后打开下载内容。"
        let file=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".aiff")
        let player=Process()
        player.executableURL=URL(fileURLWithPath:"/usr/bin/say")
        player.arguments=["-v","Tingting"] + (microphone ? [] : ["-o",file.path]) + [phrase]
        let voice=StreamingVoice()
        if human {voice.endpointDelay=1.25}
        var partials=0, started=false, status="prepare", matched=0
        func onset(){
            if !started { started=true; emit("onset") }
        }
        defer {
            voice.stop()
            if player.isRunning {player.terminate()}
            try? FileManager.default.removeItem(at:file)
        }
        do {
            var final:String?
            if microphone {
                guard SpeechSource.localAnalyzer, PrivacyAccess.microphone.state=="allowed" else {throw Failure("mic")}
                try await voice.prepare()
                voice.onset=onset
                voice.words={words,done in
                    if done {final=words} else {partials+=1}
                    if human && !stop {
                        let count=["保存","设置","下载"].enumerated().reduce(0){value,item in words.contains(item.element) ? value | (1<<item.offset) : value}
                        if count != matched {
                            matched=count
                            emit("progress",["targets":matched])
                        }
                    }
                }
                voice.failed={final=""}
            } else {
                try player.run()
                player.waitUntilExit()
                guard player.terminationStatus==0 else {throw Failure("say")}
            }
            emit("ready")
            guard let line=readLine(),let buttons=try? JSONDecoder().decode([String].self,from:Data(line.utf8)) else {return}
            voice.context={stop ? VoiceIntent.liveHints : buttons}
            if microphone {
                status="mic"
                try voice.start()
                emit("listening")
                if !human {
                    try await Task.sleep(for:.milliseconds(200))
                    try player.run()
                }
                for _ in 0..<240 {
                    try await Task.sleep(for:.milliseconds(50))
                    if final != nil {break}
                }
                voice.stop()
                status=final == nil ? "timeout" : "recognition"
            } else {
                let source=try AVAudioFile(forReading:file)
                let format=source.processingFormat
                let speech=try await LocalDictation(format:format)
                var gate=VoiceActivity()
                let task=Task {try await speech.recognize { _ in partials+=1 }}
                while source.framePosition < source.length {
                    guard let buffer=AVAudioPCMBuffer(pcmFormat:format,frameCapacity:1024) else {throw Failure("audio")}
                    try source.read(into:buffer)
                    let count=Int(buffer.frameLength)
                    if let data=buffer.floatChannelData?[0],count>0 {
                        let energy=UnsafeBufferPointer(start:data,count:count).reduce(Float(0)){$0+$1*$1}
                        if gate.hear(sqrt(energy/Float(count)),at:ProcessInfo.processInfo.systemUptime){onset()}
                    }
                    speech.append(buffer)
                    try await Task.sleep(for:.seconds(Double(count)/format.sampleRate))
                }
                speech.finish()
                final=try await task.value
            }
            // Refuse any extra words. Never substitute the script for ASR output.
            let normalized:(String)->String={String($0.filter{$0.isLetter || $0.isNumber})}
            guard started, let text=final, !text.isEmpty else {throw Failure("missing")}
            status="words"
            let allowed=["保存","设置","下载"].filter{text.contains($0)}
            guard stop || normalized(text)==normalized(phrase) || (human && allowed.count==3 &&
                text.allSatisfy({phrase.contains($0) || $0.isPunctuation || $0.isWhitespace || "页记录项再接着。".contains($0)}))
            else {throw Failure("mismatch")}
            switch VoiceIntent.live(text) {
            case .stop where stop: emit("final",["stop":true,"partials":partials])
            case .task(let goal,_) where !stop: emit("final",["text":goal,"partials":partials])
            default:throw Failure("intent")
            }
        } catch {emit("failed",["started":started,"partials":partials,"reason":status,"targets":matched])}
    }
}
