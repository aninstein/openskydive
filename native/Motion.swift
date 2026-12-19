import AppKit
import ScreenCaptureKit

// A single-window frame source with back pressure. No OCR, application state
// or cursor overlay is included in the stream used for feedback.
private final class WindowFrames: NSObject, SCStreamOutput, @unchecked Sendable {
    let queue = DispatchQueue(label: "openskydive.motion.frames", qos: .userInteractive)
    private var latest: (CVPixelBuffer, Double)?
    private let clock = SessionClock()
    private var recent: (CVPixelBuffer, Double)?

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid, let pixel = sample.imageBuffer,
            let data =
                (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
                as? [[SCStreamFrameInfo: Any]])?.first,
            data[.status] as? Int == SCFrameStatus.complete.rawValue,
            let ticks = (data[.displayTime] as? NSNumber)?.uint64Value,
            let time = clock.at(hostTicks: ticks)
        else { return }
        latest = (pixel, time)
        recent = latest
    }

    // A stationary window may emit no frames while the model is planning or
    // waiting for sound. Request a new capture rather than reuse an old token.
    func refresh(_ window: SCWindow, config: SCStreamConfiguration) async throws {
        let asked = clock.now()
        let sample = try await SCScreenshotManager.captureSampleBuffer(
            contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: config)
        guard let pixel = sample.imageBuffer, CVPixelBufferGetWidth(pixel) == config.width,
            CVPixelBufferGetHeight(pixel) == config.height,
            CVPixelBufferGetPixelFormatType(pixel) == kCVPixelFormatType_32BGRA else { return }
        queue.sync {
            if (recent?.1 ?? -1) < asked {
                latest = (pixel, asked)
                recent = latest
            }
        }
    }

    func age(_ time: Double) -> Double { clock.ms(since: time) }

    func take(readOnly: Bool = false) -> (Data, Double)? {
        guard
            let (pixel, time) = queue.sync(execute: {
                if readOnly { return recent }
                defer { latest = nil }
                return latest
            }),
            CVPixelBufferLockBaseAddress(pixel, .readOnly) == kCVReturnSuccess
        else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(pixel, .readOnly) }
        guard let src = CVPixelBufferGetBaseAddress(pixel)?.assumingMemoryBound(to: UInt8.self) else { return nil }
        let w = CVPixelBufferGetWidth(pixel)
        let h = CVPixelBufferGetHeight(pixel)
        let stride = CVPixelBufferGetBytesPerRow(pixel)
        var rgb = Data(count: w * h * 3)
        rgb.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
            let dst = bytes.bindMemory(to: UInt8.self)
            for y in 0..<h {
                let row = src.advanced(by: y * stride)
                for x in 0..<w {
                    let i = (y * w + x) * 3
                    dst[i] = row[4 * x + 2]
                    dst[i + 1] = row[4 * x + 1]
                    dst[i + 2] = row[4 * x]
                }
            }
        }
        return (rgb, time)
    }
}

@MainActor final class MotionSession {
    struct Message: Decodable {
        let op: String
        let pid: Int32?
        let x, y: Double?
        let frame: Int?
        let click: Bool?
        let pageDown: Bool?
        let sampleIdle, demo, trail: Bool?
        let note, label: String?
        let revision: Int?
    }
    weak var sharedPanel: Controls?
    private var presentation: Controls?
    private var previousClick: CGPoint?
    private var clicks = 0
    private var lease: Int32 = -1
    private let sharedLease: Bool
    init(sharedLease: Bool = false) { self.sharedLease = sharedLease }

    func stop() async {
        cancelled = true
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        presentation?.finishLesson()
        presentation?.clearAnnotation()
        presentation?.panel.orderOut(nil)
        cursor.hide()
        try? await stream?.stopCapture()
        stream = nil
        if lease >= 0 { close(lease); lease = -1 }
    }
    private var window: SCWindow?
    private var stream: SCStream?
    private let frames = WindowFrames()
    private let config = SCStreamConfiguration()
    private let cursor = AgentCursor()
    private var seq = 0
    private var started = 0.0
    private var captured = 0.0
    private var lastClick = -Double.infinity
    private var cancelled = false
    private var monitor: Any?
    private var title = ""
    private var now: Double { ProcessInfo.processInfo.systemUptime }

    func receive() {
        DispatchQueue.global().async {
            guard let line = readLine() else { exit(0) }
            Task { @MainActor in
                do {
                    let request = try JSONDecoder().decode(Message.self, from: Data(line.utf8))
                    reply(try await self.handle(request))
                    self.receive()
                } catch {
                    reply(["error": error.localizedDescription])
                    exit(1)
                }
            }
        }
    }

    private func begin(_ pid: pid_t) async throws -> JSON {
        guard window == nil, AXIsProcessTrusted(), CGPreflightScreenCaptureAccess(), CGPreflightPostEventAccess()
        else { throw Failure("Motion requires screen recording and accessibility access") }
        if !sharedLease {
            let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
                "Library/Application Support/dsh-openskydive")
            try FileManager.default.createDirectory(
                at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            lease = open(dir.appendingPathComponent("desktop.lock").path, O_CREAT | O_RDWR, 0o600)
            guard lease >= 0, flock(lease, LOCK_EX | LOCK_NB) == 0 else { throw Failure("Desktop busy") }
        }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let candidates = content.windows.filter {
            $0.owningApplication?.processID == pid && $0.owningApplication?.bundleIdentifier == "com.google.Chrome"
                && $0.windowLayer == 0 && $0.frame.width > 320 && $0.frame.height > 240
        }
        guard candidates.count == 1, let win = candidates.first, let name = win.title, !name.isEmpty,
            CGDisplayBounds(CGMainDisplayID()).contains(win.frame)
        else { throw Failure("Expected one unobstructed browser window on the main display") }
        window = win
        title = name
        try check(win)
        let scale = min(1, 800 / win.frame.width, 640 / win.frame.height)
        config.width = Int(win.frame.width * scale) / 2 * 2
        config.height = Int(win.frame.height * scale) / 2 * 2
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        config.queueDepth = 3
        config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
        let capture = SCStream(
            filter: SCContentFilter(desktopIndependentWindow: win), configuration: config, delegate: nil)
        try capture.addStreamOutput(frames, type: .screen, sampleHandlerQueue: frames.queue)
        try await capture.startCapture()
        stream = capture
        // Warm up the non-activating surface and accessibility server before
        // starting the latency budget for the first tracked sample.
        _ = cursor.fly(to: CGEvent(source: nil)?.location ?? .zero, speed: 0, hold: 0.25)
        var hit: AXUIElement?
        _ = AXUIElementCopyElementAtPosition(
            AXUIElementCreateSystemWide(), Float(win.frame.midX), Float(win.frame.midY), &hit)
        started = now
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [
            .keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel,
        ]) { [weak self] event in
            if event.cgEvent?.getIntegerValueField(.eventSourceUserData) != eventTag {
                MainActor.assumeIsolated {
                    guard let self else { return }
                    if event.type == .leftMouseDown, let p = event.cgEvent?.location,
                       let bar = self.presentation ?? self.sharedPanel, let lesson = bar.teaching,
                       p.y > win.frame.minY + 100, win.frame.contains(p),
                       !secureInput(pid), (try? self.check(win, at:p)) != nil {
                        if self.sharedPanel == nil { lesson.click(p, in:win.frame) }
                        bar.resize()
                    } else { self.cancelled = true }
                }
            }
        }
        return ["width": config.width, "height": config.height]
    }

    private func check(_ win: SCWindow, at point: CGPoint? = nil) throws {
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        guard session?["CGSSessionScreenIsLocked"] as? Bool != true,
            !cancelled, let pid = win.owningApplication?.processID,
            NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
            let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
                as? [JSON]
        else { throw Failure("Motion stopped on takeover or focus change") }
        // The Dock and Stage Manager can own transparent display-sized surfaces.
        // Check the actual hit-test owner, including overlaid panels.
        if let point {
            var hit: AXUIElement?
            var owner: pid_t = 0
            guard
                AXUIElementCopyElementAtPosition(
                    AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success,
                let hit, AXUIElementGetPid(hit, &owner) == .success, owner == pid
            else { throw Failure("Pointer target covered") }
        }
        for item in list {
            guard let id = item[kCGWindowNumber as String] as? CGWindowID,
                let raw = item[kCGWindowBounds as String] as? [String: Any],
                let rect = CGRect(dictionaryRepresentation: raw as CFDictionary)
            else { continue }
            if id == win.windowID {
                guard rect == win.frame else { throw Failure("Window resized") }
                // Chrome can decorate the original title during media playback.
                guard let current = item[kCGWindowName as String] as? String, current.contains(title)
                else { throw Failure("Window title changed") }
                guard item[kCGWindowOwnerPID as String] as? pid_t == pid else { break }
                return
            }
            if let point, rect.contains(point), item[kCGWindowLayer as String] as? Int == 0,
                item[kCGWindowOwnerPID as String] as? pid_t == pid
            {
                throw Failure("Different browser window")
            }
        }
        throw Failure("Motion window changed")
    }

    func handle(_ req: Message) async throws -> JSON {
        if req.op == "init", let pid = req.pid {
            let response = try await begin(pid)
            if req.demo == true, !sharedLease, let screen = NSScreen.screens.first {
                let bar = Controls(goal:"实时演示",control:true,image:true,local:true,screen:screen,submitted:true)
                presentation = bar
                bar.onEnd = { [weak self] in self?.cancelled = true }
                bar.demoPanel()
                bar.learn("阅读当前页面，识别规则和目标 · 可点击或语音教学")
            }
            return response
        }
        if let bar = presentation, let win = window {
            try check(win)
            if req.op == "lesson" {
                if let note = req.note { bar.learn(note) }
                let reply = bar.lessonResult(req.revision)
                if bar.teaching == nil { bar.show("已选择控制策略") }
                return reply
            }
            if req.op == "present", let note = req.note {
                bar.clearAnnotation()
                cursor.hide()
                bar.show(String(note.prefix(100)))
                if let x = req.x, let y = req.y, (0..<1).contains(x), (0..<1).contains(y), let label = req.label {
                    let p = CGPoint(x:win.frame.minX+x*win.frame.width,y:win.frame.minY+y*win.frame.height)
                    bar.moveAside(p)
                    bar.illustrate(p,tool:.arrow,size:CGSize(width:24,height:14),label:String(label.prefix(60)),seconds:4)
                    _ = cursor.fly(to:p,hold:3)
                }
                return [:]
            }
            if req.op == "labels" {
                let cfg = SCStreamConfiguration()
                cfg.width = Int(win.frame.width * 2)
                cfg.height = Int(win.frame.height * 2)
                cfg.showsCursor = false
                cfg.ignoreShadowsSingleWindow = true
                let img = try await SCScreenshotManager.captureImage(
                    contentFilter:SCContentFilter(desktopIndependentWindow:win),configuration:cfg)
                try check(win)
                let display = Display(CGMainDisplayID())
                return ["labels":try display.recognize(img),"width":display.width,"height":display.height]
            }
        }

        if req.op == "snapshot", let win = window, let (rgb, _) = frames.take(readOnly: true) {
            try check(win)
            // Read-only output for post-run review, never an input token.
            return ["rgb": rgb.base64EncodedString()]
        }
        guard let win = window, req.op == "step", req.frame == seq, !cancelled, now - started < 121
        else { throw Failure("Expired motion request or user takeover") }
        var clicked = false
        if let x = req.x, let y = req.y, frames.age(captured) < 100 {
            guard seq > 0, (0.0..<1).contains(x), (0.0..<1).contains(y)
            else { throw Failure("Expired motion frame") }
            let p = CGPoint(x: win.frame.minX + x * win.frame.width, y: win.frame.minY + y * win.frame.height)
            guard win.frame.insetBy(dx: 8, dy: 8).contains(p), p.y > win.frame.minY + 100
            else { throw Failure("Outside the content region") }
            guard presentation?.teaching == nil, sharedPanel?.teaching == nil else { throw Failure("Learning not finished") }
            presentation?.moveAside(p)
            try check(win, at: p)
            mouse(.mouseMoved, p)
            cursor.track(to: p)
            if req.pageDown == true, req.click != true, frames.age(captured) < 100 {
                let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
                    wheel1: -Int32(win.frame.height * 0.45), wheel2: 0, wheel3: 0)
                event?.setIntegerValueField(.eventSourceUserData, value: eventTag)
                event?.post(tap: .cghidEventTap)
            } else if req.click == true, frames.age(captured) < 100 {
                guard now - lastClick >= 0.075 else { throw Failure("Unsafe click timing") }
                mouse(.leftMouseDown, p)
                mouse(.leftMouseUp, p)
                lastClick = now
                cursor.press()
                clicked = true
                if req.trail == true, let bar = presentation {
                    if let previousClick { cursor.connect(from:previousClick,to:p) }
                    previousClick = p
                    clicks += 1
                    bar.show("实时听音 · 已点击 \(clicks) 次")
                }
            }
        }
        let deadline = now + 0.65
        var refresh = req.sampleIdle == true
        while now < deadline {
            if let (rgb, time) = frames.take(), frames.age(time) < 80 {
                captured = time
                seq += 1
                return [
                    "frame": seq, "time": time * 1000, "age": frames.age(time), "rgb": rgb.base64EncodedString(),
                    "clicked": clicked,
                ]
            }
            if refresh {
                refresh = false
                try check(win)
                try await frames.refresh(win, config: config)
                try check(win)
                continue
            }
            try await Task.sleep(for: .milliseconds(2))
        }
        throw Failure("Motion stream stalled")
    }
}
