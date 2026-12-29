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
    let liveInput: RealtimeInput?
    let liveConfig: RealtimeConfig?
    let instructions, prompt, jpeg: String?
    let think: Bool?
    let mode, goal, frame: String?
    let transfer:DisplayTransfer?
    let display:String?
    let lockDisplay,dockOnly,highResolution:Bool?
    let region:[Int]?
    let image, ocr, local, realtime, web, moreMarks, video: Bool?
    let detailed: Bool?
    let expected: String?
    // Local message revisions may replace only their own selected search query.
    let priorQuery: String?
    let submitDraft: String?
    let iconRegion: Bool?
    let commandID, instanceID: String?
    let controlRev: Int?
    let pointerOnly: Bool?
    let motorOrigin: [Int]?
    let nativeMotor: Bool?
    let motorChunk: ChunkPlan?
    let motorPath: [[Int]]?
    let manualLesson, guidedLesson, navigationKeys: Bool?
    let method:String?
    let actions: [Action]?
    let motion: MotionSession.Message?
    var waitsForInput:Bool {initialObservation || (op=="routine" && routine=="application")}
    var initialObservation:Bool {op=="start" && transfer==nil && routine==nil}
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
    private let directTransport = CommandLine.arguments.contains("--immediate") || CommandLine.arguments.contains("--shared-ui")
    // One desktop lease across the queue, the CLI and all DSH profiles.
    private var lease: Int32 = -1
    deinit { if lease >= 0 { close(lease) } }
    private var control = false
    private var images = false
    private var applications = [String:String]()
    private var planning = false
    private var motorSession=false
    private var motorPlayer:ChunkExecutor?
    private var releaseTimer: Task<Void,Never>?

    private func endMotor(keepSession:Bool=false) {
        releaseTimer?.cancel()
        releaseTimer=nil
        if let player=motorPlayer {
            player.abort()
            InputDispatch.cleanup()
            bar?.pointer.endDrag()
            bar?.keyFeedback.clear()
        }
        motorPlayer=nil
        if !keepSession {motorSession=false}
    }

    private func playMotor(_ chunk:ChunkPlan, _ request:Request, _ panel:Controls) async throws {
        guard motorSession, control, online==nil, planning, request.commandID != nil,
              request.actions?.count==1, let at=request.motorOrigin,at.count==2,
              let p=CGEvent(source:nil)?.location,display.pixel(p)==at,
              (0..<display.width).contains(at[0]),(0..<display.height).contains(at[1])
        else {throw Failure("动作模型已失去当前画面或指针")}
        try MotorDevice.validatePlan(chunk)
        let player:ChunkExecutor
        let device:MotorDevice
        if let current=motorPlayer,let held=current.device as? MotorDevice {
            guard held.display.id==display.id,held.display.width==display.width,held.display.height==display.height,
                  current.heldKeys.count==InputDispatch.count else {throw Failure("输入状态变化")}
            device=held;player=current
        } else {
            guard InputDispatch.count==0 else {throw Failure("已有输入进行中")}
            device=MotorDevice(display,panel:panel,origin:at)
            player=ChunkExecutor(device:device)
            motorPlayer=player
        }
        device.position=(at[0],at[1])
        releaseTimer?.cancel()
        let generation=panel.generation
        let pid=observedPID
        device.validate={ [weak self,weak panel] in
            guard let self,let panel,self.motorSession,!panel.paused,panel.feedback==nil,
                  generation==panel.generation, self.displayValid
            else {throw Failure("本次鼠键输入已中断")}
        }
        // A click or shortcut can itself switch applications. Always allow
        // the matching up, but never post a new down into the new app.
        device.targetPID=pid
        defer {device.validate=nil; device.targetPID=nil}
        if chunk.keys.contains(where:{!$0.subtracting(mouseButtons).isEmpty}) {
            guard let focus=observedFocus,let pid,
                  let current=axElement(AXUIElementCreateApplication(pid),kAXFocusedUIElementAttribute),
                  CFEqual(focus,current) else {throw Failure("输入焦点已变化")}
        }
        guard try await player.execute(chunk) else {throw Failure("输入已中断")}
        if !player.heldKeys.isEmpty {
            // A failed model process must never leave an input held indefinitely.
            releaseTimer=Task { @MainActor [weak self] in
                do {try await Task.sleep(for:.seconds(12))} catch {return}
                self?.endMotor()
            }
        }
    }

    private var pointerOnly = false
    private var manualLesson = false
    private var guidedLesson = false
    private var methodSignature:String?
    private var methodAnchor:MethodLesson?
    private var online: OnlineProfile?
    private let realtimeConnection = RealtimeConnection()
    private var liveConfig: RealtimeConfig?
    private var frame: String?
    private var observedKeys=[NavigationKey]()
    private var observedLayout=""
    private var observedPID: pid_t?
    private var observedWindow: AXUIElement?
    private var display = Display(CGMainDisplayID())
    private var route:DisplayRoute?
    private var boundWindow:DesktopWindow?
    private var hasObserved=false
    private var observedArea:CGRect?
    private var observedHD=false
    private var windowScope:CGDirectDisplayID?
    private var activeInputDisplay:UInt32?
    private var displayValid:Bool { route?.current() == true && route?.id == display.id }
    private var live: LiveScreen?
    private var feedStartup: Task<Void,Error>?
    private let conversation: Never? = nil
    private var lastObservation = -Double.infinity
    private var liveEnabled = false
    private var videoEnabled = false
    private var videoTask: Task<Void,Never>?
    private var cache=ObservationCache()
    private var lastScene:UInt32?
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
    private var frameControlRev: Int?
    // A picker may expose its search as a plain text field. Only the
    // literal this service just entered in that same field may be replaced.
    private var typedField: (focus: AXUIElement, window: AXUIElement, rev: Int, text: String)?
    private func ownsQuery(_ focus:AXUIElement, _ text:String) -> Bool {
        guard let own=typedField, own.text==text, frameControlRev==own.rev,
              let window=observedWindow, CFEqual(window,own.window),
              attribute(focus,kAXRoleAttribute) as? String=="AXTextField",
              attribute(focus,kAXSubroleAttribute) as? String != "AXSecureTextField" else {return false}
        return CFEqual(focus,own.focus)
    }
    private var issued: TimeInterval = 0

    private let instanceID = UUID().uuidString
    private var hostEpoch = 0
    private var hostPaused = false

    // Control packets never consume or complete an ordinary RPC. Acknowledge
    // after cleanup. Physical input defers handback until idle.
    private func hostControl(_ req:Request) {
        guard let id=req.commandID, UUID(uuidString:id) != nil else {return}
        var result:JSON = ["event":"controlAck","commandID":id,"instanceID":instanceID,
                           "epoch":req.epoch ?? -1,"accepted":false]
        defer { reply(result) }
        guard directTransport, online == nil, req.instanceID==instanceID,
              let panel=bar, let owner=panel.ownership, let epoch=req.epoch else {return}
        if req.op=="interrupt" {
            guard epoch>hostEpoch else {return}
            hostEpoch=epoch
            hostPaused=true
            panel.pauseGuided()
            owner.pauseForHost(physical:panel.physicalYield)
            InputDispatch.cleanup()
            stopStream()
            panel.yieldToUser()
            result["accepted"]=owner.surrendered && InputDispatch.count==0
        } else {
            guard epoch==hostEpoch, hostPaused, !handlingRequest else {return}
            guard (CGSessionCopyCurrentDictionary() as? JSON)?["CGSSessionScreenIsLocked"] as? Bool != true else {return}
            if panel.paused {
                // Keep the busy receipt even if the idle threshold is crossed
                // between checks. submitCorrection rechecks under the tap lock.
                if owner.waitingForInput {result["waitingForInput"]=true}
                else {
                    panel.submitCorrection(fromHost:true)
                    if panel.paused && owner.waitingForInput {result["waitingForInput"]=true}
                }
            }
            result["accepted"] = !owner.surrendered && !panel.paused
        }
        result["controlRev"]=owner.revision
    }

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
                    if req.op=="interrupt" || req.op=="handback" {
                        self.hostControl(req)
                    } else if req.op=="panel" {
                        self.bar?.receive(req.mode ?? "",note:req.note)
                    } else if req.op=="liveText" {
                    } else {
                        guard !self.handlingRequest else { throw Failure("上一项操作尚未结束") }
                        self.handlingRequest = true
                        // Keep the private control channel responsive during permission and input waits.
                        self.receive()
                        defer { self.handlingRequest = false }
                        do { reply(try await self.handle(req)) }
                        catch {
                            var failure: JSON = ["error":error.localizedDescription]
                            if self.directTransport, req.op == "act", let id = req.commandID, UUID(uuidString:id) != nil {
                                failure["commandID"] = id
                            }
                            reply(failure)
                        }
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
        guard request.remote == nil, request.liveConfig == nil || request.submitted == true, request.image != true || request.local == true else { return false }
        switch request.op {
        case "start": return request.goal?.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty == false
        case "webStart", "routine": return true
        case "duplex", "chatAccess": return request.submitted == true
        default: return false
        }
    }

    private func watchInput(_ panel: Controls, waitForIdle:Bool = false) throws {
        guard directTransport || motorSession, control, AXIsProcessTrusted() else {return}
        let owner = InputOwnership { [weak panel] kill in
            if kill { terminateHelper() }
            guard panel?.ownership?.surrendered == true else { return }
            InputDispatch.cleanup()
            panel?.yieldToUser(physical:true)
        }
        try owner.start(waitForIdle:waitForIdle)
        InputDispatch.owner = owner
        panel.ownership = owner
        panel.onPause = { [weak self, weak owner, weak panel] in
            owner?.revoke()
            InputDispatch.cleanup()
            self?.stopStream()
            reply(["event":"takeover","controlRev":owner?.revision ?? 0,"physical":panel?.physicalYield==true])
        }
    }

    private func begin(_ request: Request, shortcut: String? = nil) async throws {
        try requireDesktop()
        guard bar == nil, let goal = shortcut ?? request.goal, (!goal.isEmpty || request.local == true) else {throw Failure("无效会话")}
        let selection=try DisplayRoute(request,follow:true)
        guard let screen=NSScreen.screens.first(where:{ ($0.deviceDescription[.init("NSScreenNumber")] as? NSNumber)?.uint32Value==selection.id })
        else { throw Failure("目标屏不可用") }
        route=selection
        display=Display(selection.id)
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
        if let config = request.liveConfig {
            let saved=RealtimeConfig.load()
            guard config.matches(saved), let model = config.model, request.remote == nil else {
                throw Failure("Live 配置已改变，请重新提交任务。")
            }
            liveConfig = config
            let provider = try saved.address()
            destination = provider+" · "+model.title+(saved.kind == .sash ? " 将接收任务和带指针的屏幕截图。" : " 将接收任务、相关记忆、控件和任务涉及的屏幕截图。")
        }
        if let ref = request.remote {
            guard request.local != true, let profile = try OnlineProfile.read(ref.provider,vision:ref.vision == true,matching:ref),
                  profile.reference == ref, images == ref.images, let host = try profile.endpoint().host
            else { throw Failure("在线配置已改变，请重新创建任务。") }
            online = profile
            destination = "\(selection.label) · \(ref.provider.rawValue) · \(ref.model)\n\(host) 将收到任务、屏幕文字、控件、操作记录" +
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
        panel.route=selection
        panel.activityLink?.screen=selection.label
        panel.onRate = { [weak self] hz in self?.live?.setRate(hz) }
        panel.pauseChanged = { [weak self, weak panel] paused in
            if !paused { self?.hostPaused=false }
            reply(["event":paused ? "panelPaused":"panelResumed","physical":panel?.physicalYield==true])
        }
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
        if shortcut != nil {try watchInput(panel); return}
        manualLesson = directTransport && request.manualLesson == true && request.op == "start"
        guidedLesson = directTransport && request.guidedLesson == true && request.op=="start" && control && online==nil && request.local != true
        if guidedLesson {methodSignature=request.method}
        motorSession=request.nativeMotor==true && request.op=="start" && request.local==true &&
            control && online==nil && !guidedLesson && !manualLesson && request.image==true
        typedField=nil
        pointerOnly = request.pointerOnly == true
        planning = request.local == true || online != nil
        try requireDesktop()
        if !motorSession && planning && control && request.op != "duplex" { applications = requestedApplications(panel.feedback ?? goal) }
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
            videoEnabled = !motorSession && liveEnabled && request.video == true && request.op == "start"
            panel.onPause = { [weak self] in
                self?.stopStream()
                reply(["event":"takeover"])
            }
        }
        try watchInput(panel,waitForIdle:request.waitsForInput)
        if request.waitsForInput, panel.ownership?.surrendered == true {
            panel.yieldToUser(physical:true)
            try await panel.waitUntilResumed()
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
        let scope = directTransport ? cache.token : UUID().uuidString
        let pageRev=cache.pageRev, viewRev=cache.viewRev, anchor=cache.anchor
        let base=observedRevision
        videoScope = scope
        videoWindow = window
        videoPID = pid
        let generation = panel.generation
        videoTask = Task { [weak self, weak live] in
            var revision: UInt32?
            defer { if !Task.isCancelled, self?.videoScope == scope { self?.resetVideo() } }
            while !Task.isCancelled {
                guard let self, let live, self.videoScope == scope else { return }
                @MainActor func valid() -> Bool {
                    guard !Task.isCancelled, self.videoScope == scope, !panel.paused,
                          generation == panel.generation, AXIsProcessTrusted(), CGPreflightScreenCaptureAccess(),
                          self.displayValid,
                          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                          (try? self.requireDesktop()) != nil, let active = focusedWindow(pid),
                          CFEqual(window,active), !secureInput(pid),
                          anchor?.current() != false,
                          !self.directTransport || (self.cache.pageRev==pageRev && self.cache.viewRev==viewRev &&
                            !(base.map {live.changedScene(since:$0)} ?? false)) else { return false }
                    return true
                }
                guard valid() else { return }
                if let sample = try? live.current(since:revision), sample.revision != revision,
                   live.now() - sample.captured < 0.4 {
                    let preview = await Task.detached(priority:.utility) {
                        sample.preview(maxEdge:512)
                    }.value
                    guard valid() else { return }
                    revision = sample.revision
                    if !preview.jpeg.isEmpty {
                        var event:JSON=["event":"streamFrame","scope":scope,"sequence":Int(sample.sequence),
                               "revision":Int(sample.revision),"captured":sample.captured,"jpeg":preview.jpeg,"words":preview.words]
                        if self.directTransport {
                            event["pageRev"]=pageRev; event["viewRev"]=viewRev
                            event["pageKnown"]=anchor != nil
                            let age=max(0,live.now()-sample.captured)
                            event["captureAgeMs"]=age*1000
                            // Match the audio helper clock, independent of the capture session start.
                            event["captureUptimeMs"]=(ProcessInfo.processInfo.systemUptime-age)*1000
                        }
                        reply(event)
                    }
                }
                try? await Task.sleep(for:.milliseconds(250))
            }
        }
        return scope
    }

    private func stopStream() {
        cache=ObservationCache()
        lastScene=nil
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


    private func takeImage() async throws -> (CGImage, LiveScreen.Frame?) {
        if liveEnabled {
            do {
                try await ensureFeed()
                if let live {
                    let frame = try await live.next(after: earliestFrame)
                    return (frame.image, frame)
                }
            } catch {
                try Task.checkCancellation()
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

    // Pair icon-only submit buttons with their own text editor. Require
    // one sibling toolbar and an explicit semantic submit container.
    private func submitButton(near editor:AXUIElement) -> AXUIElement? {
        guard let area=elementRect(editor) else{return nil}
        var parent=editor
        for _ in 0..<5 {
            guard let next=axElement(parent,kAXParentAttribute), let box=elementRect(next),
                  box.height<area.height+160,box.width<area.width+400 else{return nil}
            parent=next
            let children=attribute(next,kAXChildrenAttribute) as? [AXUIElement] ?? []
            guard children.count<32 else{return nil}
            let groups=children.filter{node in
                if attribute(node,kAXRoleAttribute) as? String=="AXButton" {
                    let label=(attribute(node,kAXTitleAttribute) as? String).flatMap{$0.isEmpty ? nil : $0}
                        ?? attribute(node,kAXDescriptionAttribute) as? String
                    if let label,["发送","发送消息","Send","Send message"].contains(label) { return true }
                }
                return (attribute(node,"AXDOMClassList") as? [String])?.contains(where:{$0=="toolbar-item-submit-button" || $0=="submit__button"})==true
            }
            if groups.isEmpty {continue}
            guard groups.count==1 else{return nil}
            var hits=[AXUIElement]()
            func collect(_ item:AXUIElement,_ depth:Int){
                guard depth<=3 else{return}
                if attribute(item,kAXRoleAttribute) as? String=="AXButton" {
                    hits.append(item)
                } else {
                    for c in (attribute(item,kAXChildrenAttribute) as? [AXUIElement] ?? []).prefix(12) {collect(c,depth+1)}
                }
            }
            collect(groups[0],0)
            guard hits.count==1,attribute(hits[0],kAXEnabledAttribute) as? Bool==true else{return nil}
            return hits[0]
        }
        return nil
    }

    private func verifySubmission(_ request:Request,_ action:Action) throws {
        if let literal=request.submitDraft {
            guard online==nil, !literal.isEmpty, action.kind=="click",let x=action.x,let y=action.y,
                  let pid=observedPID,let focus=observedFocus,
                  let now=axElement(AXUIElementCreateApplication(pid),kAXFocusedUIElementAttribute),
                  CFEqual(now,focus),let value=attribute(focus,kAXValueAttribute) as? String,
                  [literal,literal+"\n\u{200B}\n\u{200B}",literal+"\u{200B}\n\u{200B}\n\u{200B}"].contains(value),
                  let button=submitButton(near:focus),let box=elementRect(button),
                  display.pixel(CGPoint(x:box.midX,y:box.midY))==[x,y] else {
                throw Failure("提交按钮或草稿已变化，已停止")
            }
        }
    }

    // A full-window accessibility layer can intercept geometric hit tests.
    // Require the same process, full-window geometry and a unique, live button.
    private func fullWindowLayer(_ hit:AXUIElement,_ button:ObservedControl,_ action:Action)->Bool {
        guard (action.kind=="click" || (pointerOnly && action.kind=="move")), !webFrame, (action.modifiers ?? []).isEmpty,
              let win=observedWindow, let layer=axElement(hit,kAXWindowAttribute),
              !CFEqual(win,layer), attribute(layer,kAXSubroleAttribute) as? String=="AXUnknown",
              attribute(layer,kAXMainAttribute) as? Bool==false,
              let a=elementRect(layer), a==elementRect(win), elementRect(hit)==a,
              let owner=axElement(button.node,kAXWindowAttribute),CFEqual(owner,win),
              elements.filter({$0.at==button.at && $0.snapshot.role=="AXButton"}).count==1 else{return false}
        var pid:pid_t=0
        var names:CFArray?
        return AXUIElementGetPid(layer,&pid) == .success && pid==observedPID &&
            AXUIElementCopyActionNames(button.node,&names) == .success &&
            (names as? [String])?.contains(kAXPressAction)==true
    }

    private func staleTarget(_ action: Action) -> Bool {
        if directTransport && cache.anchor?.current()==false {return true}
        if obsolete || frameGeneration != bar?.generation { return true }
        if let revision = observedRevision, live?.changedScene(since:revision) == true { return true }
        guard let x = action.x, let y = action.y else { return false }
        if let method=methodAnchor,display.pixel(CGPoint(x:method.target.midX,y:method.target.midY))==[x,y] {
            guard let pid=observedPID,let focused=axElement(AXUIElementCreateApplication(pid),kAXFocusedUIElementAttribute),
                  CFEqual(focused,method.editor),method.current(),!method.atDeclaration() else {return true}
        }
        if directTransport, let candidate=elements.first(where:{$0.at==[x,y] &&
            ["AXRow","AXCell","AXIcon","AXImage","AXLink","AXTab","AXCheckBox","AXMenuItem","AXMenuButton","AXPopUpButton","AXSwitch"].contains($0.snapshot.role)}),
           !candidate.stillValid() {return true}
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
                    if !CFEqual(hit,target.node) && !(axElement(hit,kAXParentAttribute).map { CFEqual($0,target.node) } ?? false) {
                        guard fullWindowLayer(hit,target,action) else{return true}
                        if pointerOnly {
                            // A hover cannot press. Require a fresh, unchanged view
                            // after hovering before accepting a stationary click.
                            guard let revision=observedRevision, live?.stale(revision,x:x,y:y)==false else {return true}
                            if action.kind=="click" {
                                guard let at=CGEvent(source:nil)?.location,display.pixel(at)==[x,y] else {return true}
                            }
                        } else {
                            semanticOnly=true
                        }
                    }
                    // The same unnamed AX node can change its icon in place.
                    // Check those pixels even when the hit test still agrees.
                    if target.snapshot.name.isEmpty, let revision=observedRevision,
                       live?.stale(revision,x:x,y:y) != false {return true}
                    if let revision=observedRevision, let x=action.toX, let y=action.toY {
                        return live?.stale(revision,x:x,y:y) != false
                    }
                    return false
                }
            }
        }
        guard let revision = observedRevision else { return false }
        guard let live, !live.stale(revision, x: x, y: y) else { return true }
        if let x = action.toX, let y = action.toY { return live.stale(revision, x: x, y: y) }
        return false
    }

    private var semanticOnly=false
    private func pressControl(_ action:Action) throws -> Bool {
        guard !pointerOnly, let x=action.x, let y=action.y else {return false}
        let matches=elements.filter { $0.at==[x,y] && $0.snapshot.role=="AXButton" }
        guard matches.count==1, let button=matches.first,button.stillValid() else {return false}
        var names:CFArray?
        guard AXUIElementCopyActionNames(button.node,&names) == .success,
              (names as? [String])?.contains(kAXPressAction)==true else {return false}
        try verify()
        guard !staleTarget(action) else {throw Failure("控件已变化")}
        // A timeout may mean the press happened. Never send a second click.
        AXUIElementSetMessagingTimeout(button.node,0.65)
        try InputDispatch.owner?.check(initial:true)
        CommandTiming.current?.dispatched()
        guard AXUIElementPerformAction(button.node,kAXPressAction as CFString) == .success else {
            throw Failure("无法确认按钮是否已按下")
        }
        return true
    }

    private func invalidateScope(_ panel:Controls) {
        stopStream()
        frame=nil; elements=[];recognized=[];observedFocus=nil;observedWindow=nil;observedPID=nil
        observedArea=nil;observedHD=false;boundWindow=nil;webFrame=false;browserOrigin=nil
        panel.pointer.hide(); panel.clearAnnotation()
    }

    // Choose a window by geometry before asking AX for names or values. Never
    // infer the operation display from the cursor or the frontmost process.
    private func selectSurface(_ request:Request,_ panel:Controls, allowActivation:Bool = true) async throws -> DesktopWindow? {
        guard let route else {throw Failure("没有屏幕会话")}
        let requested = ["observe","liveGoal"].contains(request.op) ? request.display:nil
        let switched=try route.refresh(requested)
        let entering = !hasObserved || switched || request.op=="liveGoal"
        let windows=DesktopWindow.resolved(DesktopWindow.visible(route.layout).filter { w in
            guard let app=NSRunningApplication(processIdentifier:w.pid) else {return false}
            return app.activationPolicy == .regular && app.bundleIdentifier != sharedBundle
        })
        let named=Set(applications.values)
        let candidates=windows.filter { w in
            guard let id=NSRunningApplication(processIdentifier:w.pid)?.bundleIdentifier else{return false}
            return named.contains(id)
        }
        // Multiple windows of ONE requested app do not imply multiple apps.
        // Ask macOS to choose its own key window, then re-enumerate before
        // binding. Never send input to the old window or pick a random row.
        if allowActivation, entering, control, online==nil, request.initialObservation,
           named.count==1, let candidate=candidates.first, Set(candidates.map{$0.pid}).count==1,
           !route.explicit, !route.locked, !switched, requested==nil,
           let app=NSRunningApplication(processIdentifier:candidate.pid), !app.isActive {
            try await panel.check()
            if app.activate(options:[]) {
                for _ in 0..<12 {
                    try await Task.sleep(for:.milliseconds(50))
                    try await panel.check()
                    if app.isActive && focusedWindow(candidate.pid) != nil {break}
                }
                return try await selectSurface(request,panel,allowActivation:false)
            }
        }
        // A focused dialog is a distinct surface, even when its bounds equal
        // those of the underlying full-screen document. Bind the AX object
        // and verify it again at dispatch. Do not pick an unrelated document.
        func focusedSurface(_ rows:[DesktopWindow]) -> DesktopWindow? {
            guard let first=rows.first, first.pid==NSWorkspace.shared.frontmostApplication?.processIdentifier,
                  let ax=focusedWindow(first.pid), let rect=elementRect(ax),
                  let full=rows.first(where:{$0.pid==first.pid && $0.matches(rect)}),
                  first.id==full.id || first.decoration(of:full) ||
                  (motorSession && attribute(ax,"AXFullScreen") as? Bool == true &&
                   rows.prefix(while:{$0.id != full.id}).allSatisfy({$0.topOverlay(of:full)}))
                  else{return nil}
            let same=rows.filter{$0.pid==first.pid && $0.matches(rect)}
            if same.count>1 && attribute(ax,kAXSubroleAttribute) as? String != "AXDialog" {return nil}
            return full
        }
        var target:DesktopWindow?
        if entering && !candidates.isEmpty {
            let same=candidates.filter{$0.screen==route.id}
            if same.count==1 { target=same[0] }
            else if same.isEmpty && !route.locked && !route.explicit && !switched && requested==nil && online==nil {
                guard let selected=candidates.count==1 ? candidates.first : (Set(candidates.map{$0.pid}).count==1 ? focusedSurface(candidates):nil)
                else {throw Failure("有多个目标窗口，请指定屏幕 · "+route.layout.diagram)}
                target=selected
                try route.move(selected.screen,reason:"unique-window")
            } else if same.isEmpty {throw Failure("目标窗口不在"+route.label+"，已暂停")}
            else if same.count>1 {
                guard Set(same.map{$0.pid}).count==1, let focused=focusedSurface(same) else{
                    throw Failure("同一屏有多个匹配窗口，请先定位目标窗口")
                }
                target=focused
            }
        }
        if !switched, request.op=="act", let bundle=request.actions?.last(where:{$0.kind=="open"})?.text,
           let front=NSWorkspace.shared.frontmostApplication,front.bundleIdentifier==bundle,
           let w=windows.first(where:{$0.pid==front.processIdentifier}),!route.explicit,online==nil {
            try route.move(w.screen,reason:"opened-window")
            target=w
        }
        if switched || display.id != route.id {
            guard online==nil else {throw Failure("在线视觉任务的授权屏已改变，请重新发起任务")}
            invalidateScope(panel)
            display=Display(route.id)
        }
        if request.op=="observe" || !hasObserved {
            let full=CGDisplayBounds(route.id)
            var region:CGRect?
            if let xywh=request.region {
                guard xywh.count==4,xywh.allSatisfy({(0...100000).contains($0)}),xywh[2]>0,xywh[3]>0 else{throw Failure("截图区域应为屏内 x、y、宽、高")}
                let box=CGRect(x:xywh[0],y:xywh[1],width:xywh[2],height:xywh[3]).offsetBy(dx:full.minX,dy:full.minY)
                guard full.contains(box) else {throw Failure("截图区域越界")}
                region=box
            }
            let hd=request.highResolution==true || region != nil
            if observedArea != region || observedHD != hd {
                invalidateScope(panel)
                observedArea=region;observedHD=hd
                display=Display(route.id,region:region,density:hd ? route.layout.tile(route.id)?.scale:nil)
            }
        }
        panel.activityLink?.screen=route.label
        let frontPID=NSWorkspace.shared.frontmostApplication?.processIdentifier
        let local=windows.filter{$0.screen==route.id && $0.rect.intersects(display.bounds)}
        if target==nil {
            target=focusedSurface(local) ?? local.first
            if directTransport, local.count>1, let first=target, first.pid==frontPID,
               first.titleStrip(of:local[1]), let focused=focusedWindow(first.pid).flatMap(elementRect),
               local[1].matches(focused) {
                target=local[1]
            }
        }
        if let w=target,!display.bounds.intersects(w.rect) {throw Failure("目标不在指定截图区域")}
        if let w=target,control,entering,AXIsProcessTrusted(),
           let app=NSRunningApplication(processIdentifier:w.pid),
           frontPID != w.pid || focusedWindow(w.pid).flatMap(elementRect).map(w.matches) != true {
            guard displayValid else {throw Failure("目标屏已变化")}
            let appAX=AXUIElementCreateApplication(w.pid)
            let list=attribute(appAX,kAXWindowsAttribute) as? [AXUIElement] ?? []
            let matching=list.filter {elementRect($0).map(w.matches)==true}
            let hits=matching.count>1 ? matching.filter{attribute($0,kAXSubroleAttribute) as? String != "AXUnknown"} : matching
            guard hits.count==1 else {throw Failure("无法唯一定位目标屏窗口")}
            try panel.ownership?.check()
            AXUIElementPerformAction(hits[0],kAXRaiseAction as CFString)
            if frontPID != w.pid {
                _=app.activate(options:[])
                // A non-activating floating composer cannot always transfer
                // AppKit activation. Ask AX to foreground only the exact
                // running app with a unique, verified window. Do not reopen.
                if request.initialObservation, !app.isActive,
                   let id=app.bundleIdentifier, named.contains(id) {
                    try panel.ownership?.check()
                    AXUIElementSetAttributeValue(appAX,kAXFrontmostAttribute as CFString,kCFBooleanTrue)
                }
            }
            for _ in 0..<12 {
                if NSWorkspace.shared.frontmostApplication?.processIdentifier==w.pid,
                   focusedWindow(w.pid).flatMap(elementRect).map(w.matches)==true {break}
                try await Task.sleep(for:.milliseconds(35))
            }
        }
        guard displayValid else {throw Failure("目标屏已变化，请重新观察")}
        return target
    }

    private func verify() throws {
        try requireDesktop()
        guard displayValid,
              let pid = observedPID, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              ProcessInfo.processInfo.systemUptime - issued < 90 else { throw Failure("画面已过期或前台应用已变，请重新观察") }
        if control {
            guard AXIsProcessTrusted(), !secureInput(pid) else { throw Failure("辅助功能不可用或当前是密码输入框，请手动处理") }
            if boundWindow==nil,let layout=route?.layout,DesktopWindow.visible(layout).contains(where:{$0.screen==display.id && $0.pid==pid}) {
                throw Failure("窗口已变化，请重新观察")
            }
            if let w=boundWindow,let layout=route?.layout {
                guard DesktopWindow.visible(layout).contains(where:{$0.id==w.id && $0.pid==pid && $0.screen==display.id && $0.rect==w.rect})
                else {throw Failure("目标窗口已移动或切换，请重新观察")}
            }
            if let old = observedWindow {
                guard let current = focusedWindow(pid), CFEqual(old, current) else { throw Failure("焦点窗口已变化，请重新观察") }
            }
        }
    }

    // Focus and Space transitions can invalidate the read between the AX
    // snapshot and screen capture. Retry the read only, never handleRequest.
    private func observe(_ request: Request, _ panel: Controls, retryLaunch: Bool = true) async throws -> JSON {
        let deadline=ProcessInfo.processInfo.systemUptime+3
        while true {
            do {return try await readSurface(request,panel,retryLaunch:retryLaunch)}
            catch {
                let reason=error.localizedDescription
                guard retryLaunch, online==nil, directTransport, !hostPaused, !Task.isCancelled,
                      ProcessInfo.processInfo.systemUptime<deadline,
                      ["焦点窗口不在目标屏","焦点窗口已变化","正在切换应用","观察期间窗口已移动","观察期间页面已改变"].contains(where:reason.hasPrefix)
                else {throw error}
                try await Task.sleep(for:.milliseconds(160))
            }
        }
    }

    private func readSurface(_ request: Request, _ panel: Controls, retryLaunch: Bool) async throws -> JSON {
        frame = nil
        panel.offerTeaching(nil)
        panel.guidedRead=nil
        panel.guidedBounds=nil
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
        if hostPaused {throw Failure("宿主已暂停，请交回控制后重新观察")}
        try await panel.waitUntilResumed()
        lastObservation = ProcessInfo.processInfo.systemUptime
        try requireDesktop()
        var target:DesktopWindow?
        while true {
            try Task.checkCancellation()
            if hostPaused {throw Failure("宿主已暂停，请交回控制后重新观察")}
            if request.initialObservation, let owner=panel.ownership {
                if owner.inMotion || panel.physicalYield {
                    try await Task.sleep(for:.milliseconds(50))
                    try await panel.waitUntilResumed()
                    continue
                }
            }
            do {
                target=try await selectSurface(request,panel)
                break
            } catch {
                guard request.initialObservation, !hostPaused, let owner=panel.ownership,
                      owner.inMotion || owner.surrendered else {throw error}
                try await Task.sleep(for:.milliseconds(50))
                guard owner.inMotion || panel.physicalYield || !owner.surrendered else {throw error}
            }
        }
        let front=NSWorkspace.shared.frontmostApplication
        let selected=target.flatMap{NSRunningApplication(processIdentifier:$0.pid)}
        guard let app=selected ?? front, displayValid
        else { throw Failure("屏幕已变化，请结束并重新开始") }
        if panel.activityLink != nil { panel.reportPhase(.analyze) }
        let pid=app.processIdentifier
        let isFront=front?.processIdentifier==pid
        let appName=target==nil ? "桌面":app.localizedName ?? ""
        panel.show("查看中 · "+appName)
        let ax=AXIsProcessTrusted()
        let focused=target != nil && ax && isFront ? focusedWindow(pid):nil
        let win=focused.flatMap { node -> AXUIElement? in
            guard let r=elementRect(node),target?.matches(r)==true,r.intersects(display.bounds) else{return nil}
            return node
        }
        if control && target != nil && (!isFront || (ax && win==nil)) {
            // AX focus can lag activation after a handback. Only retry a
            // named, unique target before any action, never an arbitrary app.
            if request.initialObservation, retryLaunch, !hasObserved, !hostPaused,
               let bundle=selected?.bundleIdentifier, applications.values.contains(bundle) {
                try await Task.sleep(for:.milliseconds(250))
                return try await observe(request,panel,retryLaunch:false)
            }
            throw Failure("焦点窗口不在目标屏，已停止输入")
        }
        if win != nil && secureInput(pid) { throw Failure("请手动完成密码输入，再重新观察") }
        var result: JSON = ["app": appName, "width": display.width, "height": display.height,
                            "mode": control ? "control" : "guide", "accessibility": ax,
                            "screenRecording": CGPreflightScreenCaptureAccess()]
        // Collect AX and pixels concurrently. Discard both on a pause, even
        // if it is resumed while Vision is still reading the previous frame.
        let generation = panel.generation
        let browser = (request.web == true || (request.local == true && request.op == "start" && request.routine == "webpage") || (webFrame && request.op != "liveGoal")) && online == nil && planning
        webFrame = browser
        let application = AXUIElementCreateApplication(pid)
        if win != nil, accessibilityPID != pid, (browser || (online==nil && planning && request.detailed==true)),
           (browser || app.bundleURL.map({FileManager.default.fileExists(atPath:$0.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path)})==true) {
            AXUIElementSetAttributeValue(application,"AXManualAccessibility" as CFString,kCFBooleanTrue)
            accessibilityPID = pid
        }
        let focus = win == nil ? nil : axElement(application,kAXFocusedUIElementAttribute).flatMap { e -> AXUIElement? in
            guard let r=elementRect(e),display.bounds.contains(CGPoint(x:r.midX,y:r.midY)) else{return nil}
            return e
        }
        observedFocus = focus
        observedKeys=[]
        let goal=panel.feedback ?? panel.originalGoal
        if !motorSession, control, online == nil, !webFrame, !(request.ocr==false && request.detailed==true), let focus, let id=app.bundleIdentifier,
           let role=attribute(focus,kAXRoleAttribute) as? String,
           id.range(of:"terminal|iterm|remote|teamviewer|parallels|vmware|screen.?sharing|keychain|password|scripteditor",options:.regularExpression.union(.caseInsensitive)) == nil,
           guidedLesson || (directTransport && request.op=="observe" && request.navigationKeys==true) || goal.range(of:"搜索|搜一下|查找|打开|调出|跳转|切换|快捷键|历史|下载|定义|地址栏|设置|命令面板|文件夹|转到|find|open|search|switch|go to|downloads|history|settings|command palette",options:.regularExpression.union(.caseInsensitive)) != nil {
            observedLayout=NavigationKey.layout()
            observedKeys=NavigationKey.read(application)
            let version=app.bundleURL.flatMap{Bundle(url:$0)?.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String} ?? "unknown"
            result["keyboard"]=["system":"macOS","layout":observedLayout,"version":version,"focus":role,
                                "bindings":observedKeys.map(\.json)] as JSON
        }
        let detailed = !motorSession && request.detailed == true && planning && online == nil && control && images
        if detailed {
            if let rect = win.flatMap(elementRect),rect.intersects(display.bounds) {
                result["windowBox"] = display.box(rect.intersection(display.bounds))
            }
            if let focus, let role = attribute(focus,kAXRoleAttribute) as? String,
               ["AXTextField","AXTextArea","AXComboBox","AXSearchField"].contains(role),
               let rect = elementRect(focus) {
                let search = role=="AXSearchField" || attribute(focus,kAXSubroleAttribute) as? String=="AXSearchField"
                var field: JSON = ["box":display.box(rect),"role":search ? "AXSearchField":role]
                // Only disclose an equality check. Do not export field values.
                if let expected = request.expected, let value = attribute(focus,kAXValueAttribute) as? String {
                    // Some contenteditable controls expose an otherwise empty
                    // line as a zero-width placeholder plus a line break.
                    let placeholder = role=="AXTextArea" && value=="\u{200B}\n"
                    field["matches"] = value == expected || (expected.isEmpty && placeholder)
                    if role=="AXTextArea" {
                        field["lineMatches"] = value == expected+"\n" || (!expected.isEmpty &&
                            (value == expected+"\u{200B}\n" || value == "\u{200B}"+expected+"\n"))
                    }
                    if role=="AXTextArea", let classes=attribute(focus,"AXDOMClassList") as? [String],
                       classes.contains("editor-kit-container") {
                        // EditorKit exposes a non-editable prompt followed by
                        // three zero-width boundary markers on an empty line.
                        let emptySuffix="\n\u{200B}\n\u{200B}\n\u{200B}"
                        var range=CFRange()
                        if expected.isEmpty, value.hasSuffix(emptySuffix),
                           let ref=attribute(focus,kAXSelectedTextRangeAttribute), CFGetTypeID(ref)==AXValueGetTypeID(),
                           AXValueGetValue(ref as! AXValue,.cfRange,&range),range.length==0,
                           range.location==value.utf16.count-emptySuffix.utf16.count+1,
                           !value.dropLast(emptySuffix.count).contains("\n"),
                           !value.dropLast(emptySuffix.count).contains("\u{200B}"),
                           (attribute(focus,kAXChildrenAttribute) as? [AXUIElement])?.count==1 {
                            field["editorPrompt"]=true
                        }
                        if !expected.isEmpty {
                            field["richMatches"]=[expected+"\n\u{200B}\n\u{200B}",expected+"\u{200B}\n\u{200B}\n\u{200B}"].contains(value)
                        }
                    }
                    if !value.isEmpty && value == expected && (search || ownsQuery(focus,value)) {
                        field["selectedAll"] = attribute(focus,kAXSelectedTextAttribute) as? String == value
                    }
                }
                if role=="AXTextArea",let button=submitButton(near:focus),
                   let r=elementRect(button),r.width>10,r.height>10,display.bounds.contains(r) {
                    field["submitAt"]=display.pixel(CGPoint(x:r.midX,y:r.midY))
                }
                result["editor"] = field
            }
        }
        let localRecognition = planning && online == nil && liveEnabled && images
        let scoped=directTransport && online==nil
        let scope=target.map { CaptureScope(pid:pid,window:$0.id,display:display.id,region:display.bounds,
            width:display.width,height:display.height,generation:generation,layout:route?.version ?? "") }
        let methodOnly=methodSignature != nil
        let skipTree = methodOnly || motorSession
        if motorSession { result["nativeMotor"]=true }
        let tree = Task.detached { [display] () -> ([ObservedControl],JSON?,PageAnchor?,Bool) in
            guard !skipTree, let win else { return ([],nil,nil,false) }
            if browser, let web = webObservation(win,display,request.expected,focus,semantic:scoped) {
                return (web.controls,web.page,scoped ? web.anchor:nil,false)
            }
            var documents=[PageAnchor](), complete=false
            let controls=observedControls(win,display,localLayers:localRecognition || scoped,semantic:scoped,
                document:scoped ? {documents.append($0)}:nil,completed:{complete=$0})
            let anchor=documents.count==1 ? documents.first : (scoped && documents.isEmpty ? PageAnchor.read(win):nil)
            return (controls,nil,anchor,complete)
        }
        let wantImage = images && request.image == true
        let oldView=cache.viewRev
        var nextText:TextSnapshot?
        if !methodOnly && CGPreflightScreenCaptureAccess() && (request.ocr != false || wantImage) {
            do {
                if scoped, let live, cache.scope != scope || request.op=="observe" {
                    earliestFrame=max(earliestFrame,live.now())
                }
                let (image, fresh) = try await takeImage()
                if let fresh {
                    observedRevision = fresh.revision
                    result["live"] = true
                    result["captured"] = fresh.captured
                    result["sequence"] = Int(fresh.sequence)
                    result["revision"] = Int(fresh.revision)
                }
                let anchor=await tree.value.2
                let replaced=lastScene.map {live?.changedScene(since:$0) ?? true} ?? false
                cache.begin(scope,anchor,replaced:replaced)
                let reuse=scoped && anchor != nil && fresh != nil && localRecognition
                let recognition = Task.detached { [display, previous=cache.text] () throws -> ([JSON]?,TextSnapshot?) in
                    guard request.ocr != false else {return (nil,nil)}
                    if reuse {
                        let value=try TextSnapshot.read(image,previous:previous) {try display.recognize($0,detailed:true)}
                        return (value.rows,value.cache)
                    }
                    return (try display.recognize(image,detailed:detailed || localRecognition),nil)
                }
                if wantImage {
                    let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.78])
                    result["jpeg"] = jpeg?.base64EncodedString()
                    if online == nil, let position = CGEvent(source:nil)?.location {
                        result["cursor"] = display.pixel(position)
                    }
                    if scoped && planning && request.iconRegion==true && image.width==display.width && image.height==display.height {
                        result["iconRegion"]=iconRegion(await tree.value.0,image)
                    }
                }
                if let (rows,text)=try? await recognition.value {
                    result["ocr"]=rows
                    nextText=text
                }
            } catch {
                try Task.checkCancellation()
                if generation != panel.generation {return try await observe(request,panel)}
                if conversation != nil { throw error }
                result["captureError"] = error.localizedDescription
            }
        }
        let (nodes, page, anchor, complete) = await tree.value
        if scoped && app.bundleIdentifier=="com.apple.finder" {result["completeCollection"]=complete}
        elements = nodes
        recognized = result["ocr"] as? [JSON] ?? []
        result["sensitiveReview"] = false
        panel.visibleControls=nodes.compactMap { item in
            let r=item.snapshot.frame
            guard r[2]<display.bounds.width*0.8, r[3]<display.bounds.height*0.45 else {return nil}
            let full=CGDisplayBounds(display.id)
            return CGRect(x:r[0]-full.minX,y:full.maxY-r[1]-r[3],width:r[2],height:r[3])
        }
        if !motorSession && ax && online == nil && conversation == nil && !webFrame && route?.locked != true && observedArea==nil && !(detailed && request.ocr==false) {
            result["desktop"]=desktopMap(display,goal:panel.feedback ?? panel.originalGoal,pid:pid)
        }
        result["page"] = page

        if hostPaused {throw Failure("宿主已暂停，请交回控制后重新观察")}
        if panel.paused || panel.manualTeaching || generation != panel.generation {
            return try await observe(request, panel)
        }
        try requireDesktop()
        if win != nil && secureInput(pid) { throw Failure("请手动完成密码输入，再重新观察") }
        guard displayValid else {
            invalidateScope(panel)
            if retryLaunch {return try await observe(request,panel,retryLaunch:false)}
            throw Failure("操作屏已改变，请重新观察")
        }
        let appChanged = NSWorkspace.shared.frontmostApplication?.processIdentifier != front?.processIdentifier
        let windowChanged = win.map { previous in
            guard let current = focusedWindow(pid) else { return true }
            return !CFEqual(previous,current)
        } ?? false
        if launching && retryLaunch && (appChanged || windowChanged) {
            // Retry only the initial read. Never replay an input event.
            return try await observe(request,panel,retryLaunch:false)
        }
        if let target,let route,!DesktopWindow.visible(route.layout).contains(where:{$0.id==target.id && $0.pid==target.pid && $0.rect==target.rect && $0.screen==route.id}) {
            invalidateScope(panel)
            throw Failure("观察期间窗口已移动，请重新观察")
        }
        if windowChanged { throw Failure("焦点窗口已变化，请重新观察") }
        if appChanged { throw Failure("正在切换应用，请重新观察") }
        if anchor?.current()==false {
            cache=ObservationCache(); resetVideo()
            throw Failure("观察期间页面已改变，请重新观察")
        }
        if result["live"] == nil {cache.begin(scope,anchor,replaced:false)}
        cache.text=nextText
        lastScene=observedRevision
        let projection=AXProjection(nodes,previous:cache.ax)
        if win != nil {result["controls"]=projection.rows}
        if scoped, win != nil, scope != nil {
            cache.ax=anchor==nil ? nil:projection
            var signature=Hasher()
            signature.combine(focus.map {CFHash($0)})
            signature.combine(projection.layers)
            signature.combine(projection.semantic)
            signature.combine(observedLayout)
            for binding in observedKeys {
                signature.combine(binding.command); signature.combine(binding.key); signature.combine(binding.modifiers)
            }
            for node in nodes {
                signature.combine(node.snapshot.name);signature.combine(node.snapshot.role)
                signature.combine(node.box);signature.combine(node.snapshot.enabled)
            }
            cache.updateView(signature.finalize())
            if cache.viewRev != oldView || cache.token != videoScope {resetVideo()}
            result["scope"]=cache.token
            result["pageRev"]=cache.pageRev; result["viewRev"]=cache.viewRev
            result["pageKnown"]=anchor != nil
        }
        if panel.feedback != nil || (scoped && anchor==nil) {resetVideo()}
        else if wantImage, result["live"] != nil, let scope=videoContext(pid:pid,window:win,panel:panel) {
            result["scope"]=scope
        }
        if let note = panel.feedback {
            if !note.isEmpty && planning && control {applications = requestedApplications(note)}
            result["userCorrection"] = note
            panel.feedback = nil
        }
        if !applications.isEmpty { result["applications"] = applications }
        if target != nil {result["bundle"] = app.bundleIdentifier}
        if detailed, let win {result["windowRole"]=attribute(win,kAXSubroleAttribute) as? String}
        result["displayID"]=Int(display.id)
        result["layoutVersion"]=route?.version
        result["displayReason"]=route?.reason
        result["windowID"]=target.map{Int($0.id)}
        result["region"]=[display.bounds.minX,display.bounds.minY,display.bounds.width,display.bounds.height]
        if let route,!route.locked && online==nil {result["displays"]=route.layout.metadata}
        boundWindow=target
        hasObserved=true
        let token = UUID().uuidString
        if let revision = observedRevision, live?.changedScene(since: revision) == true {
            obsolete = true
            result["obsolete"] = true
        }
        frame = token
        frameGeneration = generation
        frameControlRev = panel.ownership?.revision
        issued = ProcessInfo.processInfo.systemUptime
        observedPID = pid
        observedWindow = win
        let priorMethod=methodAnchor
        methodAnchor=nil
        if let methodSignature, let focus, app.bundleIdentifier=="com.jetbrains.intellij" {
            if request.op=="act", let priorMethod,CFEqual(focus,priorMethod.editor),priorMethod.atDeclaration() {
                result["methodDeclaration"]=priorMethod.signature
            } else if let method=await MethodLesson.resolve(methodSignature,editor:focus,display:display),!method.atDeclaration() {
                try verify()
                guard generation==panel.generation,!panel.paused else {throw Failure("请重新观察")}
                methodAnchor=method
                var controls=result["controls"] as? [JSON] ?? []
                controls.append(["text":method.signature,"role":"AXMethodCall","at":display.pixel(CGPoint(x:method.target.midX,y:method.target.midY))])
                result["controls"]=controls
            }
        }
        if guidedLesson, !methodOnly || methodAnchor != nil, let win, let target, let bundle=app.bundleIdentifier, panel.ownership != nil {
            panel.guidedBounds=target.rect.intersection(display.bounds)
            let lessonVersion=(result["keyboard"] as? JSON)?["version"] as? String ?? "unknown"
            let layout=NavigationKey.layout()
            let layoutCodes=NavigationKey.characterCodes()
            panel.guidedRead = { [display,methodAnchor] in
                let keyboard:JSON=["bundle":bundle,"system":"macOS","version":lessonVersion,
                    "layout":layout,"bindings":NavigationKey.read(application,layoutCodes:layoutCodes).map(\.json),
                    "focus":axElement(application,kAXFocusedUIElementAttribute).flatMap {attribute($0,kAXRoleAttribute) as? String} ?? ""]
                if let methodAnchor {
                    let items=methodAnchor.current() ? [methodAnchor.item]:[]
                    return LessonFrame(items:items,keyboard:keyboard,atDeclaration:methodAnchor.atDeclaration())
                }
                let rows=observedControls(win,display,localLayers:true)
                return LessonFrame(items:rows.compactMap { row in
                    let s=row.snapshot,r=s.frame
                    guard s.enabled,s.name.count<=100 else {return nil}
                    let field=["AXTextField","AXTextArea","AXSearchField","AXComboBox"].contains(s.role)
                    return LessonFrame.Item(role:s.role,text:field ? "":s.name,rect:CGRect(x:r[0],y:r[1],width:r[2],height:r[3]))
                },keyboard:keyboard)
            }
            panel.offerTeaching { [weak self] in
                guard let self,self.frame != nil,self.boundWindow?.id==target.id,NavigationKey.layout()==layout else {throw Failure("请重新观察")}
                try self.verify()
            }
        }
        if conversation == nil, planning, online == nil, control, !panel.hidden, !panel.ball {
            // Older clients start a lesson automatically whenever this flag
            // is true. A guarded session requires an explicit teaching click.
            result["learnable"] = panel.ownership == nil || manualLesson
            if manualLesson, panel.ownership != nil {
                panel.offerTeaching { [weak self] in
                    guard let self, self.frame != nil else {throw Failure("请重新观察")}
                    try self.verify()
                }
                if !panel.demonstrated.isEmpty {
                    result["teaching"]=panel.demonstrated
                    panel.demonstrated=[]
                }
            }
        }
        result["frame"] = token
        if directTransport || motorSession {
            result["controlRev"] = frameControlRev
            var offer=SessionCapabilities.offer(control: control, online: online != nil, guarded:frameControlRev != nil)
            if scoped {offer["pageIdentity"]=1}
            if directTransport && frameControlRev != nil && online == nil {
                offer["interruptWhileBusy"]=true
                offer["interruptVersion"]=1
                if guidedLesson {offer["guidedLesson"]=1;offer["methodLesson"]=1;offer["lessonVoice"]=1}
                result["instanceID"]=instanceID
            }
            result["capabilities"]=offer
        }
        if panel.activityLink != nil { panel.reportPhase(.plan) }
        panel.show(appName+" · 正在规划下一步")
        return result
    }

    func handle(_ request: Request) async throws -> JSON {
        let starting = ["start","webStart","routine","chatAccess"].contains(request.op)
        // An initial observation can wait through a handback. Commands
        // that actually dispatch input remain pinned to their revision.
        let revision = request.op == "act" ? frameControlRev : (directTransport && starting && !request.waitsForInput ? 1 : nil)
        return try await InputOwnership.$commandRevision.withValue(revision) {
            try await timedRequest(request, revision)
        }
    }

    private func timedRequest(_ request:Request, _ revision:Int?) async throws -> JSON {
        guard directTransport || motorSession, request.op == "act" else {
            return try await handleRequest(request)
        }
        let timing = CommandTiming()
        var result = try await CommandTiming.$current.withValue(timing) {
            try await handleRequest(request)
        }
        result["commandID"] = request.commandID
        result["timing"] = timing.fields
        if let revision {
            let taken = revision != bar?.ownership?.revision
            let fields = timing.receipt(completed:result["completed"] as? Int ?? 0,expected:request.actions?.count ?? 1,
                                        stale:result["stale"] as? Bool == true,interrupted:taken)
            result.merge(fields) { _,new in new }
            if request.motorChunk != nil, motorSession, !taken, InputDispatch.count>0,
               timing.releaseConflict==false,result["interrupted"]==nil {
                result["release"]="held"
            }
            result["commandRev"] = revision
            if taken {result["interrupted"]="用户已接管，请重新观察"}
        }
        return result
    }

    private func handleRequest(_ request: Request) async throws -> JSON {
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
        if request.op == "plannerContext", bar == nil, directTransport {
            // Local preflight only. Avoid window titles, field values, screenshots,
            // and coordinates. No permission prompts or desktop input.
            let session=CGSessionCopyCurrentDictionary() as? [String:Any]
            guard session?["CGSSessionScreenIsLocked"] as? Bool != true, AXIsProcessTrusted(),
                  let app=NSWorkspace.shared.frontmostApplication, app.processIdentifier != getpid(),
                  app.bundleIdentifier != "com.apple.loginwindow", !secureInput(app.processIdentifier),
                  let window=focusedWindow(app.processIdentifier) else { return [:] }
            let deadline=ProcessInfo.processInfo.systemUptime+0.06
            var queue=[window],names=[String](),i=0
            let roles:Set<String>=["AXButton","AXTab","AXMenuButton","AXPopUpButton","AXCheckBox","AXRadioButton"]
            while i<queue.count && names.count<24 && ProcessInfo.processInfo.systemUptime<deadline {
                let item=queue[i]
                i+=1
                AXUIElementSetMessagingTimeout(item,0.04)
                let role=attribute(item,kAXRoleAttribute) as? String ?? ""
                if roles.contains(role),let name=attribute(item,kAXTitleAttribute) as? String,
                   !name.isEmpty,name.count<=40,!names.contains(name) { names.append(name) }
                if queue.count<96,let children=attribute(item,kAXChildrenAttribute) as? [AXUIElement] {
                    queue.append(contentsOf:children.prefix(96-queue.count))
                }
            }
            guard NSWorkspace.shared.frontmostApplication==app else {return [:]}
            return ["app":app.localizedName ?? "", "controls":names]
        }
        if request.op == "liveGenerate", bar == nil {
            guard let input = request.liveInput, let config = request.liveConfig,
                  config.model != nil, config.matches(RealtimeConfig.load()) else { throw Failure("online-config") }
            let selected=RealtimeConfig.load()
            guard config.matches(selected) else { throw Failure("online-config") }
            let content = try await realtimeConnection.generate(input,config:selected) { delta in
                reply(["partial":delta])
            }
            guard selected == RealtimeConfig.load() else { throw Failure("online-config") }
            return ["content":content]
        }
        if request.op == "visionSelection", bar == nil {
            let config = RealtimeConfig.load()
            guard let model = config.model else { throw Failure("请运行 openskydive config 配置 Live 模型。") }
            return ["selection":"realtime","model":model.id,"revision":config.revision.uuidString,"transport":config.kind.rawValue]
        }
        if request.op == "chat" {
            guard let ref = request.remote, let profile = try OnlineProfile.read(ref.provider,matching:ref),
                  profile.reference == ref, let system = request.instructions, let prompt = request.prompt,
                  prompt.utf8.count <= 65536 else { throw Failure("请重新选择在线配置") }
            return ["content":try await profile.complete(system:system,prompt:prompt,think:request.think)]
        }
        if let profile = request.profile { return try await profile.handle(request.op) }
        if request.op == "start" {
            try await begin(request)
            if let transfer=request.transfer {
                guard request.local==true,control,online==nil,let route,let bar else {throw Failure("仅限本机填写")}
                return try await transfer.fill(route,panel:bar)
            }
        }
        if request.op=="motorRelease" || request.op=="motorReset" {
            endMotor(keepSession:request.op=="motorReset")
            frame=nil
            return ["released":InputDispatch.count==0]
        }
        guard let panel = bar, panel.approved else { throw Failure("请先开始会话") }
        if request.op=="guided",guidedLesson {
            try panel.guide(request)
            return ["accepted":true]
        }
        if request.op == "act", let owner=panel.ownership,
           owner.surrendered || frameControlRev != owner.revision ||
           (request.controlRev != nil && request.controlRev != frameControlRev) {
            return ["completed":0,"takeover":true,"interrupted":"控制权已改变，请重新观察"]
        }
        try await panel.waitUntilResumed()
        panel.lastActivity = ProcessInfo.processInfo.systemUptime
        if request.op=="learn" {
            guard panel.ownership == nil, conversation == nil, planning, online == nil, control else { throw Failure("仅支持本地教学") }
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
            let sessionPointerOnly = pointerOnly
            pointerOnly = sessionPointerOnly || request.pointerOnly == true
            defer { pointerOnly = sessionPointerOnly }
            guard let frame, request.frame == frame, let list = request.actions, (1...8).contains(list.count)
            else { throw Failure("请使用最新的 frame 及 1–8 个动作") }
            if let id = request.commandID {
                guard UUID(uuidString:id) != nil, commands.take(id) else { throw Failure("动作已过期或重复") }
            }
            self.frame = nil
            panel.offerTeaching(nil)
            guard displayValid else {
                invalidateScope(panel)
                CommandTiming.current?.observing()
                var refreshed=try await observe(request,panel)
                refreshed["stale"]=true;refreshed["completed"]=0
                return refreshed
            }
            activeInputDisplay=nil
            if motorSession || request.motorChunk != nil {
                guard motorSession,request.motorChunk != nil,list.count==1,list.first?.kind=="motor"
                    else {throw Failure("当前会话仅允许动作模型输入")}
            } else {for action in list { try action.validate(display, control: control) }}
            do {
                try await panel.check()
                if frameGeneration != panel.generation {
                    stale=true
                    throw Failure("已继续，重新定位")
                }
                for action in list {
                    do {try verify()} catch {
                        if motorSession && InputDispatch.count==0 {stale=true}
                        throw error
                    }
                    if let chunk=request.motorChunk {
                        guard !obsolete,observedRevision.map({live?.changedScene(since:$0) != true}) ?? true
                            else {stale=true;throw Failure("画面已变化，重新观察")}
                        try await playMotor(chunk, request, panel)
                        activeInputDisplay=display.id
                        completed+=1
                        continue
                    }
                    if let liveConfig, !liveConfig.matches(RealtimeConfig.load()) { throw Failure("Live 配置已改变，请重新提交任务。") }
                    if (online != nil || liveConfig != nil) && !["mark","wait"].contains(action.kind) {
                        let labels = reviewLabels(action)
                        let app = NSWorkspace.shared.frontmostApplication
                        if ActionReview.requiresTakeover(action,labels:labels,bundle:app?.bundleIdentifier) {
                            throw Failure("在线模型无法执行此敏感操作，请手动接管")
                        }
                    }
                    if methodSignature != nil && action.kind != "mark" && action.kind != "wait" {
                        guard let method=methodAnchor, action.kind=="click",action.modifiers==["cmd"],
                              let x=action.x,let y=action.y,display.pixel(CGPoint(x:method.target.midX,y:method.target.midY))==[x,y],
                              method.current(),!method.atDeclaration() else {throw Failure("请重新确认方法和跳转目标")}
                    }
                    if guidedLesson,request.guidedLesson==true {
                        guard let focus=observedFocus,let pid=observedPID,
                              let current=axElement(AXUIElementCreateApplication(pid),kAXFocusedUIElementAttribute),
                              CFEqual(focus,current),observedLayout==NavigationKey.layout(),
                              NavigationKey.read(AXUIElementCreateApplication(pid))==observedKeys
                        else {throw Failure("策略焦点或键位已变化，请重新观察")}
                    }
                    if ["type","key"].contains(action.kind) && (observedFocus==nil || observedWindow==nil) {
                        throw Failure("输入焦点不在目标屏，请重新观察")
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
                    try verifySubmission(request,action)
                    if let prior=request.priorQuery {
                        guard online==nil, !prior.isEmpty, let focus=observedFocus,
                              attribute(focus,kAXRoleAttribute) as? String=="AXSearchField" ||
                              attribute(focus,kAXSubroleAttribute) as? String=="AXSearchField" || ownsQuery(focus,prior),
                              attribute(focus,kAXValueAttribute) as? String==prior,
                              (action.kind=="key" && action.key=="a" && action.modifiers==["cmd"]) ||
                              (action.kind=="type" && attribute(focus,kAXSelectedTextAttribute) as? String==prior)
                        else {throw Failure("原搜索内容或选区已变化，已停止更换联系人")}
                    }
                    if let command=action.command {
                        guard let pid=observedPID, let key=action.key, online==nil,
                              let binding=observedKeys.first(where:{$0.command==command && $0.key==key && $0.modifiers==action.modifiers}),
                              observedLayout==NavigationKey.layout(),
                              NavigationKey.read(AXUIElementCreateApplication(pid)).contains(binding)
                        else { throw Failure("快捷键已变化，请重新观察") }
                    }
                    if route?.locked==true && action.kind=="key" &&
                        (action.then != nil || (action.modifiers?.contains("cmd")==true && ["tab","`","space"].contains(action.key ?? "")) ||
                         (action.modifiers?.contains("ctrl")==true && ["up","down","left","right"].contains(action.key ?? ""))) {throw Failure("锁屏任务禁止全局切换")}
                    semanticOnly=false
                    if staleTarget(action) {
                        stale = true
                        throw Failure("目标区域已变化，重新定位")
                    }
                    partial = panel.ownership == nil && (["type","drag","key"].contains(action.kind) || !(action.modifiers ?? []).isEmpty)
                    let target: ObservedControl?
                    if let x=action.x, let y=action.y {
                        target=elements.first { $0.at == [x,y] }
                    } else if ["type","key"].contains(action.kind), let focus=observedFocus {
                        target=elements.first { CFEqual($0.node,focus) }
                    } else { target=nil }
                    // The model displacement is relative to the captured pointer, not to
                    // the location at which inference happened to finish.
                    var path:[CGPoint]?
                    if let origin=request.motorOrigin {
                        guard list.count==1, control, online==nil, request.pointerOnly==true,
                              origin.count==2, let at=CGEvent(source:nil)?.location,
                              display.pixel(at)==origin else {
                            stale=true
                            throw Failure("指针位置已变化，重新观察")
                        }
                        if let points=request.motorPath {
                            guard points.count==6, let x=action.x, let y=action.y,
                                  points.last == [x,y], ["move","click","doubleClick","rightClick","scroll"].contains(action.kind)
                            else { throw Failure("动作轨迹不匹配") }
                            path=try points.map { point in
                                guard point.count==2 else {throw Failure("轨迹无效")}
                                return try display.global(point[0],point[1])
                            }
                        }
                    }
                    try await perform(action, display, panel, target:target, motorPath:path, verify: {
                        try self.verify()
                        if ["type","key"].contains(action.kind), let focus=self.observedFocus, let pid=self.observedPID {
                            guard let now=axElement(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute),
                                  CFEqual(focus,now) else {throw Failure("输入过程焦点已变化")}
                        }
                    }, pressControl:{
                        // AXPress may acknowledge a web button without dispatching a DOM click.
                        // Choose the pointer path up front. Never try both.
                        if self.webFrame || request.pointerOnly == true { return false }
                        let pressed=try self.pressControl(action)
                        if !pressed && self.semanticOnly {throw Failure("控件已变化，请重新观察")}
                        return pressed
                    }) {
                        try self.verifySubmission(request,action)
                        if self.staleTarget(action) {
                            stale = true
                            throw Failure("点击前目标已变化，重新定位")
                        }
                    }
                    if let owner=panel.ownership, owner.revision != frameControlRev {
                        throw Failure("用户已接管，请核对现场")
                    }
                    if !["mark","wait","open"].contains(action.kind) {activeInputDisplay=display.id}
                    if action.kind=="type" {
                        typedField=nil
                        if online==nil, request.detailed==true, let text=action.text, text==request.expected,
                           let focus=observedFocus, let window=observedWindow, let rev=frameControlRev,
                           attribute(focus,kAXRoleAttribute) as? String=="AXTextField",
                           attribute(focus,kAXSubroleAttribute) as? String != "AXSecureTextField" {
                            typedField=(focus,window,rev,text)
                        }
                    }
                    partial = false
                    completed += 1
                }
                if live == nil { try await Task.sleep(for: .milliseconds(160)) }
            } catch {
                if request.motorChunk != nil {endMotor(keepSession:stale && InputDispatch.count==0)}
                InputDispatch.cleanup()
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
                    }
                } else if conversation == nil { try await Task.sleep(for: .milliseconds(3200)) }
            }
        } else if !["start","observe"].contains(request.op) { throw Failure("未知请求") }
        // Also fence cleanup after a partial gesture. A stale pre-input frame
        // is never evidence of the effect of this command.
        if request.op == "act", let live {earliestFrame=live.now()}
        if request.op == "act", let owner=panel.ownership, owner.revision != frameControlRev {
            var taken:JSON = ["completed":completed,"takeover":true,"interrupted":"用户已接管，请核对现场"]
            if stale {taken["stale"]=true}
            return taken
        }
        do {
            CommandTiming.current?.observing()
            var result = try await observe(request, panel)
            if request.op == "act" {
                result["completed"] = completed
                result["inputDisplay"]=activeInputDisplay.map{Int($0)}
            }
            if stale { result["stale"] = true }
            if partial { result["partialInput"] = true }
            result["interrupted"] = interruption
            return result
        } catch {
            if request.op != "act" || error.localizedDescription.contains("屏幕已锁定") { throw error }
            var failed:JSON = ["completed": completed, "interrupted": interruption ?? error.localizedDescription,
                               "observeError": error.localizedDescription]
            if stale {failed["stale"]=true}
            if partial {failed["partialInput"]=true}
            return failed
        }
    }
}

@main
struct OpenSkydive {
    @MainActor static func main() {
        UserDefaults.standard.register(defaults:[EdgeGlow.preference:true])
        if CommandLine.arguments.dropFirst().first == "--ide-focus" {
            // Only confirm the caller's expected VS Code title. Never return
            // other windows, document names or a list of installed apps.
            let session=CGSessionCopyCurrentDictionary() as? [String:Any]
            let front=NSWorkspace.shared.frontmostApplication
            guard session?["CGSSessionScreenIsLocked"] as? Bool != true,
                  front?.bundleIdentifier != "com.apple.loginwindow" else {
                reply(["locked":true]); return
            }
            guard let front,front.bundleIdentifier=="com.microsoft.VSCode",
                  AXIsProcessTrusted(),let expected=readLine(),!expected.isEmpty,
                  let win=focusedWindow(front.processIdentifier),
                  attribute(win,kAXTitleAttribute) as? String==expected,
                  !secureInput(front.processIdentifier) else {
                reply(["focused":false]); return
            }
            reply(["focused":true,"layout":NavigationKey.layout()])
            return
        }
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
        #if OPENSKY_TESTS
        if CommandLine.arguments.contains("--self-test") {
            Task { @MainActor in
                do {
                    try selfTest()
                    try await testMotorInput()
                    if !CommandLine.arguments.contains("--fixture") { reply(["ok":true]) }
                    exit(0)
                } catch { reply(["error":error.localizedDescription]); exit(1) }
            }
            RunLoop.main.run()
            return
        }
        #endif
        let app = NSApplication.shared
        if CommandLine.arguments.dropFirst().first == "--screen-ink" {
            app.setActivationPolicy(.accessory)
            let renderer=InkRenderer()
            renderer.start()
            withExtendedLifetime(renderer) { app.run() }
            return
        }
        app.setActivationPolicy(.accessory)
        if CommandLine.arguments.contains("--assistant") {
            let assistant = AssistantHost()
            do { try assistant.start() } catch { exit(1) }
            withExtendedLifetime(assistant) { app.run() }
            return
        }
        signal(SIGPIPE, SIG_IGN)
        let termination = [SIGTERM,SIGINT,SIGHUP].map { number in
            signal(number,SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal:number,queue:.main)
            source.setEventHandler { terminateHelper() }
            source.resume()
            return source
        }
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
