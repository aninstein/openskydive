import AppKit
import CoreImage
import ScreenCaptureKit

// The stream stays in the helper. Keep only the newest surface plus Freefall's
// bounded change history. Never queue OCR or model requests behind old frames.
final class LiveScreen: NSObject, SCStreamDelegate, SCStreamOutput, @unchecked Sendable {
    struct Frame {
        let image: CGImage
        let sequence: UInt32
        let revision: UInt32
        let captured: Double
    }
    let display: Display
    private let queue = DispatchQueue(label: "openskydive.live.frames", qos: .userInitiated)
    private let clock = SessionClock()
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var gate = FrameGate()
    private var history = FrameHistory(staleMs: 0, capacity: 256)
    private var sequence: UInt32 = 0
    private var revision: UInt32 = 0
    private var latest: Frame?
    private var sceneVersion: UInt32 = 0
    private var listener: ((UInt32) -> Void)?
    func watch(_ handler: @escaping (UInt32) -> Void) {
        queue.sync { listener = handler }
    }
    func changedScene(since revision: UInt32) -> Bool {
        queue.sync { sceneVersion > revision }
    }
    private var stopped = false
    private var stream: SCStream?
    private var source: (SCContentFilter, SCStreamConfiguration)?

    init(_ display: Display) { self.display = display }

    @MainActor func start(hz:Int = 8) async throws {
        let (filter, config) = try await display.captureSource()
        config.queueDepth = 3
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.minimumFrameInterval = CMTime(value: 1, timescale: Int32(hz))
        let feed = SCStream(filter: filter, configuration: config, delegate: self)
        try feed.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await feed.startCapture()
        guard !queue.sync(execute: { stopped }) else {
            try? await feed.stopCapture()
            throw Failure("取景已停止")
        }
        stream = feed
        source = (filter, config)
    }

    @MainActor func setRate(_ hz:Int) {
        guard let (_, config) = source, let stream else {return}
        config.minimumFrameInterval = CMTime(value:1,timescale:Int32(hz))
        stream.updateConfiguration(config) { _ in }
    }

    @MainActor func stop() {
        clear()
        stream?.stopCapture { _ in }
        stream = nil
        source = nil
    }

    private func clear() {
        queue.sync {
            stopped = true
            latest = nil
            gate.reset()
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        queue.async { [self] in stopped = true; latest = nil; gate.reset() }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first,
              let status = info[.status] as? Int, status == SCFrameStatus.complete.rawValue,
              let ticks = (info[.displayTime] as? NSNumber)?.uint64Value,
              let time = clock.at(hostTicks: ticks) else { return }
        ingest(sample, time)
    }

    private func ingest(_ sample: CMSampleBuffer, _ time: Double) {
        if let buffer = sample.imageBuffer { ingest(buffer, time) }
    }

    private func ingest(_ buffer: CVPixelBuffer, _ time: Double) {
        guard !stopped, time >= (latest?.captured ?? 0),
              CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
              CVPixelBufferGetWidth(buffer) == display.width, CVPixelBufferGetHeight(buffer) == display.height,
              CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return }
        let grid = CVPixelBufferGetBaseAddress(buffer).map {
            FrameGate.grid(bytes: $0, width: display.width, height: display.height,
                           bytesPerRow: CVPixelBufferGetBytesPerRow(buffer))
        }
        CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
        guard let grid else { return }
        let pixels = CIImage(cvPixelBuffer: buffer)
        guard let image = context.createCGImage(pixels, from: pixels.extent) else { return }
        sequence &+= 1
        let priorGrid = gate.last
        if let rect = gate.feed(grid, width: display.width, height: display.height) {
            revision = sequence
            history.record(seq: sequence, ts: time, changedRect: rect)
            if let priorGrid, Self.largeChange(priorGrid,grid) {
                sceneVersion = sequence
                listener?(sequence)
            }
        }
        latest = Frame(image: image, sequence: sequence, revision: revision, captured: time)
    }

    // Quiet desktops may deliver no new frames. A fresh sample through the
    // same filter also fences a delayed callback from before the last input.
    @MainActor func next(after minimum: Double) async throws -> Frame {
        guard let (filter, config) = source else { throw Failure("实时画面不可用") }
        for _ in 0..<8 {
            if let frame = queue.sync(execute: { latest }), frame.captured >= minimum,
               clock.now() - frame.captured < 0.3 { return frame }
            try await Task.sleep(for: .milliseconds(16))
        }
        let asked = clock.now()
        let sample = try await SCScreenshotManager.captureSampleBuffer(contentFilter: filter, configuration: config)
        let frame = queue.sync { ingest(sample, asked); return latest }
        guard let frame, frame.captured >= asked else { throw Failure("未取得最新画面") }
        return frame
    }

    // A blinking cursor or a couple of distant menu-bar updates must not
    // cancel a turn. Count actual luma changes, not the enclosing rectangle.
    static func largeChange(_ old: [UInt8], _ new: [UInt8]) -> Bool {
        guard old.count == new.count else { return true }
        var changed = 0
        for i in new.indices where abs(Int(old[i])-Int(new[i])) > 20 {
            changed += 1
            if changed > new.count / 5 { return true }
        }
        return false
    }

    func current() throws -> Frame? {
        try queue.sync {
            guard !stopped else { throw Failure("取景流已停止") }
            return latest
        }
    }
    func now() -> Double { clock.now() }

    func stale(_ base: UInt32, x: Int, y: Int) -> Bool {
        queue.sync {
            stopped || !history.entries.contains { $0.seq == base } ||
                history.isStale(seq: base, now: clock.now(), point: (x,y), radius: 24)
        }
    }
}

// Deterministic pixel input into the same frame path, without a display grant.
extension LiveScreen {
    @MainActor static func selfTest(_ display: Display) throws {
        let feed = LiveScreen(display)
        let w = display.width, h = display.height
        func pixels(_ value: Int32, patch: Bool = false) throws -> CVPixelBuffer {
            var buffer: CVPixelBuffer?
            let attrs = [kCVPixelBufferIOSurfacePropertiesKey as String: [:]] as CFDictionary
            guard CVPixelBufferCreate(nil,w,h,kCVPixelFormatType_32BGRA,attrs,&buffer) == kCVReturnSuccess,
                  let buffer, CVPixelBufferLockBaseAddress(buffer,[]) == kCVReturnSuccess else { throw Failure("test frame") }
            defer { CVPixelBufferUnlockBaseAddress(buffer,[]) }
            let stride = CVPixelBufferGetBytesPerRow(buffer)
            let bytes = CVPixelBufferGetBaseAddress(buffer)!
            memset(bytes,255,stride*h)
            for row in 0..<(patch ? h/8 : h) {
                memset(bytes.advanced(by:row*stride),value,(patch ? w/8 : w)*4)
            }
            return buffer
        }
        let white = try pixels(255), patch = try pixels(0,patch:true), black = try pixels(0)
        feed.queue.sync {
            feed.ingest(white,0)
            feed.ingest(white,0.001)
            feed.ingest(patch,0.002)
            feed.ingest(black,0.001) // out of order
        }
        Thread.sleep(forTimeInterval:0.005)
        guard feed.latest?.revision == 3, feed.history.entries.count == 2,
              feed.stale(1,x:10,y:10), !feed.stale(1,x:w/2,y:h/2),
              !feed.changedScene(since:1) else { throw Failure("live frame drift") }
        feed.queue.sync { feed.ingest(black,0.003) }
        guard feed.changedScene(since:3) else { throw Failure("scene replacement") }
        feed.stop()
        feed.queue.sync { feed.ingest(white,0.004) }
        guard feed.latest == nil, feed.stale(3,x:w/2,y:h/2) else { throw Failure("live stop") }
    }
}


extension LiveScreen.Frame {
    func previewJPEG(maxEdge: Int) -> String {
        let w = image.width, h = image.height
        let scale = min(1,Double(maxEdge)/Double(max(w,h)))
        guard let bitmap = CGContext(data:nil,width:Int(Double(w)*scale),height:Int(Double(h)*scale),
            bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),
            bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else { return "" }
        bitmap.interpolationQuality = .medium
        bitmap.draw(image,in:CGRect(x:0,y:0,width:bitmap.width,height:bitmap.height))
        guard let image = bitmap.makeImage() else { return "" }
        return NSBitmapImageRep(cgImage:image).representation(using:.jpeg,properties:[.compressionFactor:0.65])?.base64EncodedString() ?? ""
    }
}
