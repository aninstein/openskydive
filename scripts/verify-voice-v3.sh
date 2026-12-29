#!/bin/bash
# Feed file audio into the project's actual on-device analyzer. No microphone,
# speakers, cloud ASR, user audio, global input events or desktop dispatch.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sed -n '1,/^}/p' native/Voice.swift > "$work/Replay.swift"
sed -n '/^struct VoiceActivity {/,/^}/p' native/StreamingVoice.swift >> "$work/Replay.swift"
cat >> "$work/Replay.swift" <<'SWIFT'
struct Failure:Error { let text:String; init(_ s:String){text=s} }
@main struct LocalReplay {
    @MainActor static func main() async throws {
      let connected=ProcessInfo.processInfo.environment["OPENSKYDIVE_REPLAY_INTERRUPT"]=="1"
      func emit(_ value:String){FileHandle.standardOutput.write(Data((value+"\n").utf8))}
      for name in CommandLine.arguments.dropFirst(){
        let file=try AVAudioFile(forReading:URL(fileURLWithPath:name))
        let recognizer=try await LocalDictation(format:file.processingFormat)
        let pending=Task {try await recognizer.recognize(contextualStrings:VoiceIntent.liveHints) { _ in }}
        if connected { emit("ready"); guard readLine()=="start" else{return} }
        var voice=VoiceActivity(),onset=0
        while file.framePosition < file.length {
          let pcm=AVAudioPCMBuffer(pcmFormat:file.processingFormat,frameCapacity:1024)!
          try file.read(into:pcm)
          let data=UnsafeBufferPointer(start:pcm.floatChannelData![0],count:Int(pcm.frameLength))
          let rms=sqrt(data.reduce(Float(0)){$0+$1*$1}/Float(data.count))
          let time=Double(file.framePosition)/file.processingFormat.sampleRate
          if voice.hear(rms,at:time) {
            onset=Int(time*1000)
            if connected {emit("onset "+String(onset))}
          }
          recognizer.append(pcm)
        }
        recognizer.finish()
        do{
          let result=try await pending.value
          if connected {
            emit(VoiceIntent.live(result) == .stop ? "haltFloating "+result : "unrecognized")
            return
          }
          print(URL(fileURLWithPath:name).lastPathComponent,onset,result,VoiceIntent.live(result)==VoiceIntent.stop ? "stop" : VoiceIntent.uncertainStop(result) ? "hold" : VoiceIntent.exits(result,spoken:true) ? "quit" : "task")
        }catch{print("failed",error)}
      }
    }
}
SWIFT
xcrun swiftc -target "$(uname -m)-apple-macosx26.0" native/LocalDictation.swift "$work/Replay.swift" -o "$work/replay"
say -v Tingting -o "$work/stop.aiff" '停一下'
say -v Tingting -o "$work/exit.aiff" '退出 OpenSkydive'
say -v Tingting -o "$work/quote.aiff" '把停止任务写进草稿'
say -v Tingting -o "$work/sum.aiff" '嗯，用计算器加一下，一百二十八加三十六'
say -v Tingting -o "$work/revise.aiff" '换王老师，先别发'
say -v Tingting -o "$work/iterm.aiff" '打开 iTerm 2 然后进入下载目录'
say -v Tingting -o "$work/quit.aiff" '把你自己关掉'
say -v Tingting -o "$work/halt.aiff" '停止当前任务'
if [[ "${1:-}" == --interrupt ]]; then
  node scripts/verify-resident-v3.mjs --interrupt "$work/replay" "$work/halt.aiff"
else
  "$work/replay" "$work"/*.aiff
fi
