import AVFoundation
import ScreenCaptureKit

// Only the audio output is subscribed. No display pixels, microphone or files.
final class Output: NSObject, SCStreamOutput, SCStreamDelegate {
    private let metadata = CommandLine.arguments.contains("--clock-v1") ? FileHandle(fileDescriptor:3) : nil
    private let instance=UUID().uuidString
    private var sequence=0
    func stream(_ stream: SCStream, didStopWithError error: Error) { exit(2) }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sample.isValid, let desc = sample.formatDescription,
            let format = CMAudioFormatDescriptionGetStreamBasicDescription(desc)?.pointee,
            format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32,
            format.mSampleRate == 48000, format.mChannelsPerFrame == 1
        else { return }
        do {
            try sample.withAudioBufferList { buffers, _ in
                guard let bytes = buffers.first, let p = bytes.mData else { return }
                if let metadata {
                    let timestamp=sample.presentationTimeStamp.seconds
                    let now=CMClockGetTime(CMClockGetHostTimeClock()).seconds
                    guard timestamp.isFinite, now.isFinite, (-0.1...0.5).contains(now-timestamp),
                          Int(bytes.mDataByteSize)==sample.numSamples*4 else {exit(4)}
                    sequence+=1
                    let fields:[String:Any]=["version":1,"instance":instance,"seq":sequence,
                        "samples":sample.numSamples,"startMs":(ProcessInfo.processInfo.systemUptime-(now-timestamp))*1000]
                    var line=try JSONSerialization.data(withJSONObject:fields)
                    line.append(10)
                    try metadata.write(contentsOf:line)
                }
                try FileHandle.standardOutput.write(contentsOf: Data(bytes: p, count: Int(bytes.mDataByteSize)))
            }
        } catch { exit(3) }
    }
}

@main struct SystemAudio {
    static func main() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) else { exit(1) }
        let config = SCStreamConfiguration()
        config.width = 32
        config.height = 32
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        config.capturesAudio = true
        config.sampleRate = 48000
        config.channelCount = 1
        let tap = Output()
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let stream = SCStream(filter: filter, configuration: config, delegate: tap)
        try stream.addStreamOutput(tap, type: .audio, sampleHandlerQueue: DispatchQueue(label: "audio"))
        try await stream.startCapture()
        try await Task.sleep(for: .seconds(120))
        try await stream.stopCapture()
    }
}
