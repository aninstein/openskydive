import AppKit

// Owned by the resident CLI panel, never by a per-command helper. No screen,
// microphone, or input authority is inherited when a command finishes.
@MainActor final class AssistantSession {
    enum Phase {case stopped, running, learning}
    private(set) var phase:Phase = .stopped
    private(set) var microphone=false
    private(set) var listening=false
    private(set) var voiceStatus="正在听"
    private func status(_ value:String) {
        guard voiceStatus != value else {return}
        voiceStatus=value
        changed?()
    }
    private var voice:StreamingVoice?
    var source:SpeechSource {voice?.source ?? SpeechSource.input}
    var interval:ClosedRange<Double>? {voice?.interval}
    func finishTeaching() async { await voice?.finishTeaching() }
    private var generation=0
    var active:Bool {phase != .stopped}
    var changed:(()->Void)?
    var prepare:(()->Void)?
    var preview:((String)->Void)?
    var received:((String)->Void)?
    var problem:((String)->Void)?
    var speaking:()->Bool = {false}
    private var dropTurn=false
    var edge:((String,Double)->Void)?
    func setEndpoint(_ ms:Double){
        guard ms.isFinite, (720...2000).contains(ms) else {return}
        voice?.endpointDelay=ms/1000
    }
    private func endSpeech(){
        edge?("end",ProcessInfo.processInfo.systemUptime*1000)
    }

    func begin(){
        guard !active else {return}
        phase = .running
    }
    func learning(_ enabled:Bool){
        guard active else {return}
        phase = enabled ? .learning:.running
    }
    func stop(){
        phase = .stopped
        mute()
    }
    func mute(){
        generation+=1
        edge?("reset",0)
        microphone=false
        listening=false
        voiceStatus="正在听"
        preview?("")
        voice?.stop()
        voice=nil
        dropTurn=false
        changed?()
    }
    func toggleMicrophone(){
        if microphone {mute();return}
        begin()
        microphone=true
        if phase != .learning {prepare?()}
        generation+=1
        let token=generation
        changed?()
        Task { [weak self] in
            guard let self,self.accepts(token) else {return}
            let stream=StreamingVoice(source:SpeechSource.input)
            do {
                if PrivacyAccess.microphone.state != "allowed" {await PrivacyAccess.microphone.prompt()}
                guard self.accepts(token) else {return}
                if stream.source == .system && !SpeechSource.localAnalyzer && PrivacyAccess.speech.state != "allowed" {await PrivacyAccess.speech.prompt()}
                guard self.accepts(token) else {return}
                try await stream.prepare()
                guard self.accepts(token) else {return}
                stream.endpointDelay=0.76
                stream.edge={ [weak self] event,time in
                    guard let self,self.accepts(token) else {return}
                    self.edge?(event,time)
                }
                stream.context={ VoiceIntent.liveHints }
                stream.onset={ [weak self] in
                    guard let self,self.accepts(token) else {return}
                    self.dropTurn=self.speaking()
                    self.status(self.dropTurn ? "正在朗读" : "听到声音")
                }
                stream.emptyTurn={ [weak self] in
                    guard let self,self.accepts(token) else {return}
                    self.preview?("")
                    self.endSpeech()
                    self.status(self.dropTurn ? "正在听":"没听清，请再说")
                }
                stream.words={ [weak self] text,final in
                    guard let self,self.accepts(token) else {return}
                    if self.speaking() {self.dropTurn=true}
                    if !final {
                        if !self.dropTurn { self.status("正在识别"); self.preview?(text) }
                        return
                    }
                    self.status("正在听")
                    defer {self.endSpeech()}
                    if text.isEmpty {return}
                    // Overlap is never authority to type or send. A whole stop
                    // utterance can still revoke, including during narration.
                    if self.dropTurn && VoiceIntent.vetoRevision(text) {
                        self.received?("先别发")
                        self.problem?("已请求停止发送，朗读时未采用新目标，请再说一次")
                        return
                    }
                    if self.dropTurn && VoiceIntent.live(text) != .stop && !VoiceIntent.noSend(text) && !VoiceIntent.uncertainStop(text) {
                        self.problem?("朗读时听到其他声音，请再说一次")
                        return
                    }
                    self.received?(text)
                }
                stream.failed={ [weak self] in
                    guard let self,self.accepts(token) else {return}
                    self.fail(self.source.title+"收音或转写中断，请检查语音设置")
                }
                try stream.start()
                self.voice=stream
                self.listening=true
                self.changed?()
            } catch {
                if self.accepts(token){ self.fail(error.localizedDescription) }
            }
        }
    }
    private func fail(_ text:String){mute();problem?(text)}
    private func accepts(_ token:Int)->Bool { active && microphone && token==generation }
}
