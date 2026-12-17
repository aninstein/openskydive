import AppKit
import ScreenCaptureKit

// A desktopIndependentWindow filter is mandatory, even if the target disappears.
@available(macOS 15, *)
final class Recorder: NSObject, SCRecordingOutputDelegate {
    var stream: SCStream?
    var output: SCRecordingOutput?
    var filter: SCContentFilter!
    var done = false
    let settings = SCStreamConfiguration()

    @MainActor func start(_ window: NSWindow, file: URL?) async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
        guard let target = content.windows.first(where: {
            $0.windowID == window.windowNumber && $0.owningApplication?.processID == getpid()
        }) else { throw CocoaError(.fileNoSuchFile) }
        filter = SCContentFilter(desktopIndependentWindow: target)
        settings.width = Int(window.frame.width)
        settings.height = Int(window.frame.height)
        settings.showsCursor = false
        settings.capturesAudio = false
        settings.captureMicrophone = false
        settings.ignoreShadowsSingleWindow = true
        settings.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        guard let file else { return }
        let config = SCRecordingOutputConfiguration()
        config.outputURL = file
        config.outputFileType = .mp4
        let capture = SCStream(filter: filter, configuration: settings, delegate: nil)
        let writer = SCRecordingOutput(configuration: config, delegate: self)
        output = writer
        stream = capture
        try capture.addRecordingOutput(writer)
        try await capture.startCapture()
    }

    @MainActor func stop() async throws {
        guard let stream else { return }
        try await stream.stopCapture()
        for _ in 0..<100 {
            if done { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw CocoaError(.fileWriteUnknown)
    }
    func recordingOutputDidFinishRecording(_ recordingOutput: SCRecordingOutput) {
        DispatchQueue.main.async { self.done = true }
    }
    func recordingOutput(_ recordingOutput: SCRecordingOutput, didFailWithError error: Error) {
        FileHandle.standardError.write(Data(error.localizedDescription.utf8))
    }
}
