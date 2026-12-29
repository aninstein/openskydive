import AVFoundation
import Foundation

struct Failure: Error { init(_ message:String) {} }

// Exercise the real local recognizer with generated speech when the output
// is headphones. No access to the microphone or any user audio.
@main struct SpeechFixture {
    static func main() async throws {
        guard #available(macOS 26,*) else {exit(2)}
        let sample=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".aiff")
        defer {try? FileManager.default.removeItem(at:sample)}
        let say=Process()
        say.executableURL=URL(fileURLWithPath:"/usr/bin/say")
        say.arguments=["-v","Tingting","-o",sample.path,CommandLine.arguments[1]]
        try say.run()
        say.waitUntilExit()
        guard say.terminationStatus==0 else {exit(3)}
        let file=try AVAudioFile(forReading:sample)
        let format=file.processingFormat
        let speech=try await LocalDictation(format:format)
        guard let buffer=AVAudioPCMBuffer(pcmFormat:format,frameCapacity:2048) else {exit(4)}
        while file.framePosition<file.length {
            try file.read(into:buffer)
            speech.append(buffer)
        }
        speech.finish()
        print(try await speech.recognize{ _ in })
    }
}
