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
    var feedback: String?
    var previewing = false
    var lastEscape: TimeInterval = -1
    var marker: NSPanel?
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
        let logo = NSImageView(image:NSImage(systemSymbolName:"paperplane.fill",accessibilityDescription:"OpenSkydive")!)
        logo.contentTintColor = .systemBlue
        let row = NSStackView(views: [logo, submitted ? phase : title, NSView(), details, primary, stop])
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

    @objc func stopNow() { terminateHelper() }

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
            paused = true
            primary.title = "继续"
            edit.isHidden = false
            show("已暂停 · 修改任务后按回车，或直接继续")
            panel.makeKey()
            panel.makeFirstResponder(edit)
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
    }

    func show(_ message: String) {
        if !paused { status.stringValue = message }
        else { status.stringValue = "已暂停 · 可输入或听写新指令" }
        let top = panel.frame.maxY
        panel.setContentSize(panel.contentView!.fittingSize)
        panel.setFrameTopLeftPoint(NSPoint(x: panel.frame.minX, y: top))
    }

    func check() async throws {
        while paused { try await Task.sleep(for: .milliseconds(50)) }
        if feedback != nil { throw Failure("用户已接管，请重新观察") }
    }

    func confirm(_ summary: String) async throws {
        guard review.state == .on else { return }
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

    func mark(_ point: CGPoint, label: String, seconds: Double) {
        marker?.orderOut(nil)
        let rect = CGRect(x: point.x - 140, y: CGDisplayBounds(CGMainDisplayID()).height - point.y - 64, width: 280, height: 128)
        let window = NSPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        window.level = .statusBar
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.ignoresMouseEvents = true
        window.backgroundColor = .clear
        window.isOpaque = false
        window.hidesOnDeactivate = false
        let dot = NSView(frame: CGRect(x: 123, y: 47, width: 34, height: 34))
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 17
        dot.layer?.borderWidth = 3
        dot.layer?.borderColor = NSColor.systemOrange.cgColor
        dot.layer?.backgroundColor = NSColor.systemOrange.withAlphaComponent(0.18).cgColor
        window.contentView?.addSubview(dot)
        if !label.isEmpty {
            let caption = NSTextField(labelWithString: "  " + label + "  ")
            caption.font = .boldSystemFont(ofSize: 14)
            caption.textColor = .white
            caption.drawsBackground = true
            caption.backgroundColor = .black
            caption.sizeToFit()
            caption.frame.origin = CGPoint(x: max(0, 140-caption.frame.width/2), y: point.y < 60 ? 16 : 92)
            window.contentView?.addSubview(caption)
        }
        marker = window
        window.orderFrontRegardless()
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak window] in window?.orderOut(nil) }
    }
}
