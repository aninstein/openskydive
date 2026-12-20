import AppKit
import AVFoundation

// One explicitly started, local-only session owns the microphone and desktop.
// Every utterance fences off commands issued for previous speech, independently
// of the latency of the worker pipe or a model cancellation.
@MainActor final class LiveConversation {
    private let voice = StreamingVoice()
    private let feedback = AVSpeechSynthesizer()
    private let panel: Controls
    private(set) var epoch = 0
    private(set) var ended = false
    private var lastRevision: UInt32?
    private var ticker: Task<Void,Never>?
    private var muted = false
    private var speaking = false
    private var reading = false
    private var overlap = false
    private var lastPlayback = -Double.infinity
    private var playbackTimer: Task<Void,Never>?
    private var now: Double { ProcessInfo.processInfo.systemUptime }
    var onSuspend: () -> Void = {}
    var preview: () async throws -> LiveScreen.Frame? = { nil }
    var allowed: () throws -> Void = {}

    init(_ panel: Controls) {
        self.panel = panel
        voice.onset = { [weak self] in
            guard let self else { return }
            if let lesson = self.panel.teaching {
                lesson.speaking = true
                self.panel.resize()
            } else { self.interrupt() }
        }
        voice.words = { [weak self] text,final in self?.hear(text,final) }
        voice.failed = { [weak self] in self?.end(failed:true) }
        panel.onMicrophone = { [weak self] in self?.toggleMicrophone() }
        panel.onPause = { [weak self] in self?.pause() }
        panel.onResume = { [weak self] note in self?.resume(note) }
        panel.onEnd = { [weak self] in self?.end() }
        panel.liveCheck = { [weak self] in
            guard let self else { throw Failure("会话已结束") }
            try self.check(self.panel.commandEpoch)
        }
    }

    func start(muted: Bool = false) throws {
        self.muted = muted
        if !muted { try voice.start() }
        panel.configureLive()
        panel.setRecording(!muted)
        panel.announce.target = self
        panel.announce.action = #selector(feedbackChanged)
        panel.show(muted ? "收音已关闭" : "正在听 · 说“停一下”可打断")
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, !self.ended else { return }
                await self.sample()
                try? await Task.sleep(for:.milliseconds([1200,600,300][self.panel.recognitionRate]))
            }
        }
    }

    private func sample() async {
        guard !panel.paused else { return }
        do {
            try allowed()
            guard let app = NSWorkspace.shared.frontmostApplication, !secureInput(app.processIdentifier) else {
                panel.pauseLive()
                return
            }
            let generation = panel.generation
            guard let frame = try await preview(), frame.revision != lastRevision,
                  generation == panel.generation, !ended, !panel.paused else { return }
            let encoded = await Task.detached(priority:.utility) {
                frame.previewJPEG(maxEdge:768)
            }.value
            try allowed()
            guard !ended, !panel.paused, panel.generation == generation, !encoded.isEmpty,
                  NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
                  !secureInput(app.processIdentifier) else { return }
            lastRevision = frame.revision
            reply(["event":"video","jpeg":encoded,"sequence":Int(frame.sequence),"bundle":app.bundleIdentifier ?? ""])
        } catch {
            if !ended && !panel.paused { panel.pauseLive() }
        }
    }

    func check(_ id: Int?) throws {
        guard !ended, !panel.paused, epoch == id else { throw Failure("旧指令已中止") }
    }

    func submitRecording(_ text: String) {
        guard muted, !ended, !panel.paused, !text.isEmpty else { return }
        voice.onset()
        voice.words(text,true)
    }

    func typed(_ text:String) {
        guard !ended,!panel.paused,!text.isEmpty,text.utf16.count<=1500 else {return}
        interrupt()
        overlap=false
        hear(text,true)
    }

    private func interrupt() {
        panel.finishLesson()
        guard !ended, !panel.paused else { return }
        epoch += 1
        panel.commandEpoch = nil
        speaking = true
        // Never grant control to speech picked up from our own speaker.
        overlap = feedback.isSpeaking || ScreenInk.shared.audible || now-lastPlayback < 0.6
        stopPlayback()
        panel.cancelPreview()
        panel.pointer.hide()
        panel.clearAnnotation()
        panel.lastActivity = ProcessInfo.processInfo.systemUptime
        panel.show("正在听…")
        reply(["event":"onset","epoch":epoch])
    }

    private func hear(_ text: String,_ final: Bool) {
        guard !ended, !panel.paused else { return }
        let clean = text.trimmingCharacters(in:.punctuationCharacters.union(.whitespacesAndNewlines))
        if let lesson = panel.teaching {
            if ["停","等一下","先暂停","先停","等等","暂停","停一下","别动","停止","取消","算了","停下来",
                "结束协作","结束实时协作","退出协作","结束会话","退出实时协作"].contains(clean) {
                interrupt()
            } else {
                lesson.speaking = !final
                if final && !clean.isEmpty { lesson.add(["voice":String(clean.prefix(240))]) }
                panel.resize()
                return
            }
        }
        if final { speaking = false }
        if ["已就绪","已标注","请核对"].contains(clean) { return }
        if ["结束协作","结束实时协作","退出协作","结束会话","退出实时协作"].contains(clean) { end(); return }
        if overlap {
            panel.show("朗读已打断 · 请再说一次新指令")
            return
        }
        if ["停","等一下","先暂停","先停","等等","暂停","停一下","别动","停止","取消","算了","停下来"].contains(clean) {
            panel.show("已打断 · 说出新的目标")
        }
        panel.title(String(text.prefix(500)))
        panel.lastActivity = ProcessInfo.processInfo.systemUptime
        reply(["event":"speech","epoch":epoch,"text":text,"final":final])
    }

    @objc private func feedbackChanged() {
        if panel.announce.state != .on { stopPlayback() }
    }

    func stopPlayback() {
        ScreenInk.shared.interrupt()
        reading = false
        playbackTimer?.cancel()
        playbackTimer = nil
        if feedback.isSpeaking {
            lastPlayback = now
            feedback.stopSpeaking(at:.immediate)
        }
    }

    private func speak(_ phrase: String) {
        guard !speaking, panel.announce.state == .on else { return }
        let audio = AVSpeechUtterance(string:phrase)
        audio.voice = AVSpeechSynthesisVoice(language:"zh-CN")
        feedback.speak(audio)
        lastPlayback = now
        guard playbackTimer == nil else { return }
        playbackTimer = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for:.milliseconds(60))
                guard let self, !Task.isCancelled else { return }
                self.lastPlayback = self.now
                if !self.feedback.isSpeaking { self.playbackTimer=nil; return }
            }
        }
    }

    func read(_ text: String, chunk: String) {
        reading = true
        panel.show(String(text.prefix(160)))
        speak(String(chunk.prefix(160)))
    }

    func receipt(_ note: String, status: String) {
        panel.show(String(note.prefix(180)) + " · " + listeningStatus)
        if reading { reading = false; return }
        if ["game-verified","game-review"].contains(status) { speak(String(note.prefix(90))); return }
        speak(status == "opened" ? "已就绪" : status == "marked" ? "已标注" : "请核对")
    }

    private var listeningStatus: String { muted ? "收音已关闭" : "正在听" }

    private func toggleMicrophone() {
        guard !ended, !panel.paused else {return}
        if muted {
            do { try voice.start() }
            catch {panel.show(error.localizedDescription);return}
        } else {
            voice.stop()
            speaking=false
            overlap=false
        }
        panel.teaching?.speaking = false
        muted.toggle()
        panel.setRecording(!muted)
        panel.show(listeningStatus)
    }

    // A manual pause preserves the command epoch. Only new speech or a
    // replacement goal cancels the active instruction and its remaining steps.
    private func pause() {
        ScreenInk.shared.close()
        panel.finishLesson()
        voice.stop()
        panel.setRecording(false)
        speaking=false
        overlap=false
        stopPlayback()
        lastRevision = nil
        onSuspend()
        reply(["event":"pause","epoch":epoch])
    }

    private func resume(_ note: String) {
        guard !ended else { return }
        do {
            try allowed()
            if !muted { try voice.start() }
            panel.setRecording(!muted)
            reply(["event":"resume","epoch":epoch])
            panel.show(listeningStatus)
            if !note.isEmpty { interrupt(); overlap=false; hear(note,true) }
        } catch { end(failed:true) }
    }

    func end(failed: Bool = false) {
        ScreenInk.shared.close()
        guard !ended else { return }
        panel.finishLesson()
        ended = true
        // Release a pending RPC so that its epoch check can reject it.
        panel.paused = false
        epoch += 1
        ticker?.cancel()
        voice.stop()
        stopPlayback()
        panel.cancelPreview()
        onSuspend()
        reply(["event":"end","failed":failed])
    }
}
