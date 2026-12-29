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
        let frame, durationMs: Int?
        let points: [[Double]]?
        let click: Bool?
        let pageDown: Bool?
        let sampleIdle, demo, trail, flight: Bool?
        let note, label, entry: String?
        let revision: Int?
    }
    weak var sharedPanel: Controls?
    private var presentation: Controls?
    private var tracking = false
    private var inputs = 0
    private var following = false
    private var lastInputPhase:Double?
    private var previousClick: CGPoint?
    private var clicks = 0
    private var lease: Int32 = -1
    private let sharedLease: Bool
    init(sharedLease: Bool = false) { self.sharedLease = sharedLease }

    func stop() async {
        cancelled = true
        if !sharedLease {InputDispatch.stop()}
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
    private var layout=DisplayLayout.current()
    private var stream: SCStream?
    private let frames = WindowFrames()
    private let config = SCStreamConfiguration()
    private let cursor = AgentCursor()
    private var seq = 0
    private var started = 0.0
    private var captured = 0.0
    private let captureScope=UUID().uuidString
    private var pageRev=1
    private var document:String?
    private var lastClick = -Double.infinity
    private var cancelled = false
    private var monitor: Any?
    private var title = ""
    private var now: Double { ProcessInfo.processInfo.systemUptime }

    func receive() {
        DispatchQueue.global().async {
            guard let line = readLine() else { DispatchQueue.main.async { terminateHelper() }; return }
            Task { @MainActor in
                do {
                    let request = try JSONDecoder().decode(Message.self, from: Data(line.utf8))
                    reply(try await self.handle(request))
                    self.receive()
                } catch {
                    reply(["error": error.localizedDescription])
                    InputDispatch.stop()
                    exit(1)
                }
            }
        }
    }

    private func prepare(_ demo:Bool, entry:String?) throws {
        guard presentation == nil, !sharedLease, let screen=NSScreen.screens.first else {
            throw Failure("Motion already active")
        }
        try acquire()
        let bar = Controls(goal:"实时视觉",control:true,image:true,local:true,screen:screen,submitted:true)
        let owner = InputOwnership { _ in terminateHelper() }
        try owner.start()
        InputDispatch.owner = owner
        bar.ownership = owner
        presentation = bar
        let shared = bar.shareActivity(.browser,entry:entry)
        if !shared { bar.attachFeedback() }
        // The native timeline cannot resume a stale gesture after takeover.
        bar.onPause = { terminateHelper() }
        bar.onEnd = { terminateHelper() }
        if demo {
            bar.demoPanel()
        } else {
            tracking = true
            if shared { return }
            let name = entry == "mcp" ? "OpenSkydive MCP" : entry == "cli" ? "OpenSkydive CLI" : "OpenSkydive"
            bar.beginStrip(name + " · 实时控制",note:"正在打开浏览器…")
        }
        if !shared { bar.serveStandalone(showTask:true) }
    }

    private func progress(_ name:String) {
        guard tracking else {return}
        following = false
        inputs += 1
        lastInputPhase = now
        let phase:TaskPhase = name.hasPrefix("长按") ? .hold : name.hasPrefix("沿轨迹") ? .drag :
            name.hasPrefix("滚动") ? .scroll : .click
        presentation?.activityLink?.update(phase,count:inputs)
        presentation?.show("\(name)  ·  第 \(inputs) 次操作")
    }

    private func acquire() throws {
        guard window == nil, AXIsProcessTrusted(), CGPreflightScreenCaptureAccess(), CGPreflightPostEventAccess()
        else { throw Failure("Motion requires screen recording and accessibility access") }
        guard CGSessionCopyCurrentDictionary().flatMap({ $0 as? [String: Any] })?["CGSSessionScreenIsLocked"] as? Bool != true
        else { throw Failure("Mac 已锁屏，实时控制已停止。请在本机解锁后重试。") }
        if !sharedLease && lease < 0 {
            let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
                "Library/Application Support/dsh-openskydive")
            try FileManager.default.createDirectory(
                at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            lease = open(dir.appendingPathComponent("desktop.lock").path, O_CREAT | O_RDWR, 0o600)
            guard lease >= 0, flock(lease, LOCK_EX | LOCK_NB) == 0 else { throw Failure("Desktop busy") }
        }
    }

    private func begin(_ pid: pid_t) async throws -> JSON {
        try acquire()
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let candidates = content.windows.filter {
            $0.owningApplication?.processID == pid && $0.owningApplication?.bundleIdentifier == "com.google.Chrome"
                && $0.windowLayer == 0 && $0.frame.width > 320 && $0.frame.height > 240
        }
        layout=DisplayLayout.current()
        guard candidates.count == 1, let win = candidates.first, let name = win.title, !name.isEmpty,
            layout.owner(win.frame)?.rect.contains(win.frame)==true
        else { throw Failure("Expected one unobstructed browser window on a single display") }
        if let route=sharedPanel?.route,let tile=layout.owner(win.frame) {
            guard route.current(),!route.explicit || route.id==tile.id else {throw Failure("窗口不在指定屏幕")}
            try route.move(tile.id,reason:"unique-window")
            sharedPanel?.activityLink?.screen=route.label
        }
        window = win
        title = name
        document=focusedWindow(pid).flatMap { attribute($0,kAXDocumentAttribute) as? String }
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
                    } else if self.sharedLease { self.cancelled = true }
                }
            }
        }
        return ["width": config.width, "height": config.height,"audioClock":1]
    }

    private func check(_ win: SCWindow, at point: CGPoint? = nil) throws {
        if presentation?.teaching == nil {try presentation?.ownership?.check()}
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        guard sharedPanel?.route?.current() != false,layout==DisplayLayout.current(),session?["CGSSessionScreenIsLocked"] as? Bool != true,
            !cancelled, let pid = win.owningApplication?.processID,
            NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
            !secureInput(pid),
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

    static func gesturePath(_ points: [[Double]], in frame: CGRect) throws -> [CGPoint] {
        guard (1...128).contains(points.count) else { throw Failure("Invalid motion path length") }
        let path = try points.map { pair -> CGPoint in
            guard pair.count == 2, pair.allSatisfy({ (0.0..<1).contains($0) })
            else { throw Failure("Invalid motion path") }
            let point = CGPoint(x: frame.minX + pair[0] * frame.width,
                                y: frame.minY + pair[1] * frame.height)
            guard frame.insetBy(dx: 8, dy: 8).contains(point), point.y > frame.minY + 100
            else { throw Failure("Outside the content region") }
            return point
        }
        return path
    }

    private func approach(_ point: CGPoint, in win: SCWindow) async throws {
        // Reuse the original curved flight for discrete visual actions.
        // Never hold up continuous tracking or consume the freshness budget.
        guard frames.age(captured) < 30 else { return }
        let flight = cursor.fly(to:point, speed:0.065)
        if flight > 0 {
            try await Task.sleep(for:.seconds(flight))
            try check(win, at:point)
        }
    }

    // One fresh frame authorizes one bounded gesture. Keep the release guard
    // active across suspension, including focus changes and cancellation.
    private func gesture(_ req: Message, _ win: SCWindow) async throws -> JSON {
        guard let points = req.points,
            let ms = req.durationMs, (80...5000).contains(ms), req.frame == seq, seq > 0,
            now - started + Double(ms) / 1000 < 121, now - lastClick >= 0.075,
            presentation?.teaching == nil, sharedPanel?.teaching == nil, !InputDispatch.pressed
        else { throw Failure("Invalid motion gesture") }
        let path = try Self.gesturePath(points, in: win.frame)
        let first = path[0]
        for p in path { presentation?.moveAside(p) }
        try check(win, at: first)
        try await approach(first, in:win)
        guard frames.age(captured) < 100 else { throw Failure("Expired motion frame") }
        captured = -Double.infinity
        try InputDispatch.mouse(.mouseMoved, first)
        cursor.track(to:first, arriving:true)
        try InputDispatch.mouse(.leftMouseDown, first)
        previousClick = nil
        if path.count > 1 { cursor.beginDrag(at:first) }
        let start = now
        progress(path.count > 1 ? "沿轨迹拖动" : "长按 " + String(format:"%g",Double(ms)/1000) + " 秒")
        defer {
            if InputDispatch.pressed {try? InputDispatch.release(cancelled:true)}
            if path.count > 1 { cursor.endDrag() }
            lastClick = now
        }
        cursor.press()
        let steps = Int(ceil(Double(ms) / 16))
        for index in 1...steps {
            let due = start + Double(ms * index) / Double(steps) / 1000
            try await Task.sleep(for: .seconds(max(0, due - now)))
            let position = Double(index * (path.count - 1)) / Double(steps)
            let a = path[Int(position)], b = path[Int(ceil(position))]
            let fraction = position - floor(position)
            let point = CGPoint(x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction)
            try check(win, at: point)
            guard now - due < 0.1 else { throw Failure("Motion gesture stalled") }
            if path.count > 1 {
                try InputDispatch.mouse(.leftMouseDragged, point)
                cursor.track(to: point)
            }
        }
        try InputDispatch.release()
        return ["performed": true, "downMs": start * 1000]
    }

    func handle(_ req: Message) async throws -> JSON {
        if req.op == "prepare" {
            try prepare(req.demo == true, entry:req.entry)
            return ["visible":presentation?.activityLink != nil || presentation?.panel.isVisible == true]
        }
        if req.op == "phase", let phase = TaskPhase(rawValue:req.note ?? ""), let presentation {
            lastInputPhase = nil
            presentation.reportPhase(phase)
            return [:]
        }
        if req.op == "init", let pid = req.pid {
            if !sharedLease && presentation == nil { try prepare(req.demo == true, entry:req.entry) }
            presentation?.activityLink?.update(.analyze)
            let response = try await begin(pid)
            if req.demo == true { presentation?.learn("阅读当前页面，识别规则和目标 · 可点击或语音教学") }
            else { presentation?.show("正在识别画面…") }
            return response
        }
        if req.op == "review", !sharedLease {
            lastInputPhase = nil
            presentation?.reportPhase(.review)
            return [:]
        }
        if req.op == "finish", !sharedLease {
            InputDispatch.stop()
            presentation?.finishStrip()
            cursor.hide()
            cancelled = true
            return tracking ? ["inputs":inputs] : [:]
        }
        if !tracking, let bar = presentation, let win = window {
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
        }
        if req.op == "labels", let win = window {
            try check(win)
            let cfg = SCStreamConfiguration()
            cfg.width = Int(win.frame.width * 2)
            cfg.height = Int(win.frame.height * 2)
            cfg.showsCursor = false
            cfg.ignoreShadowsSingleWindow = true
            let img = try await SCScreenshotManager.captureImage(
                contentFilter:SCContentFilter(desktopIndependentWindow:win),configuration:cfg)
            try check(win)
            guard let tile=layout.owner(win.frame) else {throw Failure("Display disconnected")}
            let display = Display(tile.id)
            return ["labels":try display.recognize(img),"width":display.width,"height":display.height]
        }

        if req.op == "gesture", let win = window {
            return try await gesture(req, win)
        }
        if req.op == "snapshot", let win = window, let (rgb, stamp) = frames.take(readOnly: true) {
            try check(win)
            // Read-only output for post-run review, never an input token.
            if tracking && (req.note == "recognize" || lastInputPhase.map({now - $0 > 0.65}) == true) {
                lastInputPhase = nil
                presentation?.reportPhase(.recognize)
            }
            return ["rgb": rgb.base64EncodedString(), "observedMs": now * 1000-frames.age(stamp),
                "scope":captureScope,"pageRev":pageRev,"controlRev":presentation?.ownership?.revision ?? 1]
        }
        guard let win = window, req.op == "step", req.frame == seq, !cancelled, now - started < 121
        else { throw Failure("Expired motion request or user takeover") }
        if req.sampleIdle==true, let pid=win.owningApplication?.processID {
            let current=focusedWindow(pid).flatMap { attribute($0,kAXDocumentAttribute) as? String }
            if document != current {
                document=current
                pageRev+=1
                if req.click==true {throw Failure("Sound or input page changed")}
            }
        }
        var clicked = false
        var downMs = 0.0
        if let x = req.x, let y = req.y, frames.age(captured) < 100 {
            guard seq > 0, (0.0..<1).contains(x), (0.0..<1).contains(y)
            else { throw Failure("Expired motion frame") }
            let p = CGPoint(x: win.frame.minX + x * win.frame.width, y: win.frame.minY + y * win.frame.height)
            guard win.frame.insetBy(dx: 8, dy: 8).contains(p), p.y > win.frame.minY + 100
            else { throw Failure("Outside the content region") }
            guard presentation?.teaching == nil, sharedPanel?.teaching == nil else { throw Failure("Learning not finished") }
            presentation?.moveAside(p)
            try check(win, at: p)
            let flight = req.flight == true && req.click == true
            if flight {
                try await approach(p, in:win)
                guard frames.age(captured) < 100 else { throw Failure("Expired motion frame") }
            }
            try InputDispatch.mouse(.mouseMoved, p)
            cursor.track(to:p, arriving:flight)
            if tracking && !following && req.click != true {
                following = true
                lastInputPhase = nil
                presentation?.reportPhase(.track)
            }
            if req.pageDown == true, req.click != true, frames.age(captured) < 100 {
                let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
                    wheel1: -Int32(win.frame.height * 0.45), wheel2: 0, wheel3: 0)
                try InputDispatch.single(event)
                progress("滚动画面")
            } else if req.click == true, frames.age(captured) < 100 {
                guard now - lastClick >= 0.075 else { throw Failure("Unsafe click timing") }
                downMs = now * 1000
                try InputDispatch.mouse(.leftMouseDown, p)
                try InputDispatch.release()
                lastClick = now
                cursor.press()
                clicked = true
                progress("点击目标")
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
                let age=frames.age(time)
                return [
                    "scope":captureScope,"pageRev":pageRev,"controlRev":presentation?.ownership?.revision ?? 1,
                    "observedMs":now*1000-age,
                    "frame": seq, "time": time * 1000, "age": age, "rgb": rgb.base64EncodedString(),
                    "clicked": clicked, "downMs": downMs,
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
