import AVFoundation
import CoreGraphics
import Speech

// The engine keeps one input tap for the session. Rotate the recognition
// request at utterance boundaries, without closing and reopening the mic.
private final class SpeechPipe: @unchecked Sendable {
    private let lock = NSLock()
    private var consume: ((AVAudioPCMBuffer) -> Void)?
    private var finish: (() -> Void)?

    func replace(_ next: ((AVAudioPCMBuffer) -> Void)?, finish end: (() -> Void)? = nil) {
        lock.lock()
        let old = finish
        consume = next
        finish = end
        lock.unlock()
        old?()
    }

    func append(_ buffer: AVAudioPCMBuffer) -> Float {
        lock.lock()
        let write = consume
        lock.unlock()
        write?(buffer)
        let n = Int(buffer.frameLength)
        guard let samples = buffer.floatChannelData?[0], n > 0 else { return 0 }
        var power: Float = 0
        for i in 0..<n { power += samples[i] * samples[i] }
        return (power / Float(n)).squareRoot()
    }
}

struct VoiceActivity {
    var threshold: Float = 0.012
    private(set) var started = false
    private(set) var lastSound: Double = 0
    private var loud = 0
    mutating func hear(_ rms: Float, at time: Double) -> Bool {
        guard rms > threshold else { loud = 0; return false }
        lastSound = time
        loud += 1
        if !started && loud >= 2 { started = true; return true }
        return false
    }
    mutating func transcript(at time: Double) -> Bool {
        defer { started = true; lastSound = time }
        return !started
    }
    func quiet(at time: Double) -> Bool { started && time - lastSound >= 0.72 }
}

@MainActor final class StreamingVoice {
    var onset: () -> Void = {}
    var words: (String,Bool) -> Void = { _,_ in }
    var failed: () -> Void = {}
    private var engine: AVAudioEngine?
    private let pipe = SpeechPipe()
    private var service: SFSpeechRecognizer?
    private var task: SFSpeechRecognitionTask?
    private var analysis: Task<Void,Never>?
    private var output: AVAudioFormat?
    private var timer: Task<Void,Never>?
    private var token = UUID()
    private var gate = VoiceActivity()
    private var text = ""
    private var carry=""
    private var startedAt = 0.0
    private var errors = 0
    private var now: Double { ProcessInfo.processInfo.systemUptime }

    func prepare() async throws {
        if #available(macOS 26, *), SpeechSource.localAnalyzer {
            output = try await LocalDictation.outputFormat()
        }
        try Task.checkCancellation()
    }

    static func checkAccess(microphone: String, speech: String, localAnalyzer: Bool) throws {
        guard microphone == "allowed" else { throw Failure("请在系统设置中允许使用麦克风。") }
        guard localAnalyzer ? speech == "not-required" : speech == "allowed" else {
            throw Failure("请在系统设置中允许语音识别。")
        }
    }

    func start() throws {
        guard engine == nil else { return }
        try Self.checkAccess(microphone:PrivacyAccess.microphone.state, speech:PrivacyAccess.speech.state,
                             localAnalyzer:SpeechSource.localAnalyzer)
        if SpeechSource.localAnalyzer {
            guard output != nil else { throw Failure("本机普通话听写尚未就绪。") }
        } else {
            let locale = SpeechFallback.locale(voiceLanguage:"zh-CN")
            guard let recognizer = SFSpeechRecognizer(locale:locale), recognizer.supportsOnDeviceRecognition,
                  recognizer.isAvailable else { throw Failure("请在系统设置 → 键盘 → 听写中启用普通话。") }
            service = recognizer
        }
        let input = AVAudioEngine()
        let node = input.inputNode
        let format = node.outputFormat(forBus:0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw Failure("麦克风不可用") }
        engine = input
        errors = 0
        carry=""
        do { try beginTurn() } catch { engine = nil; service = nil; throw error }
        node.installTap(onBus:0,bufferSize:1024,format:format) { [weak self,pipe] buffer,_ in
            let rms = pipe.append(buffer)
            Task { @MainActor in
                guard let self, self.engine != nil else { return }
                let time = self.now
                if self.gate.hear(rms,at:time) { self.onset() }
            }
        }
        do { try input.start() } catch { stop(); throw error }
        timer = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for:.milliseconds(80))
                guard !Task.isCancelled, let self, self.engine != nil else { return }
                let time = self.now
                if (CGSessionCopyCurrentDictionary() as? [String:Any])?["CGSSessionScreenIsLocked"] as? Bool == true {
                    self.stop()
                    self.failed()
                    return
                }
                if !self.text.isEmpty && self.gate.quiet(at:time) {
                    self.finish()
                } else if time-self.startedAt>48 || (self.text.isEmpty && self.gate.started && time-self.gate.lastSound>2) {
                    // Keep long continuous speech across recognizer rotation.
                    // Do not execute the partial as a separate command.
                    if !self.text.isEmpty { self.carry=String(self.text.prefix(1501)) }
                    self.rotate()
                }
            }
        }
    }

    private func finish() {
        let final = text
        carry=""
        rotate()
        if !final.isEmpty { words(final,true) }
    }

    private func rotate() {
        do { try beginTurn() } catch { stop(); failed() }
    }

    private func update(_ value: String) {
        guard !value.isEmpty, text != carry + value else { return }
        errors = 0
        if gate.transcript(at:now) { onset() }
        text = carry + value
        words(text,false)
    }

    private func beginTurn() throws {
        guard let engine else { return }
        let id = UUID()
        token = id
        gate = VoiceActivity()
        startedAt = now
        text = carry
        if !carry.isEmpty { _=gate.transcript(at:startedAt) }
        if #available(macOS 26, *), let output {
            let speech = try LocalDictation(format:engine.inputNode.outputFormat(forBus:0),output:output)
            analysis?.cancel()
            pipe.replace(speech.append,finish:speech.finish)
            analysis = Task { [weak self] in
                do {
                    let result = try await speech.recognize { [weak self] value in
                        guard let self, self.token == id else { return }
                        self.update(value.trimmingCharacters(in:.whitespacesAndNewlines))
                    }
                    guard let self, self.token == id else { return }
                    self.update(result)
                    self.finish()
                } catch {
                    guard let self, self.token == id else { return }
                    self.stop()
                    self.failed()
                }
            }
            return
        }
        guard let service else { throw Failure("本机语音识别不可用。") }
        let previous = task
        let request = AppleOnDeviceSpeech.request()
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        request.contextualStrings = ["打开微信","计算器","不对","改成","结束协作","停一下","然后"]
        pipe.replace({ request.append($0) },finish:request.endAudio)
        previous?.cancel()
        task = service.recognitionTask(with:request) { [weak self] result,error in
            let value = result?.bestTranscription.formattedString.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
            let final = result?.isFinal == true
            Task { @MainActor in
                guard let self, self.token == id, self.engine != nil else { return }
                if error != nil {
                    // Empty utterances can time out on a quiet mic.
                    self.errors = self.now-self.startedAt < 2 ? self.errors+1 : 0
                    if self.errors>=3 || !self.text.isEmpty { self.stop(); self.failed() }
                    else { self.rotate() }
                    return
                }
                self.update(value)
                if final && self.engine != nil { self.finish() }
            }
        }
    }

    func stop() {
        token = UUID()
        timer?.cancel()
        timer = nil
        engine?.stop()
        engine?.inputNode.removeTap(onBus:0)
        engine = nil
        analysis?.cancel()
        analysis = nil
        pipe.replace(nil)
        task?.cancel()
        task = nil
        carry=""
        service = nil
        text = ""
    }
}
