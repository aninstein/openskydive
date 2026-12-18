import AppKit

final class FloatingPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

private final class ControlStack: NSStackView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func updateLayer() {
        super.updateLayer()
        layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    }
    override var wantsUpdateLayer: Bool { true }
}

@MainActor
final class Controls: NSObject {
    let panel = FloatingPanel(contentRect: .zero, styleMask: [.nonactivatingPanel, .borderless],
                              backing: .buffered, defer: false)
    let headline = NSTextField(labelWithString: "")
    let phase = NSTextField(labelWithString: "")
    let meter = NSProgressIndicator()
    let details = NSButton()
    var extras: NSStackView?
    let status = NSTextField(labelWithString: "")
    let primary = NSButton()
    let speed = NSSegmentedControl(labels: ["慢", "常速", "快"], trackingMode: .selectOne, target: nil, action: nil)
    let review = NSButton(checkboxWithTitle: "每批确认", target: nil, action: nil)
    let edit = NSTextField()
    let task = NSTextField()
    let originalGoal: String
    var approved = false
    var paused = false
    var generation = 0
    var onPause: (() -> Void)?
    var onResume: ((String) -> Void)?
    var onEnd: (() -> Void)?
    var liveCheck: (() throws -> Void)?
    var commandEpoch: Int?
    let announce = NSButton(checkboxWithTitle:"语音反馈",target:nil,action:nil)
    func configureLive() {
        enableInteraction(control:true)
        speak.isHidden = true
        headline.stringValue = "实时协作 · 本机收音与看屏"
        phase.stringValue = "正在听 · 本机视觉"
        announce.state = .off
        announce.toolTip = "本机分段朗读看屏回答和执行反馈，建议佩戴耳机"
        review.title = "确认"
        speed.setLabel("常",forSegment:1)
        extras?.insertArrangedSubview(announce,at:2)
        status.toolTip = "说出新目标可打断。暂停会关闭麦克风和看屏。"
    }
    func cancelPreview() {
        if previewing { previewing=false; primary.title="暂停" }
    }
    func pauseLive() {
        guard !paused else { return }
        cancelPreview()
        pauseForCorrection(focus:false)
    }
    private let speak = NSButton()
    private let correction = VoiceInput()
    private var arbiter = InputArbiter(tolerance: .assistive)
    private var takeoverMonitor: Any?
    var feedback: String?
    var previewing = false
    var lastEscape: TimeInterval = -1
    let pointer=AgentCursor()
    var marker: NSPanel?
    var demoPoint: CGPoint?
    var visibleControls: [CGRect] = []
    var coaching=false, lessonNext=false
    var monitor: Any?
    var lastActivity = ProcessInfo.processInfo.systemUptime
    var delay: UInt64 { [280, 90, 25][max(0, speed.selectedSegment)] }

    init(goal: String, control: Bool, image: Bool, local: Bool, screen: NSScreen, visible: Bool = true, online: String? = nil, shortcut: String? = nil, submitted: Bool = false) {
        originalGoal = goal
        super.init()
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let title = NSTextField(labelWithString: control ? "OpenSkydive   ·   操作桌面" : "OpenSkydive   ·   仅指引")
        title.font = .systemFont(ofSize: 14, weight: .semibold)
        let stop = NSButton(title: "停止", target: self, action: #selector(stopNow))
        stop.hasDestructiveAction = true
        primary.title = "开始"
        primary.target = self
        primary.action = #selector(toggle)
        speed.selectedSegment = 1
        review.state = .on
        review.isHidden = !control
        headline.font = .systemFont(ofSize:14,weight:.semibold)
        headline.maximumNumberOfLines = 2
        headline.preferredMaxLayoutWidth = 360
        headline.lineBreakMode = .byWordWrapping
        headline.stringValue = goal
        headline.toolTip = goal
        headline.isHidden = !submitted
        phase.stringValue = shortcut != nil ? "快捷工具" : (control ? "视觉规划" : "仅指引")
        phase.font = .monospacedDigitSystemFont(ofSize:11,weight:.medium)
        phase.textColor = .secondaryLabelColor
        phase.setContentCompressionResistancePriority(.defaultLow, for:.horizontal)
        phase.lineBreakMode = .byTruncatingTail
        meter.isIndeterminate = false
        meter.controlSize = .small
        meter.style = .bar
        meter.isHidden = !submitted || shortcut != nil
        details.image = NSImage(systemSymbolName:"slider.horizontal.3",accessibilityDescription:"执行设置")
        details.target = self
        details.action = #selector(expand)
        details.isBordered = false
        details.isHidden = !submitted || shortcut != nil
        let logo = NSImageView(image:Brand.menu)
        logo.contentTintColor = .systemBlue
        speak.image = NSImage(systemSymbolName:"mic.fill", accessibilityDescription:"语音纠正")
        speak.toolTip = "暂停并在本机听写新指令"
        speak.isBordered = false
        speak.isHidden = true
        speak.target = self
        speak.action = #selector(dictate)
        let row = NSStackView(views: [logo, submitted ? phase : title, NSView(), speak, details, primary, stop])
        let options = NSStackView(views: [speed, review, NSView(), NSTextField(labelWithString: "双按 Esc 停止")])
        status.maximumNumberOfLines = 0
        status.lineBreakMode = .byWordWrapping
        status.font = .systemFont(ofSize: 12)
        let destination = online ?? (local ? "主屏截图和文字仅供本机模型使用，DSH 只收到执行状态。" :
            "将向 DSH 会话及模型提供主屏文字和控件\(image ? "及整屏截图" : "")。")
        status.stringValue = "任务  \(goal)\n\(destination)\(control ? "允许操作鼠标和键盘。" : "")请先隐藏敏感信息并切到目标窗口。"
        task.stringValue = goal
        task.placeholderString = "输入任务，或在此使用 macOS 听写"
        task.isHidden = !local && online == nil
        task.maximumNumberOfLines = 1
        task.lineBreakMode = .byTruncatingTail
        task.target = self
        task.action = #selector(toggle)
        edit.placeholderString = "输入或用系统听写修改指令，回车继续"
        edit.target = self
        edit.action = #selector(submit)
        edit.isHidden = true
        if local || online != nil {
            status.stringValue = destination + (control ? "允许操作鼠标和键盘。" : "") + "请切到目标窗口再开始。"
        }
        if let shortcut {
            status.stringValue = shortcut + "\n点「开始」执行此操作，无需切换窗口。"
            options.isHidden = true
        }
        if submitted {
            approved = true
            review.state = .off
            task.isHidden = true
            primary.title = "暂停"
            status.stringValue = shortcut ?? "请切换到目标窗口，3 秒后自动开始。"
        }
        if submitted {options.isHidden = true}
        extras = options
        primary.isHidden = submitted && shortcut != nil
        let stack = ControlStack(views: [row, headline, task, status, meter, options, edit])
        stack.wantsLayer = true
        stack.layer?.cornerRadius = 16
        stack.layer?.cornerCurve = .continuous
        stack.layer?.masksToBounds = true
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.edgeInsets = NSEdgeInsets(top: 14, left: 16, bottom: 14, right: 16)
        for view in [row, headline, task, status, meter, options, edit] as [NSView] {
            view.widthAnchor.constraint(equalToConstant: 360).isActive = true
        }
        panel.title = "OpenSkydive"
        panel.isReleasedWhenClosed = false
        panel.contentView = stack
        panel.setContentSize(stack.fittingSize)
        let area = screen.visibleFrame
        panel.setFrameTopLeftPoint(NSPoint(x: area.maxX - panel.frame.width - 16, y: area.maxY - 16))
        if !visible { return }
        panel.orderFrontRegardless()
        monitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] e in self?.escape(e) }
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in self?.escape(e); return e }
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                if let self, ProcessInfo.processInfo.systemUptime - self.lastActivity > 180 { self.stopNow() }
            }
        }
    }

    func enableInteraction(control: Bool) {
        speak.isHidden = false
        guard control else { return }
        takeoverMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.mouseMoved,.leftMouseDown,.rightMouseDown,.otherMouseDown,
                       .leftMouseDragged,.rightMouseDragged,.scrollWheel,.keyDown]
        ) { [weak self] event in
            guard let self, !self.paused, !self.previewing, !self.coaching, let cg = event.cgEvent else { return }
            if self.liveCheck != nil && self.commandEpoch == nil {
                // Normal navigation is expected while the agent only watches.
                return
            }
            let kind: ObservedInput.Kind
            switch event.type {
            case .keyDown: kind = .keyDown
            case .mouseMoved: kind = .mouseMove
            case .leftMouseDragged,.rightMouseDragged: kind = .mouseDrag
            case .scrollWheel: kind = .scroll
            default: kind = .mouseDown
            }
            // No key contents are retained. Double Escape uses the existing monitor.
            let input = ObservedInput(kind:kind, userData:cg.getIntegerValueField(.eventSourceUserData),
                                      time:event.timestamp, x:cg.location.x, y:cg.location.y)
            if self.arbiter.observe(input, agentBusy:true) == .interrupt {
                self.pauseForCorrection(focus:false)
            }
        }
    }

    private func pauseForCorrection(focus: Bool) {
        clearAnnotation()
        pointer.hide()
        paused = true
        generation += 1
        onPause?()
        primary.title = "继续"
        edit.isHidden = false
        show("")
        if focus {
            panel.makeKey()
            panel.makeFirstResponder(edit)
        }
    }

    @objc private func dictate() {
        guard !previewing else { return }
        if !paused { pauseForCorrection(focus:false) }
        correction.changed = { [weak self] text, error in
            guard let self, self.paused else { return }
            self.status.stringValue = text ?? (error.isEmpty ? "已暂停 · 可修改指令" : error)
        }
        correction.submit = { [weak self] intent in
            guard let self, self.paused else { return }
            switch intent {
            case .stop: self.stopNow()
            case let .task(text,_):
                self.edit.stringValue = text
                self.submit()
            default: self.show("")
            }
        }
        correction.toggle()
    }

    @objc func expand() {
        guard let extras else {return}
        extras.isHidden.toggle()
        show(status.stringValue)
    }

    func progress(_ completed: Int, _ limit: Int, _ engine: String, _ message: String) {
        meter.maxValue = Double(max(1, limit))
        meter.doubleValue = Double(completed)
        phase.stringValue = "\(engine)  ·  \(completed) / \(limit) 步"
        show(message)
    }

    func moveAside(_ point: CGPoint) {
        guard covers(point),let area=NSScreen.screens.first?.visibleFrame else{return}
        let left = panel.frame.midX > area.midX
        let x = left ? area.minX + 16 : area.maxX - panel.frame.width - 16
        panel.setFrameTopLeftPoint(NSPoint(x:x,y:panel.frame.maxY))
    }

    private func escape(_ event: NSEvent) {
        guard event.keyCode == 53, !event.isARepeat, event.cgEvent?.getIntegerValueField(.eventSourceUserData) != eventTag else { return }
        if event.timestamp - lastEscape < 0.6 { stopNow() }
        lastEscape = event.timestamp
    }

    @objc func stopNow() {
        clearAnnotation()
        pointer.hide()
        if let onEnd {
            onEnd()
            panel.orderOut(nil)
            return
        }
        terminateHelper()
    }

    @objc func toggle() {
        lastActivity = ProcessInfo.processInfo.systemUptime
        if previewing {
            previewing = false
        } else if !approved {
            let newGoal = task.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !newGoal.isEmpty else {
                panel.makeKey()
                panel.makeFirstResponder(task)
                return
            }
            if !task.isHidden && newGoal != originalGoal { feedback = String(newGoal.prefix(1500)) }
            headline.stringValue = newGoal
            headline.toolTip = newGoal
            headline.isHidden = false
            task.isHidden = true
            panel.resignKey()
            approved = true
        } else if !paused {
            pauseForCorrection(focus:true)
            return
        } else {
            submit()
            return
        }
        primary.title = "暂停"
        show("正在查看屏幕…")
    }

    @objc func submit() {
        guard paused else { return }
        correction.cancel()
        feedback = String(edit.stringValue.prefix(500))
        if let feedback,!feedback.isEmpty {
            headline.stringValue = feedback
            headline.toolTip = feedback
        }
        edit.stringValue = ""
        edit.isHidden = true
        panel.resignKey()
        paused = false
        primary.title = "暂停"
        show("已继续 · 等待最新画面")
        if let onResume {
            let note=feedback ?? ""
            feedback=nil
            onResume(note)
        }
    }

    func show(_ message: String) {
        if !paused { status.stringValue = message }
        else { status.stringValue = liveCheck == nil ? "已暂停 · 可输入或听写新指令" : "已暂停收音与看屏 · 点继续后说出新指令" }
        let top = panel.frame.maxY
        panel.setContentSize(panel.contentView!.fittingSize)
        panel.setFrameTopLeftPoint(NSPoint(x: panel.frame.minX, y: top))
    }

    func check() async throws {
        try liveCheck?()
        while paused { try await Task.sleep(for: .milliseconds(50)) }
        if feedback != nil { throw Failure("用户已接管，请重新观察") }
    }

    func confirm(_ summary: String) async throws {
        guard review.state == .on else { return }
        speak.isEnabled = false
        defer { speak.isEnabled = true }
        previewing = true
        primary.title = "执行"
        guard summary.count <= 400 && summary.components(separatedBy: .newlines).count <= 10 else {
            previewing = false
            primary.title = "暂停"
            throw Failure("确认内容过长，请拆分动作")
        }
        show(summary)
        while previewing { try await Task.sleep(for: .milliseconds(50)) }
        try await check()
    }

    func covers(_ point: CGPoint) -> Bool {
        panel.frame.contains(CGPoint(x: point.x, y: CGDisplayBounds(CGMainDisplayID()).height - point.y))
    }
}
