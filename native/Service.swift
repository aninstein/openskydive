import AppKit

struct Request: Decodable {
    let op: String
    let inkPlan: InkPlan?
    let permission: String?
    let voiceDraft: String?
    let voiceRun: Bool?
    let routine: String?
    let submitted: Bool?
    let step, limit, epoch, round: Int?
    let final: Bool?
    let panel: PanelPreferences?
    let options: [String]?
    let engine, note: String?
    let profile: ProfileInput?
    let remote: OnlineReference?
    let instructions, prompt, jpeg: String?
    let mode, goal, frame: String?
    let image, ocr, local, realtime, web, moreMarks, video: Bool?
    let expected: String?
    let commandID: String?
    let actions: [Action]?
    let motion: MotionSession.Message?
}

func reply(_ result: JSON) {
    var data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("{\"error\":\"invalid result\"}".utf8)
    data.append(10)
    FileHandle.standardOutput.write(data)
}

@MainActor
final class Service {
    private var bar: Controls?
    private var indicator: Controls?
    private var loading: TaskActivityLink?
    private var activityEntry:String { CommandLine.arguments.contains("--mcp") ? "mcp" : "cli" }
    private let originalApp = NSWorkspace.shared.frontmostApplication
    private let directTransport = CommandLine.arguments.contains("--immediate")
    // One desktop lease across the queue, the CLI and all DSH profiles.
    private var lease: Int32 = -1
    deinit { if lease >= 0 { close(lease) } }
    private var control = false
    private var images = false
    private var applications = [String:String]()
    private var planning = false
    private var online: OnlineProfile?
    private var frame: String?
    private var observedPID: pid_t?
    private var observedWindow: AXUIElement?
    private let display = Display(CGMainDisplayID())
    private var live: LiveScreen?
    private var feedStartup: Task<Void,Error>?
#if DESKTOP_HELPER
    private var conversation: LiveConversation?
    private var liveMotion: MotionSession?
    private var motionEpoch: Int?
#else
    private let conversation: Never? = nil
#endif
    private var lastObservation = -Double.infinity
    private var liveEnabled = false
    private var videoEnabled = false
    private var videoTask: Task<Void,Never>?
    private var videoScope: String?
    private var videoWindow: AXUIElement?
    private var videoPID: pid_t?
    private var observedRevision: UInt32?
    private var earliestFrame: Double = 0
    private var commands = SeenCommands()
    private var elements = [ObservedControl]()
    private var recognized = [JSON]()
    private var obsolete = false
    private var browserOrigin: String?
    private var webFrame = false
    private var accessibilityPID: pid_t?
    private var observedFocus: AXUIElement?
    private var frameGeneration = 0
    private var issued: TimeInterval = 0

    private var handlingRequest = false
    func receive() {
        DispatchQueue.global().async {
            guard let line = readLine() else {
                DispatchQueue.main.async { terminateHelper() }
                return
            }
            Task { @MainActor in
                do {
                    let req = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
                    if req.op=="panel" {
                        self.bar?.receive(req.mode ?? "",note:req.note)
                    } else if req.op=="liveText" {
#if DESKTOP_HELPER
                        self.conversation?.typed(req.goal ?? "")
#endif
                    } else {
                        guard !self.handlingRequest else { throw Failure("上一项操作尚未结束") }
                        self.handlingRequest = true
                        // Keep the private control channel responsive during permission and input waits.
                        self.receive()
                        defer { self.handlingRequest = false }
                        do { reply(try await self.handle(req)) }
                        catch { reply(["error":error.localizedDescription]) }
                        return
                    }
                } catch { reply(["error": error.localizedDescription]) }
                self.receive()
            }
        }
    }

    private func requireDesktop() throws {
        let session=CGSessionCopyCurrentDictionary() as? [String:Any]
        if session?["CGSSessionScreenIsLocked"] as? Bool == true ||
            NSWorkspace.shared.frontmostApplication?.bundleIdentifier=="com.apple.loginwindow" {
            throw Failure("屏幕已锁定，解锁后请重新提交")
        }
    }

    // A submitted local command is already a launch request. Transport flags only
    // affect presentation. Sharing a screen and editing an empty draft are separate flows.
    static func immediate(_ request:Request) -> Bool {
        guard request.remote == nil, request.image != true || request.local == true else { return false }
        switch request.op {
        case "start": return request.goal?.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty == false
        case "webStart", "routine": return true
        case "duplex", "chatAccess": return request.submitted == true
        default: return false
        }
    }

    private func begin(_ request: Request, shortcut: String? = nil) async throws {
        try requireDesktop()
        guard bar == nil, let goal = shortcut ?? request.goal, (!goal.isEmpty || request.local == true),
              let screen = NSScreen.screens.first else { throw Failure("无效的会话或没有主屏幕") }
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/dsh-openskydive")
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        lease = open(dir.appendingPathComponent("desktop.lock").path, O_CREAT | O_RDWR, 0o600)
        guard lease >= 0, flock(lease,LOCK_EX|LOCK_NB) == 0 else {
            if lease >= 0 { close(lease); lease = -1 }
            throw Failure("无法独占桌面，请先结束其他桌面任务")
        }
        control = shortcut != nil || request.mode == "control"
        images = request.image == true
        var destination: String?
        if let ref = request.remote {
            guard request.local != true, let profile = try OnlineProfile.read(ref.provider),
                  profile.reference == ref, images == ref.images, let host = try profile.endpoint().host
            else { throw Failure("在线配置已改变，请重新创建任务。") }
            online = profile
            destination = "\(ref.provider.rawValue) · \(ref.model)\n\(host) 将收到任务、屏幕文字、控件、操作记录" +
                (images ? "及整屏截图。" : "。不发送截图。")
        }
        let submitted = Self.immediate(request)
        let panel = Controls(goal: request.local == true || online != nil ? goal : String(goal.prefix(90)),
            control:control, image:images, local:request.local == true, screen:screen, visible:true,
            online:destination, shortcut:shortcut, submitted:submitted)
        panel.activityLink = submitted ? loading : nil
        loading = nil
        let shared = submitted && SpeechSource.cli && request.op != "duplex" &&
            panel.shareActivity(.analyze,entry:activityEntry,canPause:true)
        if shared, let prefs = request.panel {
            panel.speed.selectedSegment = min(2,max(0,prefs.speed))
        }
        if directTransport { panel.speed.selectedSegment = 2 }
        if submitted { panel.startRunning() }
        bar = panel
        if SpeechSource.cli {
            if !shared { panel.attachFeedback() }
            ScreenInk.shared.companion = panel
        }
        panel.onRate = { [weak self] hz in self?.live?.setRate(hz) }
        panel.pauseChanged = { paused in reply(["event":paused ? "panelPaused":"panelResumed"]) }
        if shared { panel.resize() }
        else if let prefs = request.panel {
            panel.connect(prefs,live:request.op == "duplex")
            if panel.hidden { panel.dismiss() } else { panel.display() }
        } else {
            panel.serveStandalone(showTask:submitted)
        }
        while !panel.approved { try await Task.sleep(for: .milliseconds(50)) }
        panel.startRunning()
        try await panel.waitUntilResumed()
        if shortcut != nil {return}
        planning = request.local == true || online != nil
        try requireDesktop()
        if planning && control && request.op != "duplex" { applications = requestedApplications(panel.feedback ?? goal) }
        if control {
            if submitted { try await panel.requireAccess(.accessibility) }
            else { await PrivacyAccess.accessibility.prompt() }
            if !AXIsProcessTrusted() { throw Failure("打开降落伞 → 权限检查，允许辅助功能后重试。") }
        }
        if submitted && (images || !AXIsProcessTrusted()) { try await panel.requireAccess(.screen) }
        else if images || request.ocr != false || !AXIsProcessTrusted() { await PrivacyAccess.screen.prompt() }
        try requireDesktop()
        if !AXIsProcessTrusted() && !CGPreflightScreenCaptureAccess() {
            throw Failure("请在隐私与安全性中授权屏幕录制或辅助功能，再重新开始")
        }
        if request.realtime == true && request.local == true && online == nil {
            liveEnabled = images && CGPreflightScreenCaptureAccess()
            if request.op == "duplex" { return }
            videoEnabled = liveEnabled && request.video == true && request.op == "start"
            panel.onPause = { [weak self] in
                self?.stopStream()
                reply(["event":"takeover"])
            }
        }
    }

    private func resetVideo() {
        videoTask?.cancel()
        videoTask = nil
        videoScope = nil
        videoWindow = nil
        videoPID = nil
    }

    // Only the local CLI/MCP consumer subscribes. One encoder at a time,
    // sampling the newest changed surface even while the model is busy.
    private func videoContext(pid: pid_t, window: AXUIElement?, panel: Controls) -> String? {
        guard videoEnabled, let live, let window, AXIsProcessTrusted() else {
            resetVideo()
            return nil
        }
        if let scope = videoScope, videoPID == pid, let old = videoWindow, CFEqual(old,window) {
            return scope
        }
        resetVideo()
        let scope = UUID().uuidString
        videoScope = scope
        videoWindow = window
        videoPID = pid
        let generation = panel.generation
        videoTask = Task { [weak self, weak live] in
            var revision: UInt32?
            defer { if self?.videoScope == scope { self?.resetVideo() } }
            while !Task.isCancelled {
                guard let self, let live, self.videoScope == scope else { return }
                @MainActor func valid() -> Bool {
                    guard !Task.isCancelled, self.videoScope == scope, !panel.paused,
                          generation == panel.generation, AXIsProcessTrusted(), CGPreflightScreenCaptureAccess(),
                          self.display.id == CGMainDisplayID(), self.display.bounds == CGDisplayBounds(self.display.id),
                          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                          (try? self.requireDesktop()) != nil, let active = focusedWindow(pid),
                          CFEqual(window,active), !secureInput(pid) else { return false }
                    return true
                }
                guard valid() else { return }
                if let sample = try? live.current(), sample.revision != revision,
                   live.now() - sample.captured < 0.4 {
                    let jpeg = await Task.detached(priority:.utility) {
                        sample.previewJPEG(maxEdge:512)
                    }.value
                    guard valid() else { return }
                    revision = sample.revision
                    if !jpeg.isEmpty {
                        reply(["event":"streamFrame","scope":scope,"sequence":Int(sample.sequence),
                               "revision":Int(sample.revision),"captured":sample.captured,"jpeg":jpeg])
                    }
                }
                try? await Task.sleep(for:.milliseconds(250))
            }
        }
        return scope
    }

    private func stopStream() {
        resetVideo()
        live?.stop()
        live = nil
        observedRevision = nil
        earliestFrame = 0
    }

    private func ensureFeed() async throws {
        if let startup = feedStartup {
            try await startup.value
            return
        }
        if live == nil {
            let feed = LiveScreen(display)
            feed.watch { [weak self, weak feed] seq in
                DispatchQueue.main.async {
                    guard let self, let feed, self.live === feed, self.frame != nil,
                          let base = self.observedRevision, seq > base, !self.obsolete else { return }
                    self.obsolete = true
#if DESKTOP_HELPER
                    self.conversation?.stopPlayback()
#endif
                    if self.bar?.teaching == nil { reply(["event":"sceneChanged"]) }
                }
            }
            live = feed
            let task = Task { try await feed.start(hz:bar?.recognitionHz ?? 8) }
            feedStartup = task
            defer { feedStartup = nil }
            try await task.value
        }
    }

#if DESKTOP_HELPER
    private func startConversation(_ request: Request) async throws -> JSON {
        guard request.submitted==true, request.mode=="control", request.local==true,
              request.remote==nil, request.realtime==true, request.image==true,
              Bundle.main.bundleIdentifier==desktopBundle else { throw Failure("请从本机对话启动实时协作") }
        guard PrivacyAccess.accessibility.state=="allowed", PrivacyAccess.screen.state=="allowed" else { return ["status":"need-access"] }
        try await begin(request)
        guard let panel=bar else { throw Failure("未启动实时协作") }
        let session=LiveConversation(panel)
        conversation=session
        session.allowed = { [weak self] in
            guard let self, self.display.id==CGMainDisplayID(), self.display.bounds==CGDisplayBounds(self.display.id),
                  AXIsProcessTrusted(), CGPreflightScreenCaptureAccess() else { throw Failure("权限或屏幕已变化") }
            try self.requireDesktop()
        }
        session.onSuspend = { [weak self] in
            self?.stopStream()
            if self?.conversation?.ended == false {reply(["event":"takeover"])}
        }
        session.preview = { [weak self] in
            guard let self else { return nil }
            try await self.ensureFeed()
            return try self.live?.current()
        }
        do {
            if let path = request.voiceDraft {
                guard #available(macOS 26, *) else { return ["status":"voice-unavailable"] }
                let draft = try await transcribeDraft(path)
                try session.start(muted: true)
                if request.voiceRun == true {
                    panel.display()
                    panel.title(draft)
                    panel.show("语音已识别 · 即将规划，可点击停止")
                    let epoch = session.epoch
                    try await Task.sleep(for:.seconds(2))
                    try session.check(epoch)
                    try session.allowed()
                    session.submitRecording(draft)
                } else { panel.showVoiceDraft(draft) }
            } else { try session.start() }
        }
        catch { return ["status":"voice-unavailable"] }
        return ["status":"listening"]
    }
#endif

    private func takeImage() async throws -> (CGImage, LiveScreen.Frame?) {
        if liveEnabled {
            do {
                try await ensureFeed()
                if let live {
                    let frame = try await live.next(after: earliestFrame)
                    return (frame.image, frame)
                }
            } catch {
                if conversation != nil || bar?.paused == true || bar?.feedback != nil { throw error }
                stopStream()
                liveEnabled = false
            }
        }
        return (try await display.capture(), nil)
    }

    private func reviewLabels(_ action:Action) -> [String] {
        if let x = action.x, let y = action.y {
            let names = elements.filter { $0.at == [x,y] }.map { $0.snapshot.name }
            // Check sensitive nearby text even on icon-only controls.
            let nearby = recognized.compactMap { item -> String? in
                guard let at = item["at"] as? [Int], at.count == 2,
                      hypot(Double(at[0]-x),Double(at[1]-y)) < 24,
                      let text = item["text"] as? String,
                      at == [x,y] || ActionReview.sensitiveLabel(text) else { return nil }
                return text
            }
            return names + nearby
        }
        guard let focus = observedFocus, ["key","type"].contains(action.kind) else { return [] }
        return elements.filter { CFEqual($0.node,focus) }.map { $0.snapshot.name }
    }

    private func staleTarget(_ action: Action) -> Bool {
        if obsolete || frameGeneration != bar?.generation { return true }
        if let revision = observedRevision, live?.changedScene(since:revision) == true { return true }
        guard let x = action.x, let y = action.y else { return false }
        if webFrame, let target = elements.first(where:{ $0.at == [x,y] && ["AXHeading","AXTextArea","AXTextField","AXLink"].contains($0.snapshot.role) }),
           !target.stillValid() { return true }
        if let target = elements.first(where:{ $0.at == [x,y] && $0.snapshot.role == "AXRadioButton" }),
           !target.stillValid() { return true }
        if let target = elements.first(where:{ $0.at == [x,y] && $0.snapshot.role == "AXButton" }) {
            // Hover appearance can change as the pointer moves. Prefer a fresh
            // AX hit test when the exact same button still occupies this point.
            guard target.stillValid() else { return true }
            if let point = try? display.global(x,y) {
                var hit: AXUIElement?
                if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
                   let hit {
                    return !CFEqual(hit,target.node) && !(axElement(hit,kAXParentAttribute).map { CFEqual($0,target.node) } ?? false)
                }
            }
        }
        guard let revision = observedRevision else { return false }
        guard let live, !live.stale(revision, x: x, y: y) else { return true }
        if let x = action.toX, let y = action.toY { return live.stale(revision, x: x, y: y) }
        return false
    }

    private func pressControl(_ action:Action) throws -> Bool {
        guard let x=action.x, let y=action.y else {return false}
        let matches=elements.filter { $0.at==[x,y] && $0.snapshot.role=="AXButton" }
        guard matches.count==1, let button=matches.first,button.stillValid() else {return false}
        var names:CFArray?
        guard AXUIElementCopyActionNames(button.node,&names) == .success,
              (names as? [String])?.contains(kAXPressAction)==true else {return false}
        try verify()
        guard !staleTarget(action) else {throw Failure("控件已变化")}
        // A timeout may mean the press happened. Never send a second click.
        guard AXUIElementPerformAction(button.node,kAXPressAction as CFString) == .success else {
            throw Failure("无法确认按钮是否已按下")
        }
        return true
    }

    private func verify() throws {
#if DESKTOP_HELPER
        try conversation?.check(bar?.commandEpoch)
#endif
        try requireDesktop()
        guard display.id == CGMainDisplayID(), display.bounds == CGDisplayBounds(display.id),
              let pid = observedPID, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              ProcessInfo.processInfo.systemUptime - issued < 90 else { throw Failure("画面已过期或前台应用已变，请重新观察") }
        if control {
            guard AXIsProcessTrusted(), !secureInput(pid) else { throw Failure("辅助功能不可用或当前是密码输入框，请手动处理") }
            if let old = observedWindow {
                guard let current = focusedWindow(pid), CFEqual(old, current) else { throw Failure("焦点窗口已变化，请重新观察") }
            }
        }
    }

    private func observe(_ request: Request, _ panel: Controls, retryLaunch: Bool = true) async throws -> JSON {
        frame = nil
        obsolete = false
        observedRevision = nil
        // AppKit may briefly foreground the new helper. Never take a frame
        // of our own panel while it yields focus back to the user's app.
        let launching = request.op == "start" && Self.immediate(request)
        if launching {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid() {
                if let app = originalApp, app.processIdentifier != getpid(), !app.isTerminated {
                    NSApp.yieldActivation(to:app)
                    _ = app.activate()
                } else {
                    NSApp.deactivate()
                }
            }
            for _ in 0..<30 {
                if let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier, pid != getpid() { break }
                try await Task.sleep(for:.milliseconds(10))
            }
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier != getpid() else {
                throw Failure("正在切换应用，请重新观察")
            }
        }
        // Limit new observations, never reuse the last action's screenshot.
        let delay = lastObservation + 1 / Double(panel.recognitionHz) - ProcessInfo.processInfo.systemUptime
        if delay > 0 { try await Task.sleep(for:.seconds(delay)) }
        try await panel.waitUntilResumed()
        lastObservation = ProcessInfo.processInfo.systemUptime
#if DESKTOP_HELPER
        try conversation?.check(request.epoch)
#endif
        try requireDesktop()
        guard let app = NSWorkspace.shared.frontmostApplication,
              display.id == CGMainDisplayID(), display.bounds == CGDisplayBounds(display.id)
        else { throw Failure("屏幕已变化，请结束并重新开始") }
        if panel.activityLink != nil { panel.reportPhase(.analyze) }
        panel.show("查看中 · \(app.localizedName ?? "")")
        let pid = app.processIdentifier
        let ax = AXIsProcessTrusted()
        if ax && secureInput(pid) { throw Failure("请手动完成密码输入，再重新观察") }
        let win = ax ? focusedWindow(pid) : nil
        var result: JSON = ["app": app.localizedName ?? "", "width": display.width, "height": display.height,
                            "mode": control ? "control" : "guide", "accessibility": ax,
                            "screenRecording": CGPreflightScreenCaptureAccess()]
        // Collect AX and pixels concurrently. Discard both on a pause, even
        // if it is resumed while Vision is still reading the previous frame.
        let generation = panel.generation
        let browser = (request.web == true || (request.local == true && request.op == "start" && request.routine == "webpage") || (webFrame && request.op != "liveGoal")) && online == nil && planning
        webFrame = browser
        let application = AXUIElementCreateApplication(pid)
        if browser, accessibilityPID != pid, ["com.google.Chrome","com.microsoft.edgemac","com.brave.Browser","company.thebrowser.Browser"].contains(app.bundleIdentifier ?? "") {
            AXUIElementSetAttributeValue(application,"AXManualAccessibility" as CFString,kCFBooleanTrue)
            accessibilityPID = pid
        }
        let focus = ax ? axElement(application,kAXFocusedUIElementAttribute) : nil
        observedFocus = focus
        let tree = Task.detached { [display] () -> ([ObservedControl],JSON?) in
            guard let win else { return ([],nil) }
            if browser, let web = webObservation(win,display,request.expected,focus) {
                return (web.controls,web.page)
            }
            return (observedControls(win,display),nil)
        }
        let wantImage = images && request.image == true
        if CGPreflightScreenCaptureAccess() && (request.ocr != false || wantImage) {
            do {
                let (image, fresh) = try await takeImage()
                if let fresh {
                    observedRevision = fresh.revision
                    result["live"] = true
                    if wantImage, let scope = videoContext(pid:pid,window:win,panel:panel) {
                        result["scope"] = scope
                        result["captured"] = fresh.captured
                    }
                    result["sequence"] = Int(fresh.sequence)
                    result["revision"] = Int(fresh.revision)
                }
                let recognition = Task.detached { [display] in
                    request.ocr != false ? try? display.recognize(image) : nil
                }
                if wantImage {
                    let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.78])
                    result["jpeg"] = jpeg?.base64EncodedString()
                }
                result["ocr"] = await recognition.value
            } catch {
                if generation != panel.generation {return try await observe(request,panel)}
                if conversation != nil { throw error }
                result["captureError"] = error.localizedDescription
            }
        }
        let (nodes, page) = await tree.value
        elements = nodes
        recognized = result["ocr"] as? [JSON] ?? []
        result["sensitiveReview"] = false
        panel.visibleControls=nodes.compactMap { item in
            let r=item.snapshot.frame
            guard r[2]<display.bounds.width*0.8, r[3]<display.bounds.height*0.45 else {return nil}
            return CGRect(x:r[0],y:display.bounds.height-r[1]-r[3],width:r[2],height:r[3])
        }
        if ax && online == nil && conversation == nil && !webFrame {
            result["desktop"]=desktopMap(display,goal:panel.feedback ?? panel.originalGoal,pid:pid)
        }
        result["page"] = page
        if win != nil { result["controls"] = elements.map(\.json) }
        if panel.paused || generation != panel.generation {
            return try await observe(request, panel)
        }
#if DESKTOP_HELPER
        try conversation?.check(request.epoch)
#endif
        try requireDesktop()
        if ax && secureInput(pid) { throw Failure("请手动完成密码输入，再重新观察") }
        let appChanged = NSWorkspace.shared.frontmostApplication?.processIdentifier != pid
        let windowChanged = win.map { previous in
            guard let current = focusedWindow(pid) else { return true }
            return !CFEqual(previous,current)
        } ?? false
        if launching && retryLaunch && (appChanged || windowChanged) {
            // Retry only the initial read. Never replay an input event.
            return try await observe(request,panel,retryLaunch:false)
        }
        if windowChanged { throw Failure("焦点窗口已变化，请重新观察") }
        if appChanged { throw Failure("正在切换应用，请重新观察") }
        if let scope = result["scope"] as? String, scope != videoScope || panel.feedback != nil {
            result.removeValue(forKey:"scope")
            resetVideo()
        }
        if let note = panel.feedback {
            if !note.isEmpty && planning && control {applications = requestedApplications(note)}
            result["userCorrection"] = note
            panel.feedback = nil
        }
        if !applications.isEmpty { result["applications"] = applications }
        result["bundle"] = app.bundleIdentifier
        let token = UUID().uuidString
        if let revision = observedRevision, live?.changedScene(since: revision) == true {
            obsolete = true
            result["obsolete"] = true
        }
        frame = token
        frameGeneration = generation
        issued = ProcessInfo.processInfo.systemUptime
        observedPID = pid
        observedWindow = win
        if conversation == nil, planning, online == nil, control, !panel.hidden, !panel.ball {
            result["learnable"] = true
        }
        result["frame"] = token
        if panel.activityLink != nil { panel.reportPhase(.plan) }
        panel.show("\(app.localizedName ?? "") · 正在规划下一步")
        return result
    }

    func handle(_ request: Request) async throws -> JSON {
#if DESKTOP_HELPER
        if request.op == "gamePage", request.submitted == true, Bundle.main.bundleIdentifier == desktopBundle {
            try requireDesktop()
            return ["url": try currentPublicPage()]
        }
#endif
        if request.op == "phase", let phase = TaskPhase(rawValue:request.mode ?? ""),
           let display = indicator ?? bar {
            display.reportPhase(phase)
            return [:]
        }
        guard indicator == nil else { throw Failure("Display only") }
        if request.op == "preload", directTransport || CommandLine.arguments.contains("--shared-ui"),
           bar == nil, loading == nil {
            loading = TaskActivityLink(.model,entry:activityEntry)
            return [:]
        }
        if request.op == "indicator" {
            // Presentation only. A read-only task never enters begin(), obtains
            // control permissions, or supplies arbitrary display content.
            guard bar == nil, let screen = NSScreen.screens.first, let mode = request.mode,
                  let phase = TaskPhase(rawValue:mode), [.listen,.read,.plan,.process,.model,.prepare].contains(phase)
            else {throw Failure("Invalid task indicator")}
            let feedback = Controls(goal:"",control:false,image:false,local:true,screen:screen,submitted:true)
            indicator = feedback
            if feedback.shareActivity(phase,entry:activityEntry,passive:phase == .process) {
                return ["status":"visible"]
            }
            feedback.attachFeedback()
            feedback.onPause = { terminateHelper() }
            feedback.beginStrip("OpenSkydive",note:phase.label,passive:mode == "process")
            feedback.serveStandalone(showTask:true)
            return ["status":"visible"]
        }
        if request.op == "webStart" {
            guard let origin=request.goal, let url=URL(string:origin), let scheme=url.scheme,
                  ["https","http"].contains(scheme), url.host != nil, url.user == nil,
                  url.password == nil, request.mode == "control" else { throw Failure("无效的浏览器会话") }
            let notice = ProcessInfo.processInfo.environment["OPENSKYDIVE_NO_LOG"] == "1" ? "" : "本机保存文字摘要日志。"
            try await begin(request,shortcut:"将在独立 Chrome 窗口打开 "+origin+"。页面文字会返回调用方。"+notice+"仅填写非敏感信息。")
            browserOrigin = origin
            bar?.activityLink?.update(.browser)
            bar?.show("正在打开网页")
            return ["status":"ready"]
        }
        if request.op == "webCheck" {
            guard let origin=browserOrigin, let panel=bar, request.goal==origin else {throw Failure("网页任务已结束")}
            try await panel.check()
            try requireDesktop()
            return ["status":"ready"]
        }
        if request.op == "webPermit" {
            guard let origin=browserOrigin, let panel=bar, request.goal==origin,
                  let note=request.note, note.count <= 180 else {throw Failure("请重新打开浏览器任务")}
            try await panel.check()
            try requireDesktop()
            panel.activityLink?.update(.execute)
            panel.show(note)
            return ["status":"ready","speed":panel.delay<60 ? 0.5 : panel.delay>160 ? 1.35 : 1.0]
        }
#if DESKTOP_HELPER
        if request.op=="duplex" { return try await startConversation(request) }
        if let session=conversation, let panel=bar {
            if request.op == "liveMotionEnd", request.epoch == motionEpoch {
                await liveMotion?.stop()
                liveMotion = nil
                motionEpoch = nil
                return [:]
            }
            if request.op=="visionStatus" {
                if !panel.paused && panel.commandEpoch==nil && !session.ended && request.note != "ok" {
                    panel.show("后台识别失败 · 逐步看屏")
                }
                return [:]
            }
            if request.op == "liveMotion", panel.paused { throw Failure("实时操作已暂停") }
            try await panel.waitUntilResumed()
            try session.check(request.epoch)
            try session.allowed()
            panel.commandEpoch = request.epoch
            switch request.op {
            case "liveInk":
                guard let plan=request.inkPlan else {throw Failure("缺少画板内容")}
                try ScreenInk.shared.show(plan)
                panel.commandEpoch=nil
                panel.show(plan.kind=="save" ? "已请求保存截图" : plan.kind=="close" ? "已关闭画板" : "屏幕画板 · 拖动图形，双击改字")
                return [:]
            case "liveLearn":
                if let topic = request.note { panel.startLearning(topic,allowed:session.allowed) }
                return panel.lessonResult(request.step)
            case "livePage":
                return ["url": try currentPublicPage()]
            case "liveMotion":
                guard let message = request.motion, lease >= 0, control else { throw Failure("无效的运动任务") }
                if message.op == "init" {
                    guard liveMotion == nil else { throw Failure("运动任务正在运行") }
                    try session.check(request.epoch)
                    frame = nil
                    liveMotion = MotionSession(sharedLease: true)
                    liveMotion?.sharedPanel = panel
                    motionEpoch = request.epoch
                }
                guard let motion = liveMotion, motionEpoch == request.epoch else { throw Failure("运动任务已结束") }
                panel.lastActivity = ProcessInfo.processInfo.systemUptime
                return try await motion.handle(message)
            case "liveGoal":
                guard let text=request.goal, !text.isEmpty, text.count<=1500 else { throw Failure("缺少语音任务") }
                applications = requestedApplications(text)
                return try await observe(request,panel)
            case "liveOpen":
                guard let action=Routine(rawValue:request.routine ?? ""), [Routine.application,.wechat,.webpage,.calculator].contains(action) else { throw Failure("非启动指令") }
                frame=nil
                return try await action.run(panel,name:request.goal ?? "",browser:request.engine ?? "default")
            case "liveAnswer":
                guard !obsolete, let text=request.note, let chunk=request.goal,
                      text.hasSuffix(chunk), !chunk.isEmpty, text.count<=160 else { return [:] }
                session.read(text,chunk:chunk)
                return [:]
            case "liveResult":
                panel.finishLesson()
                panel.commandEpoch=nil
                frame=nil
                session.receipt(request.note ?? "",status:request.goal ?? "")
                return [:]
            case "observe","act","activity","coach": break
            default: throw Failure("无效的实时请求")
            }
        }
#endif
        if ["accessStatus","accessPrompt","accessSettings"].contains(request.op) {
            return try await PrivacyAccess.handle(request)
        }
        if request.op == "chatAccess" {
            guard request.submitted == true, let access=ChatAccess(rawValue:request.permission ?? ""),
                  request.remote==nil,request.actions==nil else {throw Failure("无效的微信权限")}
            try await begin(request,shortcut:access.title)
            return try await access.perform(bar!,text:request.goal ?? "",verify:requireDesktop)
        }
        if request.op == "routine" {
            guard let routine=Routine(rawValue:request.routine ?? ""), request.remote==nil,request.local==nil else{throw Failure("未知快捷任务")}
            let name = request.goal ?? ""
            try await begin(request,shortcut:routine.summary(name))
            return try await routine.run(bar!, name:name, browser:request.engine ?? "default")
        }
        if request.op == "listen" { return await listenOnce() }
        if request.op == "chat" {
            guard let ref = request.remote, let profile = try OnlineProfile.read(ref.provider),
                  profile.reference == ref, let system = request.instructions, let prompt = request.prompt,
                  prompt.utf8.count <= 65536 else { throw Failure("请重新选择在线配置") }
            return ["content":try await profile.complete(system:system,prompt:prompt)]
        }
        if let profile = request.profile { return try await profile.handle(request.op) }
        if request.op == "start" {
            try await begin(request)
            if request.routine=="webpage",request.local==true, request.submitted==true,let url=request.instructions, let bar {
                guard Bundle.main.bundleIdentifier==desktopBundle else {throw Failure("请从 Desktop 启动")}
                let navigation=try await openWebPage(url,browser:request.engine ?? "default",panel:bar)
                guard let status=navigation["status"] as? String, ["web-submitted","navigated"].contains(status) else {return navigation}
                try await Task.sleep(for:.milliseconds(700))
            }
        }
        guard let panel = bar, panel.approved else { throw Failure("请先开始会话") }
        try await panel.waitUntilResumed()
        panel.lastActivity = ProcessInfo.processInfo.systemUptime
        if request.op=="learn" {
            guard conversation == nil, planning, online == nil, control else { throw Failure("仅支持本地教学") }
            try verify()
            if let topic = request.note {
                panel.startLearning(topic) { [weak self] in try self?.verify() }
            }
            return panel.lessonResult(request.step)
        }
        if request.op=="coach" {
            guard let frame, request.frame==frame, let pid=observedPID, let hint=request.actions?.first,
                  hint.kind=="mark", let label=request.note else { throw Failure("教学目标已过期") }
            if frameGeneration != panel.generation {return ["status":"changed"]}
            try await panel.check()
            try verify()
            guard !staleTarget(hint) else {return ["status":"changed"]}
            let p=try hint.position(display)
            let rect=elements.first(where:{$0.at == [hint.x ?? -1,hint.y ?? -1]})?.snapshot.frame
            let size=rect.map {CGSize(width:$0[2],height:$0[3])} ?? CGSize(width:72,height:36)
            if let step = request.step { panel.activity(label,completed:step,round:nil,final:false) }
            let result=try await panel.coach(p,input:["input","demoInput"].contains(request.mode ?? ""),size:size,label:label,
                                             demo:control && ["demo","demoInput"].contains(request.mode ?? ""),owner:pid, valid:{ !self.staleTarget(hint) })
            return ["status":result]
        }
        if request.op == "activity" {
            guard let step=request.step,let limit=request.limit,(1...96).contains(limit),(0...limit).contains(step),
                  let note=request.note,request.engine != nil else {throw Failure("无效的任务进度")}
            try requireDesktop()
            if panel.activityLink != nil {
                let phase = TaskPhase(rawValue:request.mode ?? "") ?? .execute
                panel.reportPhase(request.final == true ? .review : phase,count:step)
            }
            panel.activity(String(note.prefix(160)),completed:step,round:request.round,final:request.final == true)
            return [:]
        }
        if request.op == "hostQuestion" {
            guard !planning, conversation == nil, let prompt=request.prompt else { throw Failure("请使用主 Agent 协作模式") }
            frame = nil
            let answer=try await panel.ask(prompt,options:request.options ?? [])
            return ["answer":answer]
        }
        if request.op == "clarify" {
            guard planning, online == nil, conversation == nil, control, let prompt=request.prompt else {
                throw Failure("当前任务不支持补充输入")
            }
            frame = nil
            stopStream()
            let answer = try await panel.ask(prompt,options:request.options ?? [])
            return ["answer":answer]
        }
        if request.op == "plan" {
            guard let online, let system = request.instructions, let prompt = request.prompt,
                  frame != nil, !panel.paused else { throw Failure("在线任务未就绪") }
            panel.show("在线规划 · " + online.provider.rawValue)
            let content = try await online.complete(system:system,prompt:prompt,jpeg:images ? request.jpeg : nil)
            return ["content":content]
        }
        var completed = 0
        var interruption: String?
        var stale = false
        var partial = false
        if request.op == "act" {
            guard let frame, request.frame == frame, let list = request.actions, (1...8).contains(list.count)
            else { throw Failure("请使用最新的 frame 及 1–8 个动作") }
            if let id = request.commandID {
                guard UUID(uuidString:id) != nil, commands.take(id) else { throw Failure("动作已过期或重复") }
            }
            self.frame = nil
            for action in list { try action.validate(display, control: control) }
            do {
                try await panel.check()
                if frameGeneration != panel.generation {
                    stale=true
                    throw Failure("已继续，重新定位")
                }
                try verify()
                for action in list {
                    try verify()
                    if online != nil && !["mark","wait"].contains(action.kind) {
                        let labels = reviewLabels(action)
                        let app = NSWorkspace.shared.frontmostApplication
                        if ActionReview.requiresTakeover(action,labels:labels,bundle:app?.bundleIdentifier) {
                            throw Failure("在线模型无法执行此敏感操作，请手动接管")
                        }
                    }
                    if request.web == true && ["type","key"].contains(action.kind) {
                        guard let focus = observedFocus, let pid = observedPID,
                              let now = axElement(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute),
                              CFEqual(focus,now), elements.contains(where:{ CFEqual($0.node,now) && $0.stillValid() }),
                              let value = attribute(now,kAXValueAttribute) as? String,
                              value == (action.kind=="type" ? "" : request.expected) else {
                            stale = true
                            throw Failure("网页输入目标已变化")
                        }
                    }
                    if ["type","key"].contains(action.kind), let focus = observedFocus, let pid = observedPID {
                        guard let now = axElement(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute),
                              CFEqual(focus, now) else { throw Failure("输入焦点已变化，请重新观察") }
                    }
                    if staleTarget(action) {
                        stale = true
                        throw Failure("目标区域已变化，重新定位")
                    }
                    partial = ["type","drag"].contains(action.kind)
                    let target: ObservedControl?
                    if let x=action.x, let y=action.y {
                        target=elements.first { $0.at == [x,y] }
                    } else if ["type","key"].contains(action.kind), let focus=observedFocus {
                        target=elements.first { CFEqual($0.node,focus) }
                    } else { target=nil }
                    try await perform(action, display, panel, target:target, verify: {
                        try self.verify()
                        if action.kind == "type", let focus=self.observedFocus, let pid=self.observedPID {
                            guard let now=axElement(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute),
                                  CFEqual(focus,now) else {throw Failure("输入过程焦点已变化")}
                        }
                    }, pressControl:{
                        // AXPress may acknowledge a web button without dispatching a DOM click.
                        // Choose the pointer path up front. Never try both.
                        if self.webFrame { return false }
                        return try self.pressControl(action)
                    }) {
                        if self.staleTarget(action) {
                            stale = true
                            throw Failure("点击前目标已变化，重新定位")
                        }
                    }
                    partial = false
                    completed += 1
                }
                if let live {
                    earliestFrame = live.now()
                } else {
                    try await Task.sleep(for: .milliseconds(160))
                }
            } catch {
                panel.clearAnnotation()
                panel.pointer.hide()
                interruption = error.localizedDescription
            }
            if list.last?.kind == "mark" && interruption == nil {
                if request.moreMarks == true {
                    // Keep the cue legible, but allow speech to cancel it immediately.
                    for _ in 0..<24 {
                        try await Task.sleep(for:.milliseconds(100))
                        if panel.paused || panel.feedback != nil {break}
#if DESKTOP_HELPER
                        try conversation?.check(request.epoch)
#endif
                    }
                } else if conversation == nil { try await Task.sleep(for: .milliseconds(3200)) }
            }
        } else if !["start","observe"].contains(request.op) { throw Failure("未知请求") }
        do {
            var result = try await observe(request, panel)
            if request.op == "act" { result["completed"] = completed }
            if stale && completed == 0 { result["stale"] = true }
            else if partial { result["partialInput"] = true }
            result["interrupted"] = interruption
            return result
        } catch {
            if request.op != "act" || error.localizedDescription.contains("屏幕已锁定") { throw error }
            return ["completed": completed, "interrupted": interruption ?? error.localizedDescription,
                    "observeError": error.localizedDescription]
        }
    }
}

@main
struct OpenSkydive {
    @MainActor static func main() {
        UserDefaults.standard.register(defaults:[EdgeGlow.preference:true])
        if CommandLine.arguments.dropFirst().first == "--board-source" {
            reply(focusedBoardSource())
            return
        }
        if CommandLine.arguments.contains("--doctor") {
            reply(["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess(),
                   "microphone": PrivacyAccess.microphone.state, "speech": PrivacyAccess.speech.state,
                   "macOS": ProcessInfo.processInfo.operatingSystemVersionString])
            return
        }
        if CommandLine.arguments.contains("--self-test") {
            do { try selfTest(); if !CommandLine.arguments.contains("--fixture") { reply(["ok":true]) } }
            catch { reply(["error":error.localizedDescription]); exit(1) }
            return
        }
        let app = NSApplication.shared
        if CommandLine.arguments.dropFirst().first == "--screen-ink" {
            app.setActivationPolicy(.accessory)
            let renderer=InkRenderer()
            renderer.start()
            withExtendedLifetime(renderer) { app.run() }
            return
        }
        app.setActivationPolicy(.accessory)
#if DESKTOP_HELPER
        if Bundle.main.bundleIdentifier == desktopBundle && !CommandLine.arguments.contains("--service") && !CommandLine.arguments.contains("--motion") {
            do { try launchDesktop() } catch { NSAlert(error:error).runModal(); exit(1) }
            return
        }
#endif
        if CommandLine.arguments.contains("--assistant") {
            importPreferences()
            let assistant = AssistantHost()
            do { try assistant.start() } catch { exit(1) }
            withExtendedLifetime(assistant) { app.run() }
            return
        }
        signal(SIGTERM, SIG_IGN)
        let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        termination.setEventHandler { terminateHelper() }
        termination.resume()
        if CommandLine.arguments.contains("--motion") {
            let motion = MotionSession()
            motion.receive()
            withExtendedLifetime(termination) { app.run() }
            return
        }
        let service = Service()
        service.receive()
        withExtendedLifetime(termination) { app.run() }
    }
}
