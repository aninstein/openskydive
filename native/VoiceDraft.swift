import AppKit
import AVFoundation
import Speech

// A voice note produces a draft unless the caller explicitly requests --voice-run.
@available(macOS 26, *)
func transcribeDraft(_ path: String) async throws -> String {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    guard file.length > 0, Double(file.length) / file.processingFormat.sampleRate <= 90,
          SpeechTranscriber.isAvailable,
          await SpeechTranscriber.installedLocales.contains(where: { $0.identifier == "zh_CN" })
    else { throw Failure("需要已安装的中文听写模型和 90 秒内的语音") }
    let recognizer = SpeechTranscriber(locale: Locale(identifier: "zh_CN"), preset: .transcription)
    let analyzer = SpeechAnalyzer(modules: [recognizer])
    let results = Task {
        var text = ""
        for try await result in recognizer.results { text += String(result.text.characters) }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    defer { results.cancel() }
    try await analyzer.start(inputAudioFile: file, finishAfterFile: true)
    let text = try await results.value
    guard !text.isEmpty, text.utf16.count <= 500 else { throw Failure("请检查录音内容与时长") }
    return text
}
