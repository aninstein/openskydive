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
        var changedRows: CGRect? = nil
    }
    let display: Display
    private let queue = DispatchQueue(label: "openskydive.live.frames", qos: .userInitiated)
    private let clock = SessionClock()
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var gate = FrameGate()
    private var history = FrameHistory(staleMs: 0, capacity: 256)
    // The bounding box of two distant animations can cover a stationary target.
    // Remember the last revision of each cell, including changes that reverted.
    private var changes = [UInt32](repeating:0,count:FrameGate.rows * FrameGate.cols)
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
    private struct Waiter {
        let minimum:Double
        let continuation:CheckedContinuation<Frame?,Error>
    }
    private var waiting:[UUID:Waiter]=[:]

    // Registration, frame arrival, timeout, cancellation and shutdown all
    // consume the same entry on the capture queue. No missed wakeup or double resume.
    private func finish() {
        stopped=true
        latest=nil
        gate.reset()
        listener=nil
        for waiter in waiting.values {waiter.continuation.resume(throwing:Failure("取景流已停止"))}
        waiting.removeAll()
    }

    func waitForFrame(after minimum:Double, timeoutMs:Int=128) async throws -> Frame? {
        let id=UUID()
        return try await withTaskCancellationHandler(operation:{
            try await withCheckedThrowingContinuation { continuation in
                queue.sync {
                    if Task.isCancelled {continuation.resume(throwing:CancellationError());return}
                    if stopped {continuation.resume(throwing:Failure("取景流已停止"));return}
                    if let frame=latest, frame.captured >= minimum, clock.now()-frame.captured < 0.3 {
                        continuation.resume(returning:frame)
                        return
                    }
                    waiting[id]=Waiter(minimum:minimum,continuation:continuation)
                    queue.asyncAfter(deadline:.now() + .milliseconds(timeoutMs)) { [weak self] in
                        self?.waiting.removeValue(forKey:id)?.continuation.resume(returning:nil)
                    }
                }
            }
        },onCancel:{
            self.queue.async { [self] in
                waiting.removeValue(forKey:id)?.continuation.resume(throwing:CancellationError())
            }
        })
    }

    private var stopped = false
    private var stream: SCStream?
    private var source: (SCContentFilter, SCStreamConfiguration)?

    init(_ display: Display) { self.display = display }

    @MainActor func start(hz:Int = 8,onlyPID:pid_t? = nil) async throws {
        let (filter, config) = try await display.captureSource(onlyPID:onlyPID)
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
        queue.sync { finish() }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        queue.async { [self] in finish() }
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
            if let priorGrid {
                for index in grid.indices where abs(Int(grid[index])-Int(priorGrid[index])) > gate.threshold {
                    changes[index] = revision
                }
            }
            if let priorGrid, Self.largeChange(priorGrid,grid) {
                sceneVersion = sequence
                listener?(sequence)
            }
        }
        let frame=Frame(image:image,sequence:sequence,revision:revision,captured:time)
        latest=frame
        if clock.now()-time < 0.3 {
            for (id,waiter) in waiting where time >= waiter.minimum {
                waiting.removeValue(forKey:id)?.continuation.resume(returning:frame)
            }
        }
    }

    // Quiet desktops may deliver no new frames. A fresh sample through the
    // same filter also fences a delayed callback from before the last input.
    @MainActor func next(after minimum: Double) async throws -> Frame {
        guard let (filter, config) = source else { throw Failure("实时画面不可用") }
        if let frame=try await waitForFrame(after:minimum) {
            try Task.checkCancellation()
            return frame
        }
        try Task.checkCancellation()
        let asked = clock.now()
        let sample = try await SCScreenshotManager.captureSampleBuffer(contentFilter: filter, configuration: config)
        try Task.checkCancellation()
        // A delayed display sample must not acquire the timestamp of this callback.
        let metadata=(CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary:false) as? [[SCStreamFrameInfo:Any]])?.first
        let ticks=(metadata?[.displayTime] as? NSNumber)?.uint64Value
        let captured=ticks.flatMap {clock.at(hostTicks:$0)} ?? asked
        let frame = queue.sync { ingest(sample, captured); return latest }
        guard let frame, frame.captured >= minimum, clock.now()-frame.captured < 0.3 else { throw Failure("未取得最新画面") }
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

    func current(since base: UInt32? = nil) throws -> Frame? {
        try queue.sync {
            guard !stopped else { throw Failure("取景流已停止") }
            guard var sample = latest, let base, base < sample.revision,
                  let index = history.entries.firstIndex(where: { $0.seq == base }) else { return latest }
            // Include skipped revisions under backpressure. Full-width strips
            // preserve labels spanning the edge of a small changed rectangle.
            var rows = CGRect.null
            for change in history.entries.dropFirst(index + 1) {
                guard let r = change.changedRect, r.count == 4 else { return latest }
                rows = rows.union(CGRect(x:0,y:r[1]-32,width:display.width,height:r[3]+64))
            }
            let bounds = CGRect(x:0,y:0,width:display.width,height:display.height)
            sample.changedRows = rows.intersection(bounds)
            return sample
        }
    }
    func now() -> Double { clock.now() }

    func stale(_ base: UInt32, x: Int, y: Int) -> Bool {
        queue.sync {
            guard !stopped, history.entries.contains(where:{ $0.seq == base }), sceneVersion <= base,
                  (0..<display.width).contains(x), (0..<display.height).contains(y) else { return true }
            if revision == base { return false }
            func span(_ pixel:Int,_ size:Int,_ cells:Int) -> ClosedRange<Int> {
                let first = max(0,(pixel - 25) * cells / size)
                let last = min(cells - 1,(pixel + 25) * cells / size)
                return first...last
            }
            let columns = span(x,display.width,FrameGate.cols)
            for row in span(y,display.height,FrameGate.rows) {
                for column in columns where changes[row * FrameGate.cols + column] > base {return true}
            }
            return false
        }
    }
}

#if OPENSKY_TESTS
// Deterministic pixel input into the same frame path, without a display grant.
extension LiveScreen {
    @MainActor static func selfTest(_ display: Display) throws {
        let feed = LiveScreen(display)
        let w = display.width, h = display.height
        func pixels(_ value: Int32, patch: Bool = false, opposite:Bool = false) throws -> CVPixelBuffer {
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
                if opposite { memset(bytes.advanced(by:(h-1-row)*stride+(w-w/8)*4),value,w/8*4) }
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
        guard let band = try feed.current(since:1)?.changedRows, band.minY == 0, band.maxY < CGFloat(h),
              try feed.current(since:0)?.changedRows == nil else { throw Failure("missing changed rows") }
        let corners = try pixels(0,patch:true,opposite:true)
        feed.queue.sync { feed.ingest(white,0.0022);feed.ingest(corners,0.0025);feed.ingest(white,0.0028) }
        guard feed.stale(4,x:10,y:10), feed.stale(4,x:w-10,y:h-10), !feed.stale(4,x:w/2,y:h/2)
        else {throw Failure("disjoint changes should not invalidate an unchanged target")}
        guard let combined = try feed.current(since:4)?.changedRows, combined.height == CGFloat(h)
        else { throw Failure("missed skipped screen revision") }
        feed.queue.sync { feed.ingest(black,0.003) }
        guard feed.changedScene(since:3) else { throw Failure("scene replacement") }
        // Exercise the production registration race without a screen grant.
        let probe=LiveScreen(display)
        let done=DispatchSemaphore(value:0)
        Task.detached {
            do {
                probe.queue.sync {probe.ingest(white,0)}
                let minimum=probe.now()
                let requested=Task {try await probe.waitForFrame(after:minimum,timeoutMs:1000)}
                for _ in 0..<100 {
                    if probe.queue.sync(execute:{!probe.waiting.isEmpty}) {break}
                    try await Task.sleep(for:.milliseconds(2))
                }
                probe.queue.sync {
                    probe.ingest(patch,probe.now())
                }
                guard let fresh=try await requested.value, fresh.sequence==2,
                      try await probe.waitForFrame(after:probe.now()+1,timeoutMs:4)==nil else {return}
                let cancelled=Task {try await probe.waitForFrame(after:probe.now()+1,timeoutMs:500)}
                cancelled.cancel()
                do {_=try await cancelled.value;return} catch is CancellationError {}
                let stopped=Task {try await probe.waitForFrame(after:probe.now()+1,timeoutMs:500)}
                try await Task.sleep(for:.milliseconds(5))
                probe.clear()
                do {_=try await stopped.value;return} catch is Failure {}
                guard probe.queue.sync(execute:{probe.waiting.isEmpty}) else {return}
                done.signal()
            } catch {return}
        }
        guard done.wait(timeout:.now()+3) == .success else {throw Failure("frame wake, cancellation or stop")}
        feed.stop()
        feed.queue.sync { feed.ingest(white,0.004) }
        guard feed.latest == nil, feed.stale(3,x:w/2,y:h/2) else { throw Failure("live stop") }
    }
}
#endif

extension LiveScreen.Frame {
    // Only a local preview consumer receives this hint. No action coordinates,
    // and the foreground planner always reads the actual decision frame again.
    func preview(maxEdge: Int) -> (jpeg: String, words: [String]) {
        let jpeg = previewJPEG(maxEdge:maxEdge)
        let crop = changedRows.flatMap { image.cropping(to:$0) } ?? image
        let rows = (try? Display.readText(crop,detailed:false)) ?? []
        return (jpeg, rows.prefix(64).compactMap { $0["text"] as? String })
    }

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
