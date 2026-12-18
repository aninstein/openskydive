import AppKit
import SwiftUI

final class FloatingPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

private final class ControlSurface: NSView {
    override var isFlipped: Bool { true }
    override var mouseDownCanMoveWindow: Bool { true }
    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() {
        layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        layer?.borderColor = NSColor.separatorColor.cgColor
    }
}

private final class PanelBody: NSView {
    override var isFlipped: Bool { true }
}

// Only presentation preferences travel between the chat window and the desktop helper.
struct PanelPreferences: Codable {
    var expanded: Bool
    var x, top: CGFloat
    var speed: Int
    var review, recording: Bool
    var fields: JSON {
        ["expanded":expanded,"x":x,"top":top,"speed":speed,"review":review,"recording":recording]
    }
}

@MainActor
final class Controls: NSObject, NSWindowDelegate {
    enum Page: Equatable {
        case launch, settings, correction, question, confirmation, access(PrivacyAccess), result, lesson
    }

    let panel = FloatingPanel(contentRect: .zero, styleMask: [.nonactivatingPanel, .borderless],
                              backing: .buffered, defer: false)
    // Keep the hit target fixed while the three canopy panels and dot move independently.
    private let canopy = NSHostingView(rootView:Logo(size:32))
    var animatingLogo:Bool { canopy.rootView.running }
    let logo = NSButton(), fold = NSButton(), details = NSButton(), speak = NSButton()
    let primary = NSButton(), stop = NSButton()
    let headline = NSTextField(labelWithString: "")
    let status = NSTextField(labelWithString: "")
    private let openDetail = NSButton()
    private let dot = CALayer(), micHalo = CALayer()
    private let scroll = NSScrollView(), body = PanelBody()
    private let heading = NSTextField(labelWithString: "")
    private let explanation = NSTextField(wrappingLabelWithString: "")
    private let divider = NSBox()
    private let secondary = NSButton(), commit = NSButton()
    private let choice = NSPopUpButton()
    let speed = NSSegmentedControl(labels: ["慢", "常速", "快"], trackingMode: .selectOne, target: nil, action: nil)
    let review = NSButton(checkboxWithTitle: "每批确认", target: nil, action: nil)
    let announce = NSButton(checkboxWithTitle:"语音反馈",target:nil,action:nil)
    let edit = NSTextField(), task = NSTextField()
    let originalGoal: String
    private let editable: Bool
    private let controllable: Bool
    private let shortcut: Bool
    private let initialNote: String
    private var voiceAvailable: Bool
    private var recording = false
    private var message = ""
    private var round = 0, step = 0
    private var prompt = ""
    private var response: String?
    private var permissionCallback: (() -> Void)?
    private var result = ""
    private(set) var expanded = false
    private(set) var page: Page?
    private(set) var pending: Page?
    private(set) var started = false
    private var layingOut = false
    private var preferredScreen: NSScreen
    private var finished = false
    private var transientDetail = false
    private var autoExpandedStep: Int?
    var approved = false
    var paused = false
    var generation = 0
    var onPause: (() -> Void)?
    var onResume: ((String) -> Void)?
    var onEnd: (() -> Void)?
    var onHome: (() -> Void)?
    var onCompose: ((String) -> Void)?
    var onPreferences: ((PanelPreferences) -> Void)?
    var pauseChanged: ((Bool) -> Void)?
    var onMicrophone: (() -> Void)?
    var liveCheck: (() throws -> Void)?
    var commandEpoch: Int? {
        didSet {
            if (oldValue == nil) != (commandEpoch == nil) { changedPreferences() }
        }
    }
    private let correction = VoiceInput()
    var feedback: String?
    private(set) var previewing = false
    let pointer=AgentCursor()
    var serviceGlow: EdgeGlow?
    var marker: NSPanel?
    var demoPoint: CGPoint?
    var visibleControls: [CGRect] = []
    var lessonNext=false
    var lastActivity = ProcessInfo.processInfo.systemUptime
    var delay: UInt64 { [280, 90, 25][max(0, speed.selectedSegment)] }
    var preferences: PanelPreferences {
        PanelPreferences(expanded:expanded, x:panel.frame.maxX, top:panel.frame.maxY,
                         speed:speed.selectedSegment, review:review.state == .on, recording:recording)
    }
    var waiting: Bool { pending != nil && pending != .lesson && pending != .launch }
    private var running: Bool { started && !paused && !waiting && !finished }
    private var home: Bool { onCompose != nil }

    init(goal: String, control: Bool, image: Bool, local: Bool, screen: NSScreen, visible: Bool = true,
         online: String? = nil, shortcut: String? = nil, submitted: Bool = false) {
        originalGoal = goal
        preferredScreen = screen
        editable = local || online != nil
        controllable = control
        self.shortcut = shortcut != nil
        voiceAvailable = local && shortcut == nil
        let destination = online ?? (local ? "主屏截图和文字仅供本机模型使用。" :
            "将向调用方及其模型提供主屏文字和控件\(image ? "及整屏截图" : "")。")
        initialNote = shortcut ?? destination + (control ? "允许操作鼠标和键盘。" : "") + "请先隐藏敏感信息并切到目标窗口。"
        super.init()
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.title = appDisplayName
        panel.isReleasedWhenClosed = false
        let surface = ControlSurface()
        surface.wantsLayer = true
        surface.layer?.cornerRadius = 18
        surface.layer?.cornerCurve = .continuous
        surface.layer?.masksToBounds = true
        surface.layer?.borderWidth = 0.7
        panel.contentView = surface
        for (button, action) in [(logo,#selector(openHome)), (fold,#selector(expand)),
                                 (details,#selector(settings)), (speak,#selector(dictate)),
                                 (primary,#selector(toggle)), (stop,#selector(stopNow)),
                                 (openDetail,#selector(revealDetail))] {
            button.isBordered = false
            button.title = ""
            button.imagePosition = .imageOnly
            button.bezelStyle = .regularSquare
            button.target = self
            button.action = action
            button.setButtonType(.momentaryChange)
            button.wantsLayer = true
            button.layer?.cornerRadius = 10
            surface.addSubview(button)
        }
        canopy.sizingOptions = []
        surface.addSubview(canopy, positioned:.below, relativeTo:logo)
        logo.toolTip = "返回 " + appDisplayName
        logo.setAccessibilityLabel("返回 " + appDisplayName)
        icon(stop,"stop.fill","停止任务",.systemRed)
        stop.layer?.backgroundColor = NSColor.systemRed.withAlphaComponent(0.1).cgColor
        primary.layer?.backgroundColor = NSColor.systemBlue.withAlphaComponent(0.12).cgColor
        micHalo.frame = CGRect(x:3,y:3,width:28,height:28)
        micHalo.cornerRadius = 14
        micHalo.backgroundColor = NSColor.systemRed.withAlphaComponent(0.22).cgColor
        micHalo.isHidden = true
        speak.layer?.addSublayer(micHalo)
        dot.frame = CGRect(x:24,y:23,width:6,height:6)
        dot.cornerRadius = 3
        dot.backgroundColor = NSColor.systemOrange.cgColor
        fold.layer?.addSublayer(dot)
        for label in [headline,status,heading] {
            label.maximumNumberOfLines = 1
            label.lineBreakMode = .byTruncatingTail
        }
        headline.font = .systemFont(ofSize:14,weight:.semibold)
        status.font = .systemFont(ofSize:12,weight:.medium)
        heading.font = .systemFont(ofSize:17,weight:.semibold)
        explanation.font = .systemFont(ofSize:13)
        explanation.textColor = .secondaryLabelColor
        explanation.maximumNumberOfLines = 0
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.documentView = body
        divider.boxType = .separator
        for view in [headline,status,divider,scroll,secondary,commit] as [NSView] { surface.addSubview(view) }
        surface.addSubview(openDetail, positioned:.above, relativeTo:status)
        for view in [heading,explanation,task,edit,choice,speed,review,announce] as [NSView] { body.addSubview(view) }
        for button in [secondary,commit] {
            button.bezelStyle = .rounded
            button.controlSize = .large
            button.target = self
        }
        commit.action = #selector(applyPage)
        commit.isBordered = false
        commit.wantsLayer = true
        commit.layer?.cornerRadius = 15
        commit.layer?.backgroundColor = NSColor.systemBlue.cgColor
        commit.contentTintColor = .white
        secondary.action = #selector(alternative)
        speed.selectedSegment = 1
        for button in [speed,review] as [NSControl] {
            button.target = self
            button.action = #selector(changedPreferences)
        }
        review.state = submitted ? .off : .on
        for field in [task,edit] {
            field.maximumNumberOfLines = 1
            field.bezelStyle = .roundedBezel
            field.controlSize = .large
            field.target = self
            field.action = #selector(applyPage)
        }
        task.stringValue = goal
        task.placeholderString = "输入任务，回车运行"
        title(goal.isEmpty ? "新任务" : goal)
        approved = submitted
        message = submitted ? "准备开始" : "等待启动"
        if !submitted { pending = .launch; page = .launch }
        let area = screen.visibleFrame
        layout(right:area.maxX-16,top:area.maxY-16,area:area)
        panel.delegate = self
        guard visible else { return }
        panel.orderFrontRegardless()
        Timer.scheduledTimer(withTimeInterval:1,repeats:true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self else {timer.invalidate();return}
                if !self.paused && !self.waiting && ProcessInfo.processInfo.systemUptime - self.lastActivity > 180 { self.stopNow() }
            }
        }
    }

    private func redacted(_ value:String) -> String {
        value.replacingOccurrences(of:#"(?i)(密码|验证码|密钥|password|token|api[_ -]?key)\s*[:：=是]?\s*\S+"#,
                                               with:"$1 ••••",options:.regularExpression)
    }

    func title(_ value:String) {
        headline.stringValue = redacted(value).components(separatedBy:.newlines).joined(separator:" ")
        headline.toolTip = headline.stringValue
    }

    func apply(_ prefs:PanelPreferences) {
        expanded = prefs.expanded
        speed.selectedSegment = min(2,max(0,prefs.speed))
        review.state = prefs.review ? .on : .off
        let point = CGPoint(x:prefs.x-1,y:prefs.top-1)
        let screen = NSScreen.screens.first { $0.visibleFrame.contains(point) } ?? preferredScreen
        preferredScreen = screen
        layout(right:prefs.x,top:prefs.top,area:screen.visibleFrame)
    }

    @objc func changedPreferences() { onPreferences?(preferences) }

    func windowDidMove(_ notification: Notification) {
        if !layingOut { changedPreferences() }
    }
    func windowDidChangeScreen(_ notification: Notification) {
        if !layingOut, let screen = panel.screen, screen != preferredScreen {
            preferredScreen = screen
            resize()
        }
    }

    func connect(_ prefs:PanelPreferences, live:Bool) {
        apply(prefs)
        onHome = { reply(["event":"panel","mode":"home"]) }
        onPreferences = { [weak self] preferences in
            guard let self else {return}
            reply(["event":"panel","mode":"state","panel":preferences.fields,
                   "paused":self.paused,"question":self.pending == .question,"waiting":self.waiting || self.finished ||
                     self.pending == .lesson || (live && self.commandEpoch == nil)])
        }
        if !live {
            voiceAvailable = true
            onMicrophone = { reply(["event":"panel","mode":"microphone"]) }
            setRecording(prefs.recording)
        }
        resize()
        changedPreferences()
    }

    func receive(_ action:String, note:String?) {
        switch action {
        case "show": panel.orderFrontRegardless()
        case "hide": panel.orderOut(nil)
        case "recording","muted":
            if liveCheck == nil { setRecording(action == "recording") }
        case "pause" where started && !paused && !finished: toggle()
        case "resume" where paused: toggle()
        case "answer" where pending == .question:
            guard let note, !note.isEmpty else {return}
            if choice.numberOfItems > 0 {
                guard choice.itemTitles.contains(note) else {return}
                choice.selectItem(withTitle:note)
            } else { edit.stringValue = note }
            present(.question)
            applyPage()
        default: break
        }
    }

    func configureLive() {
        voiceAvailable = true
        setRecording(true)
        title("实时协作")
        announce.state = .off
        announce.toolTip = "用系统声音朗读看屏答案和执行结果，建议佩戴耳机"
        resize()
    }

    func cancelPreview() {
        if previewing { previewing = false; resolve(.confirmation) }
    }

    func pauseLive() {
        guard !paused else {return}
        cancelPreview()
        pauseForCorrection()
    }

    private func icon(_ button:NSButton,_ name:String,_ label:String,_ tint:NSColor = .labelColor) {
        let symbol = NSImage(systemSymbolName:name,accessibilityDescription:label)
        button.image = symbol?.withSymbolConfiguration(.init(pointSize:15,weight:.semibold))
        button.contentTintColor = tint
        button.setAccessibilityLabel(label)
        button.toolTip = label
    }

    private func updateButtons() {
        serviceGlow?.update(enabled:UserDefaults.standard.bool(forKey:EdgeGlow.preference),busy:running)
        if animatingLogo != running { canopy.rootView = Logo(size:32,running:running) }
        let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        logo.layer?.backgroundColor = running && reduced ? NSColor.systemBlue.withAlphaComponent(0.12).cgColor : nil
        let open = showingDetail
        icon(fold,open ? "chevron.up" : "chevron.down",open ? "收起" : "展开详情",.secondaryLabelColor)
        dot.isHidden = pending == nil || showingDetail
        icon(details,"slider.horizontal.3","调节",page == .settings ? .systemBlue : .labelColor)
        icon(speak,recording ? "circle.fill" : "mic.fill",recording ? "停止收音" :
             (onMicrophone == nil ? "语音纠正" : "开启收音"), recording ? .systemRed : .labelColor)
        speak.isEnabled = voiceAvailable && approved && !(paused && liveCheck != nil)
        stop.isHidden = !started || finished
        icon(primary,started && !paused && !finished ? "pause.fill" : "play.fill",
             !started || finished ? "运行" : paused ? "继续" : "暂停",.systemBlue)
        primary.isEnabled = !finished
    }

    func setRecording(_ active:Bool) {
        guard recording != active else {return}
        recording = active
        updateButtons()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        micHalo.isHidden = !active
        micHalo.removeAllAnimations()
        if active && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            let pulse = CABasicAnimation(keyPath:"transform.scale")
            pulse.fromValue = 0.62
            pulse.toValue = 1.08
            pulse.duration = 0.42
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.timingFunction = CAMediaTimingFunction(name:.easeInEaseOut)
            micHalo.add(pulse,forKey:"recordingPulse")
        }
        CATransaction.commit()
    }

    private var showingDetail: Bool { expanded || page != nil || collapsedRequest || transientDetail }
    private var collapsedRequest = false
    private func updateStatus() {
        let prefix = [round > 0 ? "第 \(round) 轮" : "",step > 0 ? "第 \(step) 步" : ""].filter{!$0.isEmpty}
        var text = message
        if pending != nil && page == nil { text = "有待处理内容 · 点击查看" }
        else if paused { text = "已暂停 · 点击修改指令" }
        else if let pending {
            switch pending {
            case .question: text = "等待补充信息"
            case .confirmation: text = "等待确认操作"
            case .access: text = "等待授权"
            case .lesson: text = "等待你操作"
            default: break
            }
        }
        status.stringValue = (prefix + [text.components(separatedBy:.newlines).joined(separator:" · ")]).joined(separator:" · ")
        status.textColor = waiting ? .systemOrange : .secondaryLabelColor
        status.toolTip = status.stringValue
        openDetail.toolTip = "查看详情"
        openDetail.setAccessibilityLabel("查看详情")
    }

    static func size(in area:NSRect, detail:Bool, dynamic:Bool) -> NSSize {
        let height = min(area.height, max(340,(area.height * 2 / 3).rounded()))
        let width = min(area.width, dynamic ? max(282,(height * 9 / 16).rounded()) : 336)
        return NSSize(width:width,height:dynamic ? height : (detail ? 104 : 80))
    }

    private func layout(right:CGFloat, top:CGFloat, area:NSRect) {
        layingOut = true
        defer { layingOut = false }
        var size = Self.size(in:area,detail:showingDetail,dynamic:page != nil)
        // Keep previews at phone size. Small forms only need enough room for their controls.
        if let page, page != .result {
            let target:CGFloat
            switch page {
            case .settings: target = liveCheck == nil ? 360 : 394
            case .launch: target = home ? 340 : (shortcut ? 310 : 460)
            case .correction,.lesson: target = 348
            case .access: target = 400
            case .question: target = 374 + CGFloat(prompt.count / 22) * 20
            default: target = 320 + CGFloat(prompt.count / 22) * 20
            }
            size.height = min(size.height,target)
        }
        let w = size.width, h = size.height
        panel.setFrame(NSRect(x:max(area.minX,min(area.maxX,right)-w),y:max(area.minY,min(area.maxY,top)-h),
                              width:w,height:h),display:true)
        updateButtons()
        updateStatus()
        logo.frame = NSRect(x:10,y:7,width:34,height:34)
        canopy.frame = logo.frame.insetBy(dx:1,dy:1)
        fold.frame = NSRect(x:46,y:7,width:32,height:34)
        for (i,button) in [details,speak,primary,stop].enumerated() {
            button.frame = NSRect(x:w-158+CGFloat(i)*38,y:7,width:34,height:34)
        }
        headline.frame = NSRect(x:16,y:48,width:w-32,height:22)
        status.frame = NSRect(x:16,y:74,width:w-32,height:20)
        openDetail.frame = status.frame
        status.isHidden = !showingDetail
        openDetail.isHidden = status.isHidden || page != nil
        for v in [scroll,divider,commit,secondary] as [NSView] { v.isHidden = page == nil }
        for v in body.subviews { v.isHidden = true }
        guard let page else { return }
        divider.frame = NSRect(x:16,y:104,width:w-32,height:1)
        scroll.frame = NSRect(x:0,y:110,width:w,height:h-170)
        var y:CGFloat = 12
        func add(_ v:NSView,_ height:CGFloat) {
            v.isHidden = false
            v.frame = NSRect(x:16,y:y,width:w-32,height:height)
            y += height + 12
        }
        var info = "", action = "完成", other = "收起"
        switch page {
        case .launch:
            heading.stringValue = home ? "发起任务" : "准备执行"
            info = home ? "描述你想完成的事，也可以回到主窗口继续聊天。" : initialNote
            action = "运行"
            other = home ? "收起" : "取消任务"
        case .settings:
            heading.stringValue = "执行调节"
            info = "操作速度"
        case .correction:
            heading.stringValue = "修改指令"
            info = editable ? "留空可按原目标继续。恢复时会重新查看当前页面。" : "补充指令将返回主 Agent。请勿填写敏感信息。"
            action = "继续任务"
        case .question:
            heading.stringValue = editable ? "补充信息" : "主 Agent 提问 · 回复将发送给调用方"
            info = prompt + "\n\n请勿填写密码、验证码或密钥。"
            action = paused ? "保存" : "提交并继续"
        case .confirmation:
            heading.stringValue = "确认接下来的操作"
            info = prompt
            action = paused ? "保存确认" : "确认执行"
            other = "取消任务"
        case .access(let access):
            heading.stringValue = "需要" + access.label + "权限"
            info = access.explanation + "\n\n请在系统设置中允许 \(appDisplayName)，然后重新检查。如系统要求，请退出并重新打开应用。"
            action = "重新检查"
            other = "系统设置 ↗"
        case .lesson:
            heading.stringValue = "跟着指引操作"
            info = prompt
            action = "下一步"
        case .result:
            heading.stringValue = "任务详情"
            info = result.isEmpty ? message : result
            other = "主窗口"
        }
        add(heading,25)
        explanation.stringValue = info
        explanation.preferredMaxLayoutWidth = w-32
        let fit = explanation.cell?.cellSize(forBounds:NSRect(x:0,y:0,width:w-32,height:10000)).height ?? 40
        add(explanation,max(22,ceil(fit)+4))
        if page == .launch && (editable || home) { add(task,34) }
        if page == .correction || page == .question {
            edit.placeholderString = page == .question ? "输入补充信息" : "输入新的指令"
            if page == .question && choice.numberOfItems > 0 { add(choice,32) }
            else { add(edit,34) }
        }
        if page == .settings || (page == .launch && !home && !shortcut) {
            add(speed,28)
            if controllable { add(review,24) }
            if liveCheck != nil { add(announce,24) }
        }
        body.frame = NSRect(x:0,y:0,width:w,height:max(y,scroll.contentSize.height))
        commit.attributedTitle = NSAttributedString(string:action,attributes:[
            .foregroundColor:NSColor.white,.font:NSFont.systemFont(ofSize:13,weight:.medium)])
        commit.setAccessibilityLabel(action)
        secondary.setAccessibilityLabel(other)
        secondary.title = other
        commit.frame = NSRect(x:w-146,y:h-47,width:130,height:30)
        secondary.frame = NSRect(x:10,y:h-49,width:122,height:34)
        secondary.isHidden = page == .settings
    }

    func resize() {
        let area = (panel.screen ?? preferredScreen).visibleFrame
        layout(right:panel.frame.maxX,top:panel.frame.maxY,area:area)
    }

    func moveAside(_ point: CGPoint) {
        guard covers(point),let area=NSScreen.screens.first?.visibleFrame else{return}
        let x = panel.frame.midX > area.midX ? area.minX + 16 : area.maxX - panel.frame.width - 16
        panel.setFrameTopLeftPoint(NSPoint(x:x,y:panel.frame.maxY))
    }

    private func present(_ next:Page?, required:Bool = false) {
        if required {
            pending = next
            if waiting { pauseChanged?(true) }
        }
        page = next
        transientDetail = false
        collapsedRequest = false
        lastActivity = ProcessInfo.processInfo.systemUptime
        panel.resignKey()
        resize()
        scroll.contentView.scroll(to:.zero)
        if required && onPreferences != nil { panel.orderFrontRegardless() }
        changedPreferences()
    }

    private func resolve(_ request:Page) {
        guard pending == request else { return }
        let wasWaiting = waiting
        pending = nil
        present(nil)
        if wasWaiting && !paused { pauseChanged?(false) }
    }

    @objc func openHome() {
        if let onHome { onHome(); return }
        if let identifier = Bundle.main.bundleIdentifier {
            DistributedNotificationCenter.default().postNotificationName(
                Notification.Name(identifier+".show"),object:nil,userInfo:nil,deliverImmediately:true)
        }
    }

    @objc func expand() {
        lastActivity = ProcessInfo.processInfo.systemUptime
        if transientDetail && page == nil {
            transientDetail = false
            expanded = false
        } else if page != nil {
            present(nil)
            collapsedRequest = pending != nil
        } else if collapsedRequest {
            collapsedRequest = false
            expanded = false
        } else { expanded.toggle() }
        resize()
        changedPreferences()
    }

    @objc func revealDetail() {
        present(pending ?? (paused ? .correction : .result))
    }

    @objc func settings() {
        present(page == .settings ? pending : .settings)
    }

    @objc private func alternative() {
        switch page {
        case .access(let access): access.openSettings()
        case .launch where !home, .confirmation: stopNow()
        case .result: openHome()
        default: expand()
        }
    }

    @objc func applyPage() {
        switch page {
        case .launch:
            let value = task.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
            guard !value.isEmpty && value.utf16.count <= 1500 else {
                panel.makeKey()
                panel.makeFirstResponder(task)
                return
            }
            if let onCompose {
                present(nil)
                task.stringValue = ""
                onCompose(value)
                return
            }
            if editable && value != originalGoal { feedback = value }
            title(value)
            approved = true
            resolve(.launch)
            startRunning()
        case .correction: submit()
        case .question:
            let value = (choice.titleOfSelectedItem ?? edit.stringValue).trimmingCharacters(in:.whitespacesAndNewlines)
            guard !value.isEmpty, value.utf16.count<=500 else { NSSound.beep(); return }
            response = value
            edit.stringValue = ""
            resolve(.question)
        case .confirmation: cancelPreview()
        case .access(let access):
            guard access.state == "allowed" else {
                status.stringValue = "尚未授权 · 请检查系统设置"
                return
            }
            let callback = permissionCallback
            permissionCallback = nil
            resolve(.access(access))
            callback?()
        case .lesson: lessonNext = true; resolve(.lesson)
        case .settings: present(pending)
        default: present(nil)
        }
    }

    func startRunning() {
        guard approved, !started else {return}
        started = true
        show("正在查看屏幕…")
        resize()
    }

    private func pauseForCorrection() {
        clearAnnotation()
        pointer.hide()
        paused = true
        generation += 1
        pauseChanged?(true)
        onPause?()
        changedPreferences()
        if pending == nil { present(.correction) } else { resize() }
    }

    @objc func toggle() {
        lastActivity = ProcessInfo.processInfo.systemUptime
        if home || !approved {
            if page == .launch { applyPage() } else { present(pending ?? .launch) }
        } else if !started { startRunning() }
        else if !paused { pauseForCorrection() }
        else { submit() }
    }

    @objc func submit() {
        guard paused else { return }
        correction.cancel()
        lastActivity = ProcessInfo.processInfo.systemUptime
        let note = pending == .question ? "" : String(edit.stringValue.prefix(500)).trimmingCharacters(in:.whitespacesAndNewlines)
        feedback = note.isEmpty ? nil : note
        if let feedback { title(feedback) }
        if pending != .question { edit.stringValue = "" }
        paused = false
        changedPreferences()
        if !waiting { pauseChanged?(false) }
        if page == .correction { present(nil) } else { resize() }
        show("已继续 · 等待最新画面")
        if let onResume {
            feedback = nil
            onResume(note)
        }
    }

    @objc func dictate() {
        guard speak.isEnabled else {return}
        lastActivity = ProcessInfo.processInfo.systemUptime
        if let onMicrophone {onMicrophone();return}
        if correction.active { correction.cancel(); return }
        correction.changed = { [weak self] text,error in
            guard let self else {return}
            self.setRecording(self.correction.active)
            if !error.isEmpty {
                self.show(error)
                self.present(.result)
            } else if let text {
                self.speak.toolTip = "停止收音 · "+text
            }
        }
        correction.submit = { [weak self] intent in
            guard let self else {return}
            switch intent {
            case .stop: self.stopNow()
            case let .task(text,_):
                if self.pending == .question {
                    self.edit.stringValue = text
                    self.present(.question)
                } else if self.pending == nil {
                    if !self.paused {self.pauseForCorrection()}
                    self.edit.stringValue = text
                    self.submit()
                }
            default: break
            }
        }
        correction.toggle()
    }

    @objc func stopNow() {
        correction.cancel()
        clearAnnotation()
        pointer.hide()
        if let onEnd {
            onEnd()
            panel.orderOut(nil)
            return
        }
        terminateHelper()
    }

    func show(_ message: String) {
        self.message = redacted(message)
        updateStatus()
        if page == .result { explanation.stringValue = result.isEmpty ? self.message : result }
    }

    func activity(_ note:String, completed:Int, round:Int?, final:Bool) {
        if let round { self.round = round }
        step = completed + (final ? 0 : 1)
        finished = final
        show(note)
        let previous = transientDetail
        if final || step != autoExpandedStep { transientDetail = false }
        if !final && !expanded && page == nil && step != autoExpandedStep &&
            (note.contains("检测到重复") || note.contains("目标不明确") || note.contains("连续等待没有进展")) {
            autoExpandedStep = step
            transientDetail = true
        }
        if previous != transientDetail || final { resize() }
        if final { changedPreferences() }
    }

    func setIdle(_ name:String, detail:String, preview:String = "") {
        title(name)
        let changed = result != redacted(preview)
        result = redacted(preview)
        show(detail)
        if changed && page == .result { resize() }
    }

    func lesson(_ text:String?) {
        if let text {
            prompt = text
            present(.lesson,required:true)
        } else { resolve(.lesson) }
    }

    func requestAccess(_ access:PrivacyAccess, then callback:(() -> Void)? = nil) {
        guard access.state != "allowed" else { callback?(); return }
        permissionCallback = callback
        present(.access(access),required:true)
        Task { [weak self] in
            await access.prompt()
            while let self, self.pending == .access(access) {
                if access.state == "allowed" {
                    self.permissionCallback = nil
                    self.resolve(.access(access))
                    callback?()
                    return
                }
                try? await Task.sleep(for:.milliseconds(700))
            }
        }
    }

    func requireAccess(_ access:PrivacyAccess) async throws {
        guard access.state != "allowed" else {return}
        requestAccess(access)
        defer { resolve(.access(access)) }
        while pending == .access(access) { try await Task.sleep(for:.milliseconds(100)) }
        try await waitUntilResumed()
        guard access.state == "allowed" else {throw Failure("未获得"+access.label+"权限")}
    }

    func ask(_ question:String, options:[String]) async throws -> String {
        guard pending == nil, !question.isEmpty, question.count<=240, options.count<=8,
              options.allSatisfy({!$0.isEmpty && $0.count<=100}) else {throw Failure("无效的补充信息请求")}
        prompt = question
        response = nil
        edit.stringValue = ""
        choice.removeAllItems()
        choice.addItems(withTitles:options)
        if !options.isEmpty { choice.selectItem(at:-1) }
        present(.question,required:true)
        defer { resolve(.question); response = nil; choice.removeAllItems() }
        while pending == .question { try await Task.sleep(for:.milliseconds(50)) }
        try await waitUntilResumed()
        guard let response else {throw Failure("未填写补充信息")}
        return response
    }

    func waitUntilResumed() async throws {
        while paused { try await Task.sleep(for:.milliseconds(50)) }
    }

    func check() async throws {
        try await waitUntilResumed()
        try liveCheck?()
        if feedback != nil { throw Failure("用户已接管，请重新观察") }
    }

    func confirm(_ summary: String) async throws {
        guard review.state == .on else { return }
        guard summary.count <= 400 && summary.components(separatedBy:.newlines).count <= 10 else {
            throw Failure("确认内容过长，请拆分动作")
        }
        prompt = redacted(summary)
        previewing = true
        present(.confirmation,required:true)
        defer { cancelPreview() }
        while previewing { try await Task.sleep(for: .milliseconds(50)) }
        try await check()
    }

    func covers(_ point: CGPoint) -> Bool {
        panel.frame.contains(CGPoint(x: point.x, y: CGDisplayBounds(CGMainDisplayID()).height - point.y))
    }
}
