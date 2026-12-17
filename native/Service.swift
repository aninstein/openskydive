import AppKit

struct Request: Decodable {
    let op: String
    let permission: String?
    let routine: String?
    let submitted: Bool?
    let step, limit: Int?
    let engine, note: String?
    let profile: ProfileInput?
    let remote: OnlineReference?
    let instructions, prompt, jpeg: String?
    let mode, goal, frame: String?
    let image, ocr, local: Bool?
    let actions: [Action]?
}

func reply(_ result: JSON) {
    var data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("{\"error\":\"invalid result\"}".utf8)
    data.append(10)
    FileHandle.standardOutput.write(data)
}

@MainActor
final class Service {
    private var bar: Controls?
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
    private var issued: TimeInterval = 0

    func receive() {
        DispatchQueue.global().async {
            guard let line = readLine() else {
                DispatchQueue.main.async { terminateHelper() }
                return
            }
            Task { @MainActor in
                do {
                    let req = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
                    reply(try await self.handle(req))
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
        // A direct submission from the embedded or standalone UI starts after a countdown.
        let submitted = request.submitted == true && (shortcut != nil || request.local == true || online != nil)
        let panel = Controls(goal: request.local == true || online != nil ? goal : String(goal.prefix(90)),
            control:control, image:images, local:request.local == true, screen:screen, visible:true,
            online:destination, shortcut:shortcut, submitted:submitted)
        bar = panel
        while !panel.approved { try await Task.sleep(for: .milliseconds(50)) }
        if shortcut != nil {return}
        if submitted {
            for second in (1...3).reversed() {
                while panel.paused {try await Task.sleep(for:.milliseconds(100))}
                panel.show("请切到目标窗口 · \(second) 秒后自动开始 · 双按 Esc 停止")
                try await Task.sleep(for:.seconds(1))
            }
            while panel.paused {try await Task.sleep(for:.milliseconds(100))}
        }
        planning = request.local == true || online != nil
        try requireDesktop()
        if planning && control { applications = requestedApplications(panel.feedback ?? goal) }
        if control {
            await PrivacyAccess.accessibility.prompt()
            if !AXIsProcessTrusted() { throw Failure("打开降落伞 → 权限检查，允许辅助功能后重试。") }
        }
        if images || request.ocr != false || !AXIsProcessTrusted() { await PrivacyAccess.screen.prompt() }
        if !AXIsProcessTrusted() && !CGPreflightScreenCaptureAccess() {
            throw Failure("请在隐私与安全性中授权屏幕录制或辅助功能，再重新开始")
        }
    }

    private func verify() throws {
        try requireDesktop()
        guard display.id == CGMainDisplayID(), display.bounds == CGDisplayBounds(display.id),
              let pid = observedPID, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              ProcessInfo.processInfo.systemUptime - issued < 90 else { throw Failure("画面已过期或前台应用已变，请重新观察") }
        if control {
            guard !isWeChat(NSWorkspace.shared.frontmostApplication?.bundleIdentifier) else {throw Failure("请手动操作微信")}
            guard AXIsProcessTrusted(), !secureInput(pid) else { throw Failure("辅助功能不可用或当前是密码输入框，请手动处理") }
            if let old = observedWindow {
                guard let current = focusedWindow(pid), CFEqual(old, current) else { throw Failure("焦点窗口已变化，请重新观察") }
            }
        }
    }

    private func observe(_ request: Request, _ panel: Controls) async throws -> JSON {
        frame = nil
        while panel.paused { try await Task.sleep(for: .milliseconds(50)) }
        try requireDesktop()
        guard let app = NSWorkspace.shared.frontmostApplication,
              display.id == CGMainDisplayID(), display.bounds == CGDisplayBounds(display.id)
        else { throw Failure("屏幕已变化，请结束并重新开始") }
        guard !isWeChat(app.bundleIdentifier) else { throw Failure("请手动操作微信") }
        panel.show("查看中 · \(app.localizedName ?? "")")
        let pid = app.processIdentifier
        let ax = AXIsProcessTrusted()
        if ax && secureInput(pid) { throw Failure("请手动完成密码输入，再重新观察") }
        let win = ax ? focusedWindow(pid) : nil
        var result: JSON = ["app": app.localizedName ?? "", "width": display.width, "height": display.height,
                            "mode": control ? "control" : "guide", "accessibility": ax,
                            "screenRecording": CGPreflightScreenCaptureAccess()]
        if let win {
            result["controls"] = await Task.detached { [display] in controls(win, display) }.value
        }
        let wantImage = images && request.image == true
        if CGPreflightScreenCaptureAccess() && (request.ocr != false || wantImage) {
            do {
                let image = try await display.capture()
                if wantImage {
                    let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.78])
                    result["jpeg"] = jpeg?.base64EncodedString()
                }
                if request.ocr != false {
                    result["ocr"] = try await Task.detached { [display] in try display.recognize(image) }.value
                }
            } catch { result["captureError"] = error.localizedDescription }
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { throw Failure("正在切换应用，请重新观察") }
        if let note = panel.feedback {
            if !note.isEmpty && planning && control {applications = requestedApplications(note)}
            result["userCorrection"] = note
            panel.feedback = nil
        }
        if !applications.isEmpty { result["applications"] = applications }
        result["bundle"] = app.bundleIdentifier
        let token = UUID().uuidString
        frame = token
        issued = ProcessInfo.processInfo.systemUptime
        observedPID = pid
        observedWindow = win
        result["frame"] = token
        panel.show("\(app.localizedName ?? "") · 正在规划下一步")
        return result
    }

    func handle(_ request: Request) async throws -> JSON {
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
            try await begin(request,shortcut:routine.summary())
            return try await routine.run(bar!)
        }
        if request.op == "listen" { return await listenOnce() }
        if request.op == "chat" {
            guard let ref = request.remote, let profile = try OnlineProfile.read(ref.provider),
                  profile.reference == ref, let system = request.instructions, let prompt = request.prompt,
                  prompt.utf8.count <= 65536 else { throw Failure("请重新选择在线配置") }
            return ["content":try await profile.complete(system:system,prompt:prompt)]
        }
        if let profile = request.profile { return try await profile.handle(request.op) }
        if request.op == "start" { try await begin(request) }
        guard let panel = bar, panel.approved else { throw Failure("请先开始会话") }
        panel.lastActivity = ProcessInfo.processInfo.systemUptime
        if request.op == "activity" {
            guard let step=request.step,let limit=request.limit,(1...24).contains(limit),(0...limit).contains(step),
                  let note=request.note,let engine=request.engine else {throw Failure("无效的任务进度")}
            try requireDesktop()
            panel.progress(step,limit,String(engine.prefix(36)),String(note.prefix(160)))
            return [:]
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
        if request.op == "act" {
            guard let frame, request.frame == frame, let list = request.actions, (1...8).contains(list.count)
            else { throw Failure("请使用最新的 frame 及 1–8 个动作") }
            self.frame = nil
            for action in list { try action.validate(display, control: control) }
            do {
                try await panel.check()
                try verify()
                if list.contains(where: { !["mark","wait"].contains($0.kind) }) {
                    try await panel.confirm(list.map(\.summary).joined(separator: "  →  "))
                }
                for action in list {
                    try await perform(action, display, panel, verify: verify)
                    completed += 1
                }
                try await Task.sleep(for: .milliseconds(160))
            } catch { interruption = error.localizedDescription }
            if list.last?.kind == "mark" && interruption == nil {
                try await Task.sleep(for: .milliseconds(3200))
            }
        } else if !["start","observe"].contains(request.op) { throw Failure("未知请求") }
        do {
            var result = try await observe(request, panel)
            if request.op == "act" { result["completed"] = completed }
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
        if CommandLine.arguments.contains("--doctor") {
            reply(["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess(),
                   "macOS": ProcessInfo.processInfo.operatingSystemVersionString])
            return
        }
        if CommandLine.arguments.contains("--self-test") {
            do { try selfTest(); if !CommandLine.arguments.contains("--fixture") { reply(["ok":true]) } }
            catch { reply(["error":error.localizedDescription]); exit(1) }
            return
        }
        let app = NSApplication.shared
        app.setActivationPolicy(isPersonalApp ? .regular : .accessory)
        if isPersonalApp || CommandLine.arguments.contains("--assistant") {
            let worker: Process?
            do { worker = isPersonalApp ? try startWorker() : nil }
            catch {
                let alert = NSAlert(error:error)
                alert.runModal()
                return
            }
            let assistant = AssistantHost()
            do { try assistant.start() } catch { exit(1) }
            withExtendedLifetime((assistant,worker)) { app.run() }
            return
        }
        signal(SIGTERM, SIG_IGN)
        let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        termination.setEventHandler { terminateHelper() }
        termination.resume()
        let service = Service()
        service.receive()
        withExtendedLifetime(termination) { app.run() }
    }
}
