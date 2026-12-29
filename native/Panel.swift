import AppKit
import SwiftUI

final class FloatingPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    var floatingMenu:(()->NSMenu?)?
    override func sendEvent(_ event:NSEvent) {
        if event.type == .rightMouseDown || (event.type == .leftMouseDown && event.modifierFlags.contains(.control)),
           let contentView,let menu=floatingMenu?() {
            if let editor=contentView.hitTest(event.locationInWindow) as? NSTextView,
               let edit=editor.menu(for:event)?.copy() as? NSMenu {
                menu.insertItem(.separator(),at:0)
                menu.insertItem(withTitle:"编辑",action:nil,keyEquivalent:"",at:0).submenu=edit
            }
            NSMenu.popUpContextMenu(menu,with:event,for:contentView)
            return
        }
        super.sendEvent(event)
    }
}

private final class ControlSurface: NSView {
    private let backdrop = WindowBackdrop(frame: .zero)
    var learning = false { didSet { if oldValue != learning { needsDisplay = true } } }

    override init(frame: NSRect) {
        super.init(frame: frame)
        backdrop.material = .popover
        backdrop.frame = bounds
        backdrop.autoresizingMask = [.width, .height]
        addSubview(backdrop)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(refreshMaterial),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        refreshMaterial()
    }

    required init?(coder: NSCoder) { fatalError() }

    @objc private func refreshMaterial() {
        let workspace = NSWorkspace.shared
        backdrop.isHidden = workspace.accessibilityDisplayShouldReduceTransparency
            || workspace.accessibilityDisplayShouldIncreaseContrast
        for view in subviews where view is FloatingComposer { view.needsDisplay = true }
        needsDisplay = true
    }

    override var isFlipped: Bool { true }
    override var mouseDownCanMoveWindow: Bool { true }
    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() {
        layer?.backgroundColor = backdrop.isHidden ? NSColor.windowBackgroundColor.cgColor : NSColor.clear.cgColor
        layer?.borderWidth = learning ? 2 : 0.7
        layer?.borderColor = learning ? NSColor.systemIndigo.withAlphaComponent(0.65).cgColor
                                      : NSColor.separatorColor.cgColor
    }
}

private final class PanelBody: NSView {
    override var isFlipped: Bool { true }
}

// Only presentation preferences travel between the window and the helper.
struct PanelPreferences: Codable {
    var expanded: Bool
    var x, top: CGFloat
    var speed: Int
    var review, recording: Bool
    var ball, hidden, autoSend: Bool?
    var recognitionRate: Int?
    var fields: JSON {
        ["expanded":expanded,"x":x,"top":top,"speed":speed,"review":review,"recording":recording,
         "ball":ball ?? false,"hidden":hidden ?? false,"autoSend":autoSend ?? true,"recognitionRate":recognitionRate ?? 1]
    }
}

@MainActor
final class Controls: NSObject, NSWindowDelegate {
    enum Page: Equatable {
        case launch, question, access(PrivacyAccess), result, lesson
    }

    let panel = FloatingPanel(contentRect: .zero, styleMask: [.nonactivatingPanel, .borderless],
                              backing: .buffered, defer: false)
    // Keep the hit target fixed while the three canopy panels and dot move independently.
    private let canopy = NSHostingView(rootView:Logo(size:32))
    var animatingLogo:Bool { canopy.rootView.running }
    let logo = CanopyButton(), more = NSButton(), fold = NSButton(), speak = NSButton()
    // Visual feedback is independent of queue ownership. A lesson must not lock
    // the composer, display task actions or synthesize a task completion notice.
    enum Activity {case idle, preparing, playing}
    private var boardActivity:Activity = .idle
    var replyActivity:Activity = .idle {didSet {resize()}}
    var boardPreparing=false {didSet {resize()}}
    private var linkedToBoard:Bool {boardActive || boardPreparing}
    private var boardActive=false
    private var boardMessage=""
    @objc private func toggleBoard(){
        if ball {toggleBall()}
        reply(["op":"board","request":["command":linkedToBoard ? "close" : "open"]])
    }
    func boardState(_ text:String,active:Bool,activity:Activity = .idle) {
        boardActivity=active ? activity : .idle
        boardActive=active
        boardMessage=active ? text : ""
        resize()
    }
    func acceptBoard(){
        guard let value=submitting else{return}
        pendingTimeout?.cancel()
        submitting=nil
        session?.begin()
        foldWriter()
        clearSubmitted(value)
        clearCard()
        notice("")
    }
    let primary = NSButton(), stop = NSButton(), teach = NSButton()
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
    let announce = NSButton(checkboxWithTitle:"语音反馈",target:nil,action:nil)
    let edit = NSTextField(), task = NSTextField()
    let originalGoal: String
    private let editable: Bool
    private let controllable: Bool
    private let shortcut: Bool
    private let initialNote: String
    private let voiceAvailable: Bool
    private var recording = false
    private var message = ""
    private var round = 0, step = 0
    private var prompt = ""
    private var response: String?
    private var permissionCallback: (() -> Void)?
    private var result = ""
    private(set) var card:FloatingCard?
    private var cardView:NSHostingView<FloatingCardView>?
    private var planView:NSHostingView<InlineTaskDetails>?
    private var taskPlan:TaskPresentation?
    func setTaskPlan(_ value:TaskPresentation?) {
        guard taskPlan != value else {return}
        if let value, taskPlan?.plan.id != value.plan.id {
            clearCard(keepExpanded:true)
            scroll.contentView.scroll(to:.zero)
        }
        taskPlan=value
        planView?.removeFromSuperview()
        planView=nil
    }
    private var inlineReply = false
    private var transition = false
    private var cardOpen:Bool { page == .result && card != nil && !ball }
    var expanded:Bool { page == .result }
    private(set) var page: Page?
    private(set) var pending: Page?
    private(set) var started = false
    private var layingOut = false
    private var preferredScreen: NSScreen
    var route:DisplayRoute?
    private var manualID:UInt32?
    private var dragEpoch:UInt64=0
    var manualScreen:(UInt32,UInt64)? {
        guard !hidden else {return nil}
        guard let n=(panel.screen ?? preferredScreen).deviceDescription[.init("NSScreenNumber")] as? NSNumber else{return nil}
        if manualID == nil || !NSScreen.screens.contains(where:{ ($0.deviceDescription[.init("NSScreenNumber")] as? NSNumber)?.uint32Value==manualID }) {manualID=n.uint32Value}
        return (manualID ?? n.uint32Value,dragEpoch)
    }
    private func userDropped() {
        if let screen=panel.screen {preferredScreen=screen}
        guard let n=panel.screen?.deviceDescription[.init("NSScreenNumber")] as? NSNumber else{return}
        if n.uint32Value != manualID { manualID=n.uint32Value; dragEpoch &+= 1 }
    }
    func windowWillMove(_ notification:Notification) {
        guard !layingOut, home, NSApp.currentEvent?.type == .leftMouseDragged else{return}
        Task { [weak self] in
            while NSEvent.pressedMouseButtons & 1 != 0 { try? await Task.sleep(for:.milliseconds(40)) }
            self?.userDropped()
        }
    }
    private var finished = false
    let composer = FloatingComposer()
    private(set) var ball = false
    private(set) var hidden = false
    private var homeBusy = false
    // Only the resident CLI assistant owns a conversation. A process exit,
    // action receipt, late status or error must never switch it off.
    private(set) var session:AssistantSession?
    private var conversation:Bool { session?.active==true }
    private var writing=false
    private var commandDraft:String?
    private var learning:Bool { teaching != nil || session?.phase == .learning }
    private var lessonEditor:Bool { teaching != nil && writing }
    var inlineWriter:Bool { writing && page==nil }
    private var restoreBall=false
    private var closingConversation=false
    var onVoiceCommand:((String)->Void)?
    var onStopConversation:(()->Void)?
    var onDemonstration:((String,[JSON],Bool)->Void)?
    var onPreview:((String,Bool)->Void)?
    private var rememberNotes=false
    private var lessonBundle:String?
    private var lessonOwner:NSRunningApplication?
    private func captureLesson(_ lesson:Teaching, owner:NSRunningApplication) {
        let display=DisplayLayout.current().tiles.first(where:{$0.rect.contains(CGEvent(source:nil)?.location ?? .zero)})?.id ?? CGMainDisplayID()
        lesson.startCapture(owner:owner,display:display){[weak self] in self?.resize()}
    }
    var onVoiceInterrupt:(()->Void)?
    var onApproveTask:((String)->Void)?
    var onSettings:(()->Void)?
    var onTaskDetails:(()->Void)?
    private var canDemonstrate:Bool { conversation && !homeBusy && !hasRemoteActivity && pending==nil }
    func enableConversation(speaking:@escaping ()->Bool) {
        guard home,session==nil else {return}
        let live=AssistantSession()
        session=live
        live.speaking={ [weak self] in speaking() || self?.boardActivity == .playing || self?.sharedPhase == .speak }
        live.changed={ [weak self,weak live] in
            guard let self,let live else {return}
            self.setRecording(live.listening)
            self.resize()
        }
        live.preview={ [weak self] text in
            guard let self else {return}
            let candidate=self.conversation && !self.learning && self.autoSend && self.composer.value.isEmpty
            self.onPreview?(candidate ? text : "",true)
        }
        live.received={ [weak self] text in self?.receiveDictation(text) }
        live.problem={ [weak self] error in self?.notice(error) }
    }
    private var teachingWorker=false
    func workerTeaching(_ enabled:Bool){
        teachingWorker=enabled
        guard teaching==nil else {return}
        session?.learning(enabled)
    }
    private func receiveDictation(_ text:String){
        guard conversation,session?.listening==true || !hidden else {return}
        if let teaching {
            guard !paused else {return}
            teaching.narrate(text,interval:session?.interval)
            resize()
            return
        }
        guard !teachingWorker else {return}
        if VoiceIntent.vetoRevision(text) && !autoSend {
            onVoiceCommand?("先别发")
            notice("已请求停止发送，语音自动提交已关闭，请核对新目标",temporary:true)
            return
        }
        if VoiceIntent.noSend(text) || VoiceIntent.uncertainStop(text) || VoiceIntent.exits(text,spoken:true) {
            onVoiceCommand?(VoiceIntent.noSend(text) ? "先别发" : text)
            return
        }
        let intent=VoiceIntent.live(text)
        switch intent {
        case .stop,.pause:
            if intent == .pause {onVoiceCommand?(text)}
            onVoiceInterrupt?()
            notice("正在停止当前操作…",temporary:true)
        case .discard:break
        case .resume,.board: onVoiceCommand?(text)
        default:
            if !autoSend {
                openWriter()
                composer.value += (composer.value.isEmpty ? "" : " ")+text
                return
            }
            onVoiceCommand?(text)
        }
    }
    private func openWriter(){
        guard pending==nil, conversation || teaching != nil, teaching==nil || !paused else {return}
        if !writing {
            restoreBall=ball
            writing=true
            ball=false
            present(nil)
        }
        if panel.isVisible {focusDraft()}
    }
    private func foldWriter(){
        guard writing else {return}
        writing=false
        ball=restoreBall
        present(nil)
    }
    func conversationEnded(){
        closingConversation=false
        homeBusy=false
        resize()
    }
    func endConversation(){
        guard conversation else {return}
        closingConversation=true
        pendingTimeout?.cancel()
        submitting=nil
        homeBusy=false
        session?.stop()
        finishLesson()
        foldWriter()
        onStopConversation?()
        setTaskPlan(nil)
        clearCard()
        if expanded {present(nil)}
        notice("")
        resize()
    }
    // Use the existing panel and its real animated logo. No second overlay or
    // draft editor is created for a transient progress strip.
    private var taskStrip = false
    private var sharedPhase: TaskPhase?
    private var sharedTitle = ""
    private var sharedNote = ""
    private var sharedStop: (() -> Void)?
    private var sharedTeach: (() -> Void)?
    private var sharedPause: (() -> Void)?
    private var savedHeadline = ""
    var hasRemoteActivity: Bool { sharedPhase != nil }
    private var showingActivity: Bool { hasRemoteActivity && pending == nil }
    var activityLink: TaskActivityLink?
    private var interactionPhase: TaskPhase?
    private var compactTask:Bool {
        !home && started && !finished && pending==nil && page==nil && !paused && !motionDemo &&
        onPreferences != nil && !recording && (liveCheck==nil || commandEpoch != nil)
    }
    private var stripVisible: Bool {
        if writing {return false}
        if conversation {return page==nil}
        return showingActivity || taskStrip || compactTask || (teaching != nil && page == nil) ||
        ((ball || home) && feedbackBusy && page == nil) }
    private let ring = ActivityRing()
    private let tint = NSView()
    private var mirrored = false
    private var rolling: PanelRoll?
    private var pillMask: CAShapeLayer?
    private var compactInput: Bool { inlineWriter || (home && !ball && page == nil && !hasRow && !stripVisible) }
    // The editor replaces the status pill, keeping its side and the logo anchor.
    private var anchoredStrip:Bool { (inlineWriter || stripVisible) && (home || compactTask || teaching != nil) }
    private var restingBall:Bool { writing ? restoreBall : ball }
    private var stripOnLeft = false
    private var maskedCircle = CGRect.zero
    private var stripMask: CAShapeLayer?
    private var restingWidth:CGFloat { restingBall ? 54 : min(444,preferredScreen.visibleFrame.width) }

    // Keep the resident panel, draft, anchor and user preferences intact.
    func presentActivity(_ phase:TaskPhase?, title:String = "", note:String = "",
                         stop:(() -> Void)? = nil, pause:(() -> Void)? = nil, teach:(() -> Void)? = nil) {
        if phase != nil && stop != nil && !closingConversation {
            if teaching != nil { finishLesson() }
            session?.begin()
            session?.learning(phase == .learn || phase == .teaching)
        }
        let relayout = (phase == nil) != (sharedPhase == nil) || (sharedStop == nil) != (stop == nil) ||
            (sharedTeach == nil) != (teach == nil)
        if !hasRemoteActivity { savedHeadline = headline.stringValue }
        sharedPhase = phase
        sharedTitle = title
        sharedNote = note
        sharedStop = stop
        sharedPause = pause
        sharedTeach = teach
        if phase == nil { self.title(savedHeadline) }
        if relayout { resize() }
        else { updateStatus(); updateButtons(); updateRing() }
    }

    func shareActivity(_ phase:TaskPhase, entry:String?, passive:Bool = false, canPause:Bool = false) -> Bool {
        guard let link = activityLink ?? TaskActivityLink(phase,entry:entry,passive:passive) else {return false}
        activityLink = link
        if canPause { link.enablePause { [weak self] in
            guard let self, self.pending == nil, self.started, !self.paused, !self.finished else {return}
            self.toggle()
        } }
        ball = false
        hidden = false
        link.update(phase)
        return true
    }

    func reportPhase(_ phase:TaskPhase, count:Int = 0) {
        guard let link = activityLink else { show(phase.label); return }
        if interactionPhase == nil { link.update(phase,count:count) }
    }
    private var feedbackBusy: Bool {
        // The resident owns the edge glow even when a teaching helper covers
        // the strip. The visible helper still animates its own logo and ring.
        if conversation { return !hidden && !finished }
        if teaching != nil { return canAnimate }
        if activityLink != nil { return false }
        if showingActivity { return !hidden && sharedPhase?.waiting == false }
        return running || (canAnimate && (boardPreparing || boardActivity != .idle || replyActivity != .idle))
    }
    var hasTaskActivity: Bool {
        conversation || hasRemoteActivity || homeBusy || boardPreparing || boardActivity != .idle || replyActivity != .idle
    }
    var activityChanged: (() -> Void)?
    var suspendedFeedback = false { didSet { refreshGlow() } }
    private var passive = false
    func beginStrip(_ name:String, note:String, passive:Bool = false) {
        self.passive = passive
        taskStrip = true
        title(name)
        let area = preferredScreen.visibleFrame
        anchor = NSPoint(x:area.maxX-14,y:area.maxY-10)
        startRunning()
        show(note)
        resize()
    }
    func finishStrip() {
        finished = true
        show("任务已结束")
        resize()
    }
    private var notification = ""
    private var lastError = ""
    private var recent = ""
    private(set) var submitting: String?
    private(set) var submittedDictation=false
    private var pendingTimeout: Task<Void,Never>?
    private var steps: [String] = []
    private var clearNotice: Task<Void,Never>?
    private var restoreItem: NSStatusItem?
    private var anchor = NSPoint.zero
    private var autoSend = true
    private(set) var recognitionRate = 1
    var recognitionHz: Int { [2,8,12][recognitionRate] }
    var onRate: ((Int) -> Void)?
    var onHide: (() -> Void)?
    var onStop: (() -> Void)?
    var onVisibility: ((Bool) -> Void)?
    var onCancelTask: (() -> Void)?
    var onCompose: ((String) -> String?)?
    var contextTitle = "新任务"
    var approved = false
    var paused = false
    var generation = 0
    var onPause: (() -> Void)?
    var onResume: ((String) -> Void)?
    var ownership: InputOwnership?
    private(set) var physicalYield=false
    func yieldToUser(physical:Bool=false) {
        if !physical {physicalYield=false}
        guard !paused, !finished, approved, !manualTeaching else { return }
        physicalYield=physical
        pauseForCorrection()
        guard physical else {show("已让出键鼠 · 等待继续");return}
        show("你正在操作 · 空闲后重新观察")
        let token=generation
        Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for:.milliseconds(100))
                guard let self,self.physicalYield,self.generation==token,self.paused,
                      !self.finished,!self.manualTeaching else {return}
                guard !self.hidden,self.pending==nil,!self.correction.active,
                      self.edit.stringValue.isEmpty,InputDispatch.count==0,
                      (CGSessionCopyCurrentDictionary() as? JSON)?["CGSSessionScreenIsLocked"] as? Bool != true,
                      self.ownership?.resumeAfterPhysicalInput()==true else {continue}
                self.submitCorrection(fromHost:false)
                return
            }
        }
    }
    var onEnd: (() -> Void)?
    var onHome: (() -> Void)?
    var queueMenu: ((NSMenu)->Void)?
    var extraMenu: ((NSMenu,Bool)->Void)?
    var onPreferences: ((PanelPreferences) -> Void)?
    var pauseChanged: ((Bool) -> Void)?
    var onMicrophone: (() -> Void)?
    var liveCheck: (() throws -> Void)?
    var commandEpoch: Int? {
        didSet {
            if (oldValue == nil) != (commandEpoch == nil) { updateButtons(); changedPreferences() }
        }
    }
    var standaloneShortcut:Shortcut?
    private let correction = VoiceInput()
    var feedback: String?
    let pointer=AgentCursor()
    let keyFeedback=KeyboardFeedback()
    var serviceGlow: EdgeGlow?
    var marker: NSPanel?
    var demoPoint: CGPoint?
    var visibleControls: [CGRect] = []
    var lessonNext=false
    var lastActivity = ProcessInfo.processInfo.systemUptime
    var delay: UInt64 { [280, 90, 25][max(0, speed.selectedSegment)] }
    var preferences: PanelPreferences {
        PanelPreferences(expanded:expanded, x:anchor.x, top:anchor.y,
                         speed:speed.selectedSegment, review:false, recording:recording,
                         ball:ball,hidden:hidden,autoSend:autoSend,recognitionRate:recognitionRate)
    }
    var waiting: Bool { pending != nil && pending != .lesson && pending != .launch }
    private var running: Bool {
        !hidden && pending == nil && (home ? homeBusy : started && !paused && !finished &&
            (liveCheck == nil || commandEpoch != nil))
    }
    private var hasRow: Bool { !home || conversation || homeBusy || pending != nil || !notification.isEmpty }
    private var home: Bool { onCompose != nil }

    init(goal: String, control: Bool, image: Bool, local: Bool, screen: NSScreen, visible: Bool = true,
         online: String? = nil, shortcut: String? = nil, submitted: Bool) {
        originalGoal = goal
        preferredScreen = screen
        editable = local || online != nil
        controllable = control
        self.shortcut = shortcut != nil
        voiceAvailable = shortcut == nil
        let destination = online ?? (local ? "本机工具处理目标屏画面和文字。" :
            "将向调用方及其模型提供目标屏文字和控件\(image ? "及整屏截图" : "")。")
        let logging = ProcessInfo.processInfo.environment["OPENSKYDIVE_NO_LOG"] != "1"
        let notice = logging && !local && online == nil ? "本机可能保存文字摘要日志。" : ""
        let scope = control ? "本次任务可操作鼠标和键盘。可随时暂停或停止。" : ""
        initialNote = (shortcut ?? destination + notice + "请先隐藏敏感信息并切到目标窗口。") + scope
        super.init()
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        logo.dropped = { [weak self] in self?.userDropped() }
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
        surface.addSubview(composer)
        tint.isHidden = true
        tint.wantsLayer=true
        tint.layer?.cornerRadius=19
        tint.layer?.borderWidth=1
        surface.addSubview(tint)
        ring.isHidden = true
        surface.addSubview(ring)
        canopy.wantsLayer = true
        composer.onSend = { [weak self] in self?.sendDraft() }
        composer.onEscape = { [weak self] in
            guard let self else {return}
            if self.inlineWriter {self.foldWriter()}
            else if self.page != nil {self.expand()}
        }
        composer.onEdit = { [weak self] in
            guard let self else {return}
            self.lastActivity = ProcessInfo.processInfo.systemUptime
            if self.home && !self.learning && !self.composer.editor.hasMarkedText() {
                self.onPreview?(self.composer.value,false)
            }
            if self.correction.active { self.correction.cancel() }
            if !self.notification.isEmpty { self.notice("") }
        }
        panel.floatingMenu = { [weak self] in self?.moreMenu() }
        logo.contextMenu = { [weak self] in self?.moreMenu() ?? NSMenu() }
        panel.contentView = surface
        for (button, action) in [(logo as NSButton,#selector(toggleBall)), (more,#selector(showMore)), (fold,#selector(expand)),
                                 (speak,#selector(dictate)),
                                 (teach,#selector(toggleTeaching)), (primary,#selector(toggle)), (stop,#selector(stopNow)),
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
        more.image = NSImage(size:NSSize(width:16,height:18),flipped:false) { _ in
            NSColor.black.setFill()
            for y in [2.0,8.0,14.0] { NSBezierPath(ovalIn:NSRect(x:6,y:y-1,width:3.5,height:3.5)).fill() }
            return true
        }
        more.image?.isTemplate = true
        more.toolTip = "更多"
        more.setAccessibilityLabel("更多")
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
        logo.layer?.addSublayer(dot)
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
        for view in [heading,explanation,task,edit,choice,speed,announce] as [NSView] { body.addSubview(view) }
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
        speed.target = self
        speed.action = #selector(changedPreferences)
        for field in [task,edit] {
            field.maximumNumberOfLines = 1
            field.isBezeled = false
            field.focusRingType = .none
            field.backgroundColor = .controlBackgroundColor
            field.drawsBackground = true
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
        anchor = NSPoint(x:area.maxX-16,y:area.maxY-16)
        #if !OPENSKY_TESTS
        restorePreferences()
        #endif
        if !submitted { ball = false }
        resize()
        panel.delegate = self

    }

    func redacted(_ value:String) -> String {
        value.replacingOccurrences(of:#"(?i)(密码|验证码|密钥|password|token|api[_ -]?key)\s*[:：=是]?\s*\S+"#,
                                               with:"$1 ••••",options:.regularExpression)
    }

    func title(_ value:String) {
        headline.stringValue = redacted(value).components(separatedBy:.newlines).joined(separator:" ")
        if hasRemoteActivity { savedHeadline = headline.stringValue }
        headline.toolTip = headline.stringValue
    }

    func apply(_ prefs:PanelPreferences) {
        if writing {restoreBall=prefs.ball == true} else {ball = prefs.ball == true}
        recognitionRate = min(2,max(0,prefs.recognitionRate ?? 1))
        autoSend = prefs.autoSend ?? true
        speed.selectedSegment = min(2,max(0,prefs.speed))
        let point = CGPoint(x:prefs.x-1,y:prefs.top-1)
        let screen = NSScreen.screens.first { $0.visibleFrame.contains(point) } ?? preferredScreen
        preferredScreen = screen
        anchor = NSPoint(x:prefs.x,y:prefs.top)
        resize()
    }

    // Persist presentation only. Neither speech, drafts nor permission grants go into defaults.
    private func restorePreferences() {
        let defaults = sharedDefaults
        if let values = defaults.dictionary(forKey:"float.style") {
            ball = values["ball"] as? Bool ?? false
            mirrored = values["mirrored"] as? Bool ?? false
            autoSend = values["autoSend"] as? Bool ?? true
            recognitionRate = min(2,max(0,values["recognitionRate"] as? Int ?? 1))
        }
        if let point = defaults.string(forKey:positionKey) { anchor = NSPointFromString(point) }
    }

    private var positionKey:String {
        "float.position." + String(describing:preferredScreen.deviceDescription[.init("NSScreenNumber")] ?? "main")
    }
    @objc func changedPreferences() { onPreferences?(preferences) }
    func savePreferences() {
        #if OPENSKY_TESTS
        guard !CommandLine.arguments.contains("--self-test") else {changedPreferences();return}
        #endif
        sharedDefaults.set(["ball":ball,"mirrored":mirrored,"autoSend":autoSend,"recognitionRate":recognitionRate],forKey:"float.style")
        sharedDefaults.set(NSStringFromPoint(anchor),forKey:positionKey)
        changedPreferences()
    }

    func windowDidMove(_ notification: Notification) {
        guard !layingOut, activityLink == nil, rolling?.closing != true else {return}
        preferredScreen = panel.screen ?? preferredScreen
        // A task strip is transient. Persist the position of the idle surface,
        // even when its progress text has been fitted to the left of the ball.
        let idleX = anchoredStrip ? panel.frame.minX + logo.frame.midX - (mirrored && !restingBall ? restingWidth-27 : 27) : panel.frame.minX
        anchor = NSPoint(x:idleX + (anchoredStrip ? restingWidth : panel.frame.width), y:panel.frame.maxY)
        savePreferences()
    }
    func windowDidChangeScreen(_ notification: Notification) {
        if !layingOut, NSEvent.pressedMouseButtons & 1 == 0, let screen = panel.screen, screen != preferredScreen {
            preferredScreen = screen
            if let point = sharedDefaults.string(forKey:positionKey) { anchor = NSPointFromString(point) }
            resize()
        }
    }

    func connect(_ prefs:PanelPreferences, live:Bool) {
        let needsConsent = !approved
        apply(prefs)
        if needsConsent { ball = false }
        hidden = prefs.hidden == true
        onHide = { reply(["event":"panel","mode":"hide"]) }
        onStop = { reply(["event":"panel","mode":"stop"]) }
        onHome = { reply(["event":"panel","mode":"home"]) }
        onPreferences = { [weak self] preferences in
            guard let self else {return}
            reply(["event":"panel","mode":"state","panel":preferences.fields,
                   "paused":self.paused,"question":self.pending == .question,"waiting":self.waiting || self.finished ||
                     self.pending == .lesson || (live && self.commandEpoch == nil)])
        }
        if !live {
            onMicrophone = { reply(["event":"panel","mode":"microphone"]) }
            setRecording(prefs.recording)
        }
        resize()
        changedPreferences()
    }

    func receive(_ action:String, note:String?) {
        switch action {
        case "show": display()
        case "hide": dismiss()
        case "resume" where hidden: return
        case "recording","muted":
            if liveCheck == nil && !correction.active { setRecording(action == "recording") }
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

    func showVoiceDraft(_ text: String) {
        if ball { toggleBall() }
        display()
        composer.value = text
        show("语音已转写 · 请核对后发送")
        resize()
        focusDraft()
    }



    private func icon(_ button:NSButton,_ name:String,_ label:String,_ tint:NSColor = .labelColor) {
        let symbol = NSImage(systemSymbolName:name,accessibilityDescription:label)
        button.image = symbol?.withSymbolConfiguration(.init(pointSize:15,weight:.semibold))
        button.contentTintColor = tint
        button.setAccessibilityLabel(label)
        button.toolTip = label
    }

    private var canAnimate:Bool {!hidden && !paused && !finished && pending == nil}
    var glowBusy:Bool {feedbackBusy && !suspendedFeedback && activityLink == nil}

    @objc func refreshGlow(_ notification:Notification? = nil) {
        serviceGlow?.update(enabled:sharedDefaults.bool(forKey:EdgeGlow.preference),busy:glowBusy)
    }

    private func updateButtons() {
        refreshGlow()
        let animate = feedbackBusy
        if animatingLogo != animate { canopy.rootView = Logo(size:32,running:animate) }
        let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        logo.layer?.backgroundColor = animate && reduced ? NSColor.systemBlue.withAlphaComponent(0.12).cgColor : nil
        let open = page != nil
        icon(fold,open ? "arrow.up.right.and.arrow.down.left" : "arrow.down.left.and.arrow.up.right",
             open ? "收起" : "展开详情")
        logo.toolTip = ball ? "打开输入栏" : "收为悬浮球"
        logo.setAccessibilityLabel(logo.toolTip)
        dot.isHidden = !paused && pending == nil
        if showingActivity {
            logo.isEnabled = sharedPause != nil
            logo.toolTip = sharedPause == nil ? sharedTitle : "暂停并补充指令"
            logo.setAccessibilityLabel(logo.toolTip)
        }
        icon(speak,recording ? "circle.fill" : "mic.fill",recording ? (correction.recordingCloud ? "停止并上传录音" : "停止收音") :
             (home ? "语音输入" : "语音纠正"), recording ? .systemRed : .labelColor)
        speak.isEnabled = voiceAvailable && approved && !finished && submitting == nil && pending == nil && !(paused && liveCheck != nil)
        stop.isHidden = passive || (ball && !stripVisible) || (home ? !homeBusy : !started || finished)
        if showingActivity { stop.isHidden = sharedStop == nil }
        if teaching != nil || conversation {stop.isHidden=false}
        teach.isHidden = stop.isHidden || (showingActivity ? sharedTeach == nil : lessonCheck == nil || pending != nil)
        if canDemonstrate {teach.isHidden=false}
        if writing {
            logo.isEnabled=true
            logo.toolTip="返回任务状态"
            logo.setAccessibilityLabel(logo.toolTip)
            if inlineWriter {
                teach.isHidden=true
                icon(fold,"arrow.up.right","展开输入")
            } else if expanded {icon(fold,"arrow.down.right.and.arrow.up.left","收起输入")}
        }
        if !teach.isHidden {
            let reviewing=manualTeaching || (conversation && teaching != nil)
            icon(teach, reviewing ? "checkmark.circle.fill" : "hand.raised.fill",
                 reviewing ? (guided == nil ? "完成示范并重新观察":"教完了 · 保留人工控制") : "手把手教 AI",.systemIndigo)
        }
        primary.isHidden = taskStrip || ball || home || finished || !approved
        icon(primary,started && !paused && !finished ? "pause.fill" : "play.fill",
             !started || finished ? "开始" : paused ? "继续" : "暂停",.systemBlue)
        primary.isEnabled = !finished
        if stripVisible && (conversation || teaching != nil) {
            primary.isHidden=false
            primary.isEnabled=teaching == nil || !paused
            icon(primary,"keyboard",teaching == nil ? "输入下一条指令":"输入教学说明",.labelColor)
        }
        if conversation {
            speak.isEnabled=true
            icon(speak,session?.microphone==true ? "mic.fill":"mic",
                 session?.microphone==true ? "关麦，保持任务运行":"持续语音输入",
                 session?.microphone==true ? .systemRed:.labelColor)
        }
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

    private func updateStatus() {
        if home,teaching==nil,pending==nil,let current=taskPlan?.plan.current {
            title(current.title)
            status.stringValue=redacted(current.goal)
            status.toolTip=status.stringValue
            status.textColor = .secondaryLabelColor
            return
        }
        if showingActivity {
            headline.stringValue = sharedTitle
            headline.toolTip = sharedTitle
            status.stringValue = sharedNote
            status.toolTip = sharedNote
            status.textColor = sharedPhase?.waiting == true ? .systemOrange : .secondaryLabelColor
            return
        }
        let prefix = [round > 0 ? "第 \(round) 轮" : "",step > 0 ? "第 \(step) 步" : ""].filter{!$0.isEmpty}
        var text = message
        if let lesson = teaching {
            text = lesson.keyMonitor != nil ? "请示范一次组合键" : lesson.speaking ? "正在听你的示范" : lesson.topic
            if paused {text = "已暂停，点球继续"}
        }
        else if let pending {
            switch pending {
            case .question: text = "等待补充信息"
            case .access: text = "等待授权"
            case .lesson: text = "等待你操作"
            default: break
            }
        }
        else if !notification.isEmpty { text = notification }
        else if paused { text = "已暂停 · 可输入补充指令" }
        else if home && !homeBusy && boardPreparing { text = "正在生成讲解…" }
        else if home && !homeBusy && replyActivity != .idle { text = "正在朗读…" }
        else if home && !homeBusy && boardActivity != .idle { text = boardMessage }
        else if running && prefix.isEmpty && !taskStrip && text != "执行中" { text = "执行中 · " + text }
        status.stringValue = (prefix + [text.components(separatedBy:.newlines).joined(separator:" · ")]).joined(separator:" · ")
        status.textColor = waiting ? .systemOrange : .secondaryLabelColor
        status.toolTip = status.stringValue
        openDetail.toolTip = "查看详情"
        openDetail.setAccessibilityLabel("查看详情")
    }

    private func updateRing() {
        let accent:NSColor = learning ? .systemPurple : .systemGreen
        composer.accent = learning || conversation ? accent : nil
        let frozen = paused || sharedPhase?.waiting == true
        if (!stripVisible && !conversation) || finished || logo.isHidden { ring.stop() }
        else { ring.show(in:logo.frame,learning:learning,paused:frozen && !conversation) }
        if stripVisible {
            headline.textColor = learning ? .systemIndigo : .init(name:nil) { appearance in appearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua ? .systemMint : NSColor(srgbRed:0.02,green:0.42,blue:0.26,alpha:1) }
            tint.layer?.backgroundColor = accent.withAlphaComponent(0.16).cgColor
            tint.layer?.borderColor = accent.withAlphaComponent(0.40).cgColor
        } else { headline.textColor = .labelColor }
    }

    static func size(in area:NSRect, detail:Bool, dynamic:Bool) -> NSSize {
        NSSize(width:min(area.width,dynamic ? 430 : 444),
               height:min(area.height,dynamic ? max(340,(area.height * 2 / 3).rounded()) : (detail ? 100 : 54)))
    }

    private func layout(right:CGFloat, top:CGFloat, area:NSRect) {
        layingOut = true
        defer { layingOut = false }
        var size = Self.size(in:area,detail:hasRow,dynamic:page != nil)
        if stripVisible || inlineWriter {
            size = NSSize(width:min(area.width,conversation ? 444 : (teaching == nil ? 338 : 382)),height:54)
        } else if ball {
            size = NSSize(width:54,height:54)
        } else if cardOpen, !inlineReply, let card {
            size = card.dimensions(in:area)
        } else if let page {
            let target:CGFloat
            switch page {
            case .result: target = min(500,300 + CGFloat((steps.count + result.count/28) * 18))
            case .launch: target = shortcut ? 310 : 460
            case .lesson: target = 348
            case .access: target = 400
            case .question: target = 374 + CGFloat(prompt.count / 22) * 20
            }
            size.height = min(size.height,target)
        }
        if expanded,!ball,let taskPlan,taskPlan.visible {
            size.width=min(area.width,max(430,size.width))
            let rows=CGFloat(taskPlan.showList ? taskPlan.plan.steps.count : 0)
            size.height=min(area.height*0.78,max(350+rows*74,cardOpen && !inlineReply ? size.height : 0))
        }
        let w = size.width, h = size.height
        var x = max(area.minX,min(area.maxX,right)-w)
        if let center=activityLink?.ballCenter, teaching != nil, area.contains(center) {
            stripOnLeft=center.x-27+w>area.maxX
            x=max(area.minX,min(area.maxX-w,stripOnLeft ? center.x+27-w : center.x-27))
        } else if anchoredStrip {
            let idleX = max(area.minX,min(area.maxX,right)-restingWidth) + (mirrored && !restingBall ? restingWidth-h : 0)
            stripOnLeft = (mirrored || idleX + w > area.maxX) && idleX + h >= area.minX + w
            x = min(area.maxX-w,stripOnLeft ? idleX+h-w : idleX)
        }
        let frame = NSRect(x:x,y:max(area.minY,min(area.maxY,top)-h),width:w,height:h)
        let animate = transition && panel.isVisible && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        transition = false
        if let roll = rolling, !compactInput || size != panel.frame.size {
            roll.stop()
            rolling = nil
        }
        // Resize before drawing the expanded controls. Animating the window itself
        // can expose only the header in a 54-point strip during a rapid transition.
        if panel.frame != frame { panel.setFrame(frame,display:!animate && !compactInput && !ball) }
        panel.contentView?.layer?.cornerRadius = stripVisible || compactInput ? 0 : ball ? 27 : 20
        panel.contentView?.layer?.cornerCurve = ball ? .circular : .continuous
        updateButtons()
        updateStatus()
        logo.isHidden = activityLink != nil && teaching == nil && !workerOffer
        canopy.isHidden = logo.isHidden
        tint.isHidden = !stripVisible
        if !compactInput { pillMask = nil }
        if !showingActivity { logo.isEnabled = !taskStrip }
        logo.frame = ball ? NSRect(x:0,y:0,width:54,height:54) : NSRect(x:6,y:6,width:42,height:42)
        canopy.frame = NSRect(x:logo.frame.midX-16,y:logo.frame.midY-16,width:32,height:32)
        dot.frame.origin = NSPoint(x:logo.frame.width-11,y:logo.frame.height-11)
        for (i,button) in [more,fold].enumerated() {
            button.isHidden = ball
            button.frame = NSRect(x:w-40-CGFloat(i)*37,y:10,width:34,height:34)
        }
        defer {updateRing()}
        if stripVisible {
            // One native surface keeps both pieces in sync when the user
            // moves the ball. The gap is outside the visible shape.
            let ballX = stripOnLeft ? w-h : 0
            let textX:CGFloat = stripOnLeft ? 0 : h+8
            let textEnd = textX + w-h-8
            let circle = CGRect(x:ballX,y:0,width:h,height:h)
            let pill = CGRect(x:textX,y:0,width:max(1,textEnd-textX),height:h)
            tint.frame=pill
            let mask = stripMask ?? CAShapeLayer()
            // Reveal just the label from the stationary logo. Reusing the mask
            // keeps phase and counter changes from restarting the transition.
            if stripMask == nil || circle != maskedCircle || mask.path?.boundingBox != CGRect(origin:.zero,size:size) {
                maskedCircle = circle
                func shape(_ rect:CGRect) -> CGPath {
                    let contour = CGMutablePath()
                    contour.addEllipse(in:circle)
                    contour.addRoundedRect(in:rect,cornerWidth:19,cornerHeight:19)
                    return contour
                }
                let end = shape(pill)
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                mask.path = end
                panel.contentView?.layer?.cornerRadius = 0
                panel.contentView?.layer?.mask = mask
                CATransaction.commit()
                if stripMask == nil && panel.isVisible && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
                    let reveal = CABasicAnimation(keyPath:"path")
                    reveal.fromValue = shape(CGRect(x:stripOnLeft ? textEnd-h : textX,y:0,width:h,height:h))
                    reveal.toValue = end
                    reveal.duration = 0.16
                    reveal.timingFunction = CAMediaTimingFunction(name:.easeOut)
                    mask.add(reveal,forKey:"reveal")
                }
                stripMask = mask
            }
            for v in [more,fold,composer,speak,primary,openDetail,scroll,divider,commit,secondary] as [NSView] {
                v.isHidden = true
            }
            logo.frame = circle
            canopy.frame = NSRect(x:circle.midX-16,y:circle.midY-16,width:32,height:32)
            if compactTask {
                logo.toolTip="暂停并补充指令"
                logo.setAccessibilityLabel(logo.toolTip)
            }
            if taskStrip { logo.toolTip = "OpenSkydive"; logo.setAccessibilityLabel("OpenSkydive") }
            headline.isHidden = false
            if conversation || teaching != nil {
                if teaching==nil && !showingActivity && !homeBusy {
                    headline.stringValue=session?.listening==true ? "运行中 · "+(session?.voiceStatus ?? "正在听"):"运行中 · 等待指令"
                    status.stringValue=notification.isEmpty ? "可输入文字或手把手教 AI":notification
                }
                let offset:CGFloat=teach.isHidden ? 0:38
                speak.isHidden=false
                speak.frame=NSRect(x:textEnd-80-offset,y:11,width:32,height:32)
                primary.isHidden=false
                primary.frame=NSRect(x:textEnd-118-offset,y:11,width:32,height:32)
                if home && conversation && teaching == nil {
                    fold.isHidden=false
                    fold.frame=NSRect(x:textEnd-156-offset,y:11,width:32,height:32)
                    if taskPlan?.plan.canApprove==true && !homeBusy {
                        headline.stringValue="等待你允许本次操作"
                        status.stringValue="展开查看指令并确认"
                    }
                }
            } else if !showingActivity && home && !homeBusy {
                title(replyActivity != .idle ? "OpenSkydive · 朗读" : "OpenSkydive · 画板")
            } else if headline.stringValue.isEmpty { title("OpenSkydive") }
            if let lesson = teaching {
                lesson.caption.isHidden = true
                stop.isHidden = false
                speak.isHidden = false
                speak.isEnabled = !paused && voiceAvailable
                if !conversation {speak.toolTip = recording ? "停止收音" : "语音教学"}
                let capture=lesson.capturing ? "录屏中":"教学"
                let mic=session?.listening==true ? " · "+(session?.source.title ?? "")+"收音":" · 未收音"
                headline.stringValue = lesson.resident ? capture+mic+" · \(lesson.revision) 条" : "AI 正在学习"
                logo.isEnabled = true
                logo.toolTip = paused ? "继续教学" : "暂停教学"
                logo.setAccessibilityLabel(logo.toolTip)
            }
            let textWidth = max(1,pill.width - (fold.isHidden ? 0 : 38) - (stop.isHidden ? 28 : 60) - (conversation || teaching != nil ? 76 : 0) - (teach.isHidden ? 0 : 38))
            headline.frame = NSRect(x:textX+14,y:h/2-21,width:textWidth,height:20)
            status.isHidden = false
            status.frame = NSRect(x:textX+14,y:h/2+1,width:textWidth,height:19)
            teach.frame = NSRect(x:textEnd-80,y:h/2-16,width:32,height:32)
            stop.frame = NSRect(x:textEnd-42,y:h/2-16,width:32,height:32)
            return
        }
        stripMask = nil
        panel.contentView?.layer?.mask = nil
        if compactInput {
            let left=inlineWriter ? stripOnLeft : mirrored
            let circle = CGRect(x:left ? w-54 : 0,y:0,width:54,height:54)
            let pill = CGRect(x:left ? 0 : 62,y:0,width:max(1,w-62),height:54)
            let mask = pillMask ?? CAShapeLayer()
            if rolling == nil { mask.path = PanelMotion.shape(circle,pill) }
            pillMask = mask
            panel.contentView?.layer?.mask = mask
            logo.frame = circle
            canopy.frame = circle.insetBy(dx:11,dy:11)
            more.isHidden = true
            fold.frame = NSRect(x:pill.maxX-43,y:10,width:34,height:34)
            if !inlineWriter {icon(fold,"arrow.up.right","展开输入")}
            composer.isHidden = false
            composer.placeholder = lessonEditor ? "输入教学说明…" : "说说要做什么…"
            composer.place(pill,expanded:false,reserveStop:inlineWriter)
            if inlineWriter {
                stop.frame=NSRect(x:fold.frame.minX-38,y:11,width:32,height:32)
            }
            speak.isHidden = false
            speak.frame = composer.convert(composer.microphoneFrame,to:panel.contentView)
            for v in [headline,status,primary,openDetail,scroll,divider,commit,secondary] as [NSView] { v.isHidden=true }
            return
        }
        let wide = page == .result
        let form = page != nil && !wide
        composer.isHidden = ball || form
        if !composer.isHidden {
            let hint=lessonEditor ? "输入教学说明…" : boardPreparing ? "正在生成讲解…" : boardActive ? boardMessage : "说说要做什么…"
            composer.placeholder = (home && !homeBusy) || headline.stringValue.isEmpty || wide ? hint : headline.stringValue
            composer.place(wide ? NSRect(x:14,y:h-88,width:w-28,height:74) :
                            NSRect(x:50,y:8,width:max(1,fold.frame.minX-50-6),height:38),expanded:wide)
        }
        speak.isHidden = composer.isHidden
        speak.frame = composer.convert(composer.microphoneFrame, to: panel.contentView)
        if home && !homeBusy {
            let goal=taskPlan?.visible==true ? taskPlan?.goal : nil
            title(wide ? (goal ?? card?.title ?? contextTitle) : "")
        }
        headline.isHidden = ball || page == nil
        headline.frame = NSRect(x:51,y:16,width:max(1,fold.frame.minX-51-6),height:22)
        status.isHidden = ball || !hasRow
        status.frame = NSRect(x:17,y:65,width:w-(teach.isHidden ? 122:164),height:21)
        openDetail.frame = status.frame
        openDetail.isHidden = status.isHidden || page != nil
        teach.frame = NSRect(x:w-87,y:57,width:34,height:34)
        primary.frame = NSRect(x:w-(teach.isHidden ? 87:129),y:57,width:34,height:34)
        stop.frame = NSRect(x:w-45,y:57,width:34,height:34)
        scroll.isHidden = ball || page == nil
        for v in [divider,commit,secondary] as [NSView] { v.isHidden = ball || !form }
        for v in body.subviews { v.isHidden = true }
        layoutLesson(w)
        guard !ball, let page else { return }
        let header:CGFloat = hasRow ? 100 : 54
        divider.frame = NSRect(x:16,y:header,width:w-32,height:1)
        scroll.frame = NSRect(x:0,y:header,width:w,height:max(1,h-header-(wide ? 94 : 60)))
        var y:CGFloat = 12
        func add(_ v:NSView,_ height:CGFloat) {
            v.isHidden = false
            v.frame = NSRect(x:16,y:y,width:w-32,height:height)
            y += height + 12
        }
        var info = "", action = "完成", other = "收起"
        switch page {
        case .launch:
            heading.stringValue = editable && originalGoal.isEmpty ? "输入任务" : "本次任务的屏幕共享"
            info = initialNote
            action = editable && originalGoal.isEmpty ? "开始" : "允许共享"
            other = "取消任务"
        case .question:
            heading.stringValue = editable ? "补充信息" : "主 Agent 提问 · 回复将发送给调用方"
            info = prompt + "\n\n请勿填写密码、验证码或密钥。"
            action = paused ? "保存" : "提交并继续"
        case .access(let access):
            heading.stringValue = "需要" + access.label + "权限"
            info = access.explanation + "\n\n请在系统设置中允许 \(appDisplayName)，然后重新检查。如系统要求，请退出并重新打开应用。"
            action = "重新检查"
            other = "系统设置 ↗"
        case .lesson:
            heading.stringValue = "跟着指引操作"
            info = prompt
            action = "下一步"
        case .result: info = detailText
        }
        if wide,let taskPlan,taskPlan.visible {
            if planView?.rootView.width != w-32 {
                planView?.removeFromSuperview()
                let content=InlineTaskDetails(value:taskPlan,width:w-32) { [weak self] in
                    guard let self,self.taskPlan==taskPlan,self.pending==nil else {return}
                    self.onApproveTask?(taskPlan.plan.id)
                }
                let view=NSHostingView(rootView:content)
                view.sizingOptions = [.intrinsicContentSize]
                body.addSubview(view)
                planView=view
            }
            if let view=planView {add(view,ceil(view.intrinsicContentSize.height))}
            if !cardOpen && (result.isEmpty || taskPlan.plan.canApprove==true) {
                body.frame=NSRect(x:0,y:0,width:w,height:max(y,scroll.contentSize.height))
                return
            }
        }
        if cardOpen, let card {
            let content = FloatingCardView(card:card,width:w-32)
            if cardView == nil || cardView?.rootView.card != card || cardView?.rootView.width != w-32 {
                cardView?.removeFromSuperview()
                let view = NSHostingView(rootView:content)
                view.sizingOptions = [.intrinsicContentSize]
                body.addSubview(view)
                cardView = view
            }
            if let view = cardView {
                add(view,ceil(view.intrinsicContentSize.height))
                if animate {
                    let fade = CATransition()
                    fade.type = .fade
                    fade.duration = 0.18
                    view.layer?.add(fade,forKey:"reveal")
                }
            }
            body.frame = NSRect(x:0,y:0,width:w,height:max(y,scroll.contentSize.height))
            return
        }
        if !wide { add(heading,25) }
        explanation.stringValue = info
        explanation.preferredMaxLayoutWidth = w-32
        let fit = explanation.cell?.cellSize(forBounds:NSRect(x:0,y:0,width:w-32,height:10000)).height ?? 40
        add(explanation,max(22,ceil(fit)+4))
        if page == .launch && editable { add(task,34) }
        if page == .question {
            edit.placeholderString = "输入补充信息"
            if choice.numberOfItems > 0 { add(choice,32) }
            else { add(edit,34) }
        }
        if page == .launch {
            if !shortcut { add(speed,28) }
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
    }

    func resize() {
        ownership?.passive(teaching != nil || pending != nil)
        layout(right:anchor.x,top:anchor.y,area:preferredScreen.visibleFrame)
        if let link = activityLink {
            let next:TaskPhase?
            switch pending {
            case .question: next = .wait
            case .access: next = .access
            case .launch: next = .wait
            case .lesson: next = .learn
            default: next = teaching != nil || workerOffer ? .teaching : paused ? .pause : nil
            }
            if next != interactionPhase {
                interactionPhase = next
                link.update(next ?? .execute)
            }
            // Keep consent and teaching controls in the worker that owns them.
            if !hidden && (pending != nil || (paused && !physicalYield) || teaching != nil || workerOffer || motionDemo) {
                if teaching != nil, let center=link.ballCenter,
                   let area=NSScreen.screens.first(where:{$0.visibleFrame.contains(center)})?.visibleFrame {
                    layout(right:anchor.x,top:center.y+27,area:area)
                } else if !motionDemo && teaching == nil {
                    let area = preferredScreen.visibleFrame
                    layingOut = true
                    panel.setFrameTopLeftPoint(NSPoint(x:area.midX-panel.frame.width/2,y:area.maxY-76))
                    layingOut = false
                }
                panel.orderFrontRegardless()
            } else { panel.orderOut(nil) }
        }
        if home { activityChanged?() }
    }

    func moveAside(_ point: CGPoint) {
        if let activityLink { activityLink.avoid(point); return }
        guard covers(point),let area=panel.screen?.visibleFrame else{return}
        let x = panel.frame.midX > area.midX ? area.minX + 16 : area.maxX - panel.frame.width - 16
        layingOut = true
        defer { layingOut = false }
        panel.setFrameTopLeftPoint(NSPoint(x:x,y:panel.frame.maxY))
    }

    private func present(_ next:Page?, required:Bool = false) {
        if required {
            if correction.active { correction.cancel() }
            pending = next
            if waiting { pauseChanged?(true) }
        }
        transition = card != nil && (page == .result || next == .result)
        page = next
        lastActivity = ProcessInfo.processInfo.systemUptime
        panel.resignKey()
        resize()
        scroll.contentView.scroll(to:.zero)
        if required && !hidden && panel.isVisible { panel.orderFrontRegardless() }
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

    // An automatic answer updates the existing view in place. It never opens
    // a page, changes the draft focus or queues a later expansion.
    func previewReply(_ value:FloatingCard) {
        guard home, !closingConversation, pending==nil, value.hasContent else {return}
        card=value
        inlineReply=true
        if expanded {resize()}
        else if conversation {notice(value.summary.components(separatedBy:.newlines).joined(separator:" "))}
    }

    func showCard(_ value:FloatingCard) {
        guard home, pending == nil, value.hasContent else {return}
        inlineReply=false
        card = value
        ball = false
        clearNotice?.cancel()
        notification = ""
        present(.result)
    }

    func clearCard(keepExpanded:Bool=false) {
        if cardOpen && !keepExpanded { present(nil) }
        card = nil
        inlineReply=false
        cardView?.removeFromSuperview()
        cardView = nil
    }

    @objc private func changeCardSize(_ sender:NSMenuItem) {
        guard var card else {return}
        card.size = ["small","medium","large"][sender.tag]
        showCard(card)
    }

    @objc private func removeCard() { clearCard() }
    @objc private func openCard() {
        if let card { showCard(card) }
    }

    @objc func expand() {
        if page != nil {
            present(nil)
            if inlineWriter && panel.isVisible {focusDraft()}
        } else { revealDetail() }
    }

    @objc func revealDetail() {
        if home || conversation {ball=false}
        present(pending ?? .result)
        if page == .result && panel.isVisible && (!homeBusy || writing) { focusDraft() }
    }

    private func focusDraft() {
        panel.makeKey()
        panel.makeFirstResponder(composer.editor)
    }

    private func roll(_ closing:Bool) {
        guard let mask=pillMask else { if closing {collapse()}; return }
        let roll = PanelRoll(mask:mask,art:canopy,controls:[composer,speak,fold],
                             circle:logo.frame,pill:composer.frame,closing:closing)
        rolling = roll
        roll.begin { [weak self,weak roll] in
            guard let self, let roll, self.rolling === roll else {return}
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            self.rolling = nil
            if closing && self.compactInput { self.collapse() }
            roll.stop()
            CATransaction.commit()
        }
    }
    @objc func toggleBall() {
        if rolling != nil {return}
        if writing {foldWriter();return}
        if compactTask && teaching == nil {toggle();return}
        if let guided {
            if hidden {return}
            if paused {do {try guided.resume();paused=false;resize()} catch {NSSound.beep()}}
            else {pauseGuided()}
            return
        }
        if teaching != nil {
            paused.toggle()
            if paused { teaching?.stopKeys(); correction.cancel(); generation += 1 }
            if let lesson=teaching,lesson.resident,let owner=lessonOwner {
                if paused {lesson.stopCapture();session?.mute()}
                else {captureLesson(lesson,owner:owner);session?.toggleMicrophone()}
            }
            if !manualTeaching {pauseChanged?(paused)}
            resize()
            return
        }
        if showingActivity { sharedPause?(); return }
        let animate = panel.isVisible && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if ball && home && page == nil && !hasRow && !stripVisible {
            let area=preferredScreen.visibleFrame
            mirrored = panel.frame.midX < area.midX
            if mirrored {anchor.x=min(area.maxX,panel.frame.minX + min(area.width,444))}
        }
        if !ball {
            if !conversation {stopListening()}
            if compactInput && animate {
                roll(true)
                return
            }
            if compactInput {collapse();return}
        }
        ball.toggle()
        present(nil)
        savePreferences()
        if !ball && panel.isVisible {
            if compactInput && animate {roll(false)}
            focusDraft()
        }
    }

    private func collapse() {
        anchor.x = mirrored ? panel.frame.minX + 54 : panel.frame.maxX
        ball = true
        present(nil)
        savePreferences()
    }

    func stopListening() {
        if session?.microphone==true {session?.mute();return}
        if let guided,guided.listening {guided.unlisten();return}
        if correction.active { correction.cancel() }
        else if recording { onMicrophone?() }
    }

    @objc func display() {
        if hidden && !approved { pauseChanged?(false) }
        hidden = false
        if let restoreItem { NSStatusBar.system.removeStatusItem(restoreItem); self.restoreItem = nil }
        resize()
        if activityLink == nil { panel.orderFrontRegardless() }
        onVisibility?(true)
    }

    func dismiss() {
        if showingActivity { sharedPause?() }
        hidden = true
        if let roll = rolling {
            rolling = nil
            roll.stop()
            if roll.closing && compactInput { collapse() }
        }
        if !conversation {stopListening()}
        if guided != nil {pauseGuided()}
        else if !home && !paused && !finished {
            if approved { pauseForCorrection() }
            else { pauseChanged?(true) }
        }
        panel.orderOut(nil)
        onVisibility?(false)
        updateButtons()
    }

    @objc func closeFloat() {
        dismiss()
        if let onHide { onHide(); return }
        // A standalone MCP helper has no board. Keep a way to resume or cancel.
        guard restoreItem == nil else {return}
        let item = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName:"parachute",accessibilityDescription:appDisplayName)
            ?? NSImage(systemSymbolName:"play.circle",accessibilityDescription:appDisplayName)
        let menu = NSMenu()
        add(menu,"显示悬浮窗",#selector(display))
        add(menu,"停止任务",#selector(stopNow))
        item.menu = menu
        restoreItem = item
    }

    @discardableResult private func add(_ menu:NSMenu,_ name:String,_ action:Selector,
                                         checked:Bool = false,tag:Int = 0) -> NSMenuItem {
        let item = menu.addItem(withTitle:name,action:action,keyEquivalent:"")
        item.target = self
        item.state = checked ? .on : .off
        item.tag = tag
        return item
    }

    @objc private func toggleRememberNotes(){
        guard let teaching,canDemonstrate,let lessonBundle else {return}
        rememberNotes.toggle()
        teaching.topic=rememberNotes ? "记住操作、控件名和解说 · "+lessonBundle : "手把手教 AI · 仅本次会话"
        resize()
    }

    private func moreMenu() -> NSMenu {
        let menu = NSMenu()
        if let teaching {
            if canDemonstrate,let lessonBundle {
                add(menu,"记住操作、控件名和解说（本机 · "+lessonBundle+"）",#selector(toggleRememberNotes),checked:rememberNotes)
            }
            add(menu,"示范一次快捷键",#selector(teachShortcut),checked:teaching.keyMonitor != nil)
        }
        if home && !homeBusy && pending == nil {
            if !recording && submitting == nil { extraMenu?(menu,true) }
            let board = add(menu,linkedToBoard ? "关闭画板" : "打开屏幕画板",#selector(toggleBoard))
            board.image = NSImage(systemSymbolName:"pencil.and.scribble",accessibilityDescription:nil)
        }
        queueMenu?(menu)
        if onTaskDetails != nil {
            add(menu,"显示任务详情",#selector(toggleTaskDetails),checked:TaskDetails.enabled)
        }
        if onSettings != nil {add(menu,"设置…",#selector(openSettings))}
        let settings = menu.addItem(withTitle:"调节",action:nil,keyEquivalent:"")
        settings.image = NSImage(systemSymbolName:"slider.horizontal.3",accessibilityDescription:nil)
        settings.submenu = settingsMenu()
        menu.addItem(.separator())
        if let card, pending == nil {
            if !cardOpen { add(menu,"查看卡片",#selector(openCard)) }
            let sizes = NSMenu()
            for (i,name) in ["小","中","大"].enumerated() {
                add(sizes,name,#selector(changeCardSize(_:)),checked:card.size == ["small","medium","large"][i],tag:i)
            }
            menu.addItem(withTitle:"卡片大小",action:nil,keyEquivalent:"").submenu = sizes
            add(menu,"移除卡片",#selector(removeCard))
            menu.addItem(.separator())
        }
        if !recent.isEmpty && pending == nil { add(menu,"最近指令",#selector(recall)) }
        add(menu,ball ? "打开输入栏" : "收为悬浮球",#selector(toggleBall))
        if !homeBusy && !recording && submitting == nil {
            extraMenu?(menu,false)
        }
        if onHome != nil { add(menu,"打开主窗口",#selector(openHome)) }
        menu.addItem(.separator())
        add(menu,"关闭悬浮窗",#selector(closeFloat))
        return menu
    }
    @objc private func recall() {
        if ball { toggleBall() }
        composer.value = recent
        focusDraft()
    }
    @objc private func showMore() {
        moreMenu().popUp(positioning:nil,at:NSPoint(x:0,y:more.bounds.height),in:more)
    }

    @objc private func toggleKeyFeedback() {
        sharedDefaults.set(!(sharedDefaults.object(forKey:KeyboardFeedback.preference) as? Bool ?? true),forKey:KeyboardFeedback.preference)
        keyFeedback.clear()
    }
    private func settingsMenu() -> NSMenu {
        let menu = NSMenu()
        menu.addItem(withTitle:"识别速率",action:nil,keyEquivalent:"")
        for (index,name) in ["慢 · 2 Hz","常速 · 8 Hz","快 · 12 Hz"].enumerated() {
            add(menu,name,#selector(selectRate(_:)),checked:index == recognitionRate,tag:index)
        }
        menu.addItem(.separator())
        let movement = NSMenu()
        for (index,name) in ["慢","常速","快"].enumerated() {
            add(movement,name,#selector(selectSpeed(_:)),checked:index == speed.selectedSegment,tag:index)
        }
        menu.addItem(withTitle:"操作速度",action:nil,keyEquivalent:"").submenu = movement
        add(menu,"语音结束自动发送",#selector(toggleSend),checked:autoSend)
        if liveCheck != nil { add(menu,"语音反馈",#selector(toggleAnnounce),checked:announce.state == .on) }
        add(menu,"显示快捷键",#selector(toggleKeyFeedback),checked:sharedDefaults.object(forKey:KeyboardFeedback.preference) as? Bool ?? true)
        return menu
    }

    @objc func selectRate(_ item:NSMenuItem) {
        recognitionRate = item.tag
        onRate?(recognitionHz)
        savePreferences()
    }
    @objc private func selectSpeed(_ item:NSMenuItem) { speed.selectedSegment = item.tag; changedPreferences() }
    @objc private func toggleSend() { autoSend.toggle(); savePreferences() }
    @objc private func openSettings(){onSettings?()}
    @objc private func toggleTaskDetails() {onTaskDetails?()}
    @objc private func toggleAnnounce() { announce.performClick(nil) }

    func notice(_ text:String, temporary:Bool = false) {
        clearNotice?.cancel()
        notification = redacted(text)
        resize()
        if temporary {
            clearNotice = Task { [weak self] in
                try? await Task.sleep(for:.milliseconds(2500))
                if !Task.isCancelled { self?.notice("") }
            }
        }
    }

    // Match the live CLI counter and keep the draft intact on overflow.
    static func liveUnits(_ text:String)->Int {
        var count=0,word=false
        for character in text {
            if character.isWhitespace { word=false;continue }
            let ascii=character.isASCII && (character.isLetter || character.isNumber)
            if word && (ascii || "._-".contains(character)) {continue}
            count+=1
            word=ascii
        }
        return count
    }

    func sendDraft(dictated:Bool=false) {
        let raw=composer.value
        let value = raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !hidden, !ball, !value.isEmpty, !composer.editor.hasMarkedText() else {return}
        if let lesson=teaching {
            guard lessonEditor else {return}
            guard !paused, value.count<=240 else {
                lesson.topic=paused ? "请先继续教学" : "教学说明限 240 字，请缩短后再发"
                foldWriter()
                return
            }
            do {
                if let guided {try guided.explain(value)}
                else {lesson.add(["text":value])}
                composer.value=""
                foldWriter()
            } catch {
                lesson.topic=error.localizedDescription
                foldWriter()
            }
            return
        }
        if home, session != nil, submitting==nil, let onCompose,
           VoiceIntent.exits(value) || VoiceIntent.live(value) == .stop {
            if let error=onCompose(value) {notice(error);return}
            composer.value=""
            notice(VoiceIntent.exits(value) ? "正在退出…" : "正在停止当前操作…",temporary:true)
            return
        }
        if correction.active { correction.cancel() }
        if pending != nil { revealDetail(); return }
        guard submitting == nil else {return}
        let capacity = home ? (session == nil ? 1500 : 65536) : 500
        guard raw.utf16.count <= capacity else { notice("尚未提交 · 超出本次容量，已保留原文"); return }
        if let onCompose {
            guard !homeBusy || conversation else { notice("请等当前任务结束后再发送",temporary:true); return }
            let submission = home && session != nil ? raw : value
            if let error = onCompose(submission) { notice(error); return }
            submittedDictation = dictated
            submitting = submission
            pendingTimeout = Task { [weak self] in
                try? await Task.sleep(for:.milliseconds(250))
                guard !Task.isCancelled else {return}
                self?.notice("正在提交…")
                try? await Task.sleep(for:.milliseconds(14750))
                if !Task.isCancelled { self?.acknowledge(error:"未收到回执，请先核对主窗口") }
            }
            return
        } else {
            guard approved, started, !finished, !shortcut else { notice("当前任务暂不能接收补充指令"); return }
            if !paused { pauseForCorrection() }
            edit.stringValue = value
            submit()
        }
        clearSubmitted(value)
    }

    func acknowledge(error:String = "") {
        guard let value = submitting else {return}
        pendingTimeout?.cancel()
        submitting = nil
        guard error.isEmpty else { notice(error); return }
        let keepExpanded=expanded && session != nil
        clearCard(keepExpanded:keepExpanded)
        session?.begin()
        foldWriter()
        homeBusy = true
        title(value)
        show("已收到")
        clearSubmitted(value,keepExpanded:keepExpanded)
    }

    private func clearSubmitted(_ value:String,keepExpanded:Bool=false) {
        recent = redacted(value)
        if composer.value == value || composer.value.trimmingCharacters(in:.whitespacesAndNewlines) == value {
            composer.value = ""
        }
        notice("")
        if keepExpanded {ball=false}
        present(keepExpanded ? .result : nil)
    }

    @objc private func alternative() {
        switch page {
        case .access(let access): access.openSettings()
        case .launch: stopNow()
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
            if editable && value != originalGoal { feedback = value }
            title(value)
            approved = true
            resolve(.launch)
            startRunning()
        case .question:
            let value = (choice.titleOfSelectedItem ?? edit.stringValue).trimmingCharacters(in:.whitespacesAndNewlines)
            guard !value.isEmpty, value.utf16.count<=500 else { NSSound.beep(); return }
            response = value
            edit.stringValue = ""
            resolve(.question)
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
        default: present(nil)
        }
    }

    // Older resident panels cannot render the hand button. Use the existing
    // worker-owned teaching surface for the offer as well as the recording.
    private var workerOffer:Bool {guidedRead != nil && lessonCheck != nil && !paused && pending == nil}
    var guidedBounds:CGRect?
    var guidedRead: GuidedLesson.Read?
    private var guided: GuidedLesson?
    func pauseGuided() {
        guard let guided,!paused else {return}
        paused=true
        generation+=1
        correction.cancel()
        teaching?.speaking=false
        guided.pause()
    }
    private func endGuided(discard:Bool) throws {
        guard let guided,discard || (!guided.busy && ownership?.canTeach==true) else {throw Failure("请等示范结束并松开键鼠")}
        guided.close()
        guided.publish(discard ? "discarded":"review")
        self.guided=nil
        manualTeaching=false
        paused=true
        finishLesson()
        offerTeaching(nil)
        generation+=1
        show("示范已结束 · 仍由你控制")
    }
    func guide(_ req:Request) throws {
        if req.mode=="begin", guided == nil, guidedRead != nil {
            toggleTeaching()
            guard guided != nil else {throw Failure("请先回到教学窗口并重新观察")}
            return
        }
        guard let guided,guided.matches(req) else {throw Failure("教学已更新")}
        switch req.mode {
        case "finish","discard":try endGuided(discard:req.mode=="discard")
        case "pause":pauseGuided()
        case "continue" where paused && !hidden:try guided.resume();paused=false;resize()
        case "listen" where !paused && !hidden && !correction.active:try guided.listen()
        case "unlisten" where guided.listening:guided.unlisten()
        case "shortcut" where !paused && !guided.busy:teachShortcut()
        case "note","cue":try guided.explain(req.note ?? "",cue:req.mode=="cue")
        default:throw Failure("请核对当前教学状态")
        }
    }

    private var lessonCheck: (() throws -> Void)?
    private(set) var manualTeaching = false
    var demonstrated: [JSON] = []

    func offerTeaching(_ check:(() throws -> Void)?) {
        guard !manualTeaching, (lessonCheck == nil) != (check == nil) else {return}
        lessonCheck = check
        activityLink?.enableTeaching(check == nil || guidedRead != nil ? nil : { [weak self] in
            guard let self, !self.manualTeaching else {return}
            self.toggleTeaching()
        })
        resize()
    }

    @objc private func toggleTeaching() {
        if canDemonstrate {
            if let teaching {
                guard !teaching.finishing else{return}
                teaching.finishing=true
                teaching.stopCapture()
                teaching.topic="正在对齐语音和操作…"
                resize()
                Task { [weak self,weak teaching] in
                    guard let self,let teaching else{return}
                    await self.session?.finishTeaching()
                    guard self.teaching===teaching else{return}
                    if let bundle=self.lessonBundle {self.onDemonstration?(bundle,teaching.timeline,self.rememberNotes)}
                    let restore=teaching.resumeMic
                    self.finishLesson()
                    if restore && self.conversation {self.session?.toggleMicrophone()}
                    self.notice("已结束示范 · 等待下一条指令",temporary:true)
                }
            } else {
                foldWriter()
                present(nil)
                rememberNotes=true
                startLearning("录屏与口述 · 本机记忆 · 更多可关闭保存"){ }
            }
            return
        }
        if showingActivity { sharedTeach?(); return }
        guard let check=lessonCheck, let ownership, !finished, pending == nil else {return}
        if guided != nil {
            do {try endGuided(discard:false)} catch {NSSound.beep()}
            return
        }
        if manualTeaching {
            guard let lesson=teaching, !paused, !lesson.speaking, lesson.keyMonitor == nil,
                  ownership.resume() else {NSSound.beep(); return}
            demonstrated=lesson.notes
            manualTeaching=false
            finishLesson()
            offerTeaching(nil)
            generation += 1
            pauseChanged?(false)
            return
        }
        if !paused {yieldToUser()}
        guard paused, !hidden, !ball, page == nil, InputDispatch.count == 0,
              ownership.canTeach, (try? check()) != nil else {
            show("请松开键鼠并回到目标窗口后再示范")
            return
        }
        physicalYield=false
        manualTeaching=true
        paused=false
        if let guidedRead {
            learn("正在学 · 仅当前窗口 · 仅本次")
            if let teaching {
                let capture=GuidedLesson(panel:self,lesson:teaching,check:check,read:guidedRead)
                teaching.keyChanged={ [weak capture] in capture?.publish() }
                guided=capture
                do {try capture.resume()} catch {guided=nil;finishLesson()}
            }
        } else {startLearning("示范点击，或使用麦克风和快捷键教学",allowed:check)}
        if teaching == nil {paused=true;manualTeaching=false;resize()}
    }

    private(set) var teaching: Teaching?
    private var motionDemo = false

    func demoPanel() {
        motionDemo = true
        hidden = false
        ball = false
        let area = preferredScreen.visibleFrame
        anchor = NSPoint(x:area.minX+460,y:area.maxY-16)
        startRunning()
        display()
    }

    func startLearning(_ topic: String, allowed: @escaping () throws -> Void) {
        guard teaching == nil, !hidden, (!ball || conversation), page == nil,
              let owner = NSWorkspace.shared.frontmostApplication else { return }
        onPreview?("",true)
        lessonBundle=owner.bundleIdentifier
        learn(topic)
        guard let lesson = teaching else { return }
        if canDemonstrate,let session {
            lessonOwner=owner
            lesson.resumeMic=session.microphone
            session.mute()
            captureLesson(lesson,owner:owner)
            session.toggleMicrophone()
        }
        lesson.monitor = NSEvent.addGlobalMonitorForEvents(matching:.leftMouseDown) { [weak self, weak lesson] event in
            MainActor.assumeIsolated {
                guard let self, let lesson, self.teaching === lesson, !self.paused,!lesson.finishing,
                      let cg = event.cgEvent, cg.getIntegerValueField(.eventSourceUserData) != eventTag,
                      NSWorkspace.shared.frontmostApplication == owner, !secureInput(owner.processIdentifier),
                      (try? allowed()) != nil else { return }
                var hit: AXUIElement?
                var pid: pid_t = 0
                let point = cg.location
                guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
                      let hit, AXUIElementGetPid(hit,&pid) == .success, pid == owner.processIdentifier else { return }
                if let tile=DisplayLayout.current().tiles.first(where:{$0.rect.contains(point)}) {lesson.click(point,in:tile.rect,hit:hit)}
                self.resize()
            }
        }
    }

    @objc private func teachShortcut() {
        guard let lesson=teaching,!paused,let owner=NSWorkspace.shared.frontmostApplication else{return}
        if lesson.keyMonitor != nil {lesson.stopKeys();resize();return}
        lesson.watchKeys { [weak self,weak lesson] event in
            guard let self,let lesson,self.teaching===lesson,!self.paused,
                  NSWorkspace.shared.frontmostApplication==owner,!secureInput(owner.processIdentifier),
                  let cg=event.cgEvent,cg.getIntegerValueField(.eventSourceUserData) != eventTag,
                  !event.isARepeat, event.modifierFlags.contains(.command) || event.modifierFlags.contains(.control),
                  let key=keys.first(where:{$0.value==event.keyCode})?.key,
                  !["q","delete","backspace","enter"].contains(key) else{return}
            let flags:[(NSEvent.ModifierFlags,String)]=[(.command,"cmd"),(.control,"ctrl"),(.option,"alt"),(.shift,"shift")]
            let mods=flags.compactMap{ event.modifierFlags.contains($0.0) ? $0.1:nil }
            if let guided=self.guided {guided.shortcut(key,mods);return}
            lesson.add(["shortcut":["key":key,"modifiers":mods] as JSON])
            self.resize()
        }
        resize()
    }

    func learn(_ topic: String) {
        if teaching == nil {
            // Never turn a pending command into teaching data or leave an
            // unfinished explanation in the command editor after a lesson.
            foldWriter()
            commandDraft=composer.value
            composer.value=""
            session?.learning(true)
            let lesson = Teaching()
            teaching = lesson
            if !SpeechSource.cli && (serviceGlow == nil || !sharedDefaults.bool(forKey:EdgeGlow.preference)) {
                lesson.glow.update(enabled: true, busy: true)
            }
            let label = lesson.caption
            label.font = .systemFont(ofSize: 16, weight: .semibold)
            label.textColor = .systemIndigo
            headline.superview?.addSubview(label)
        }
        teaching?.topic = String(topic.prefix(80))
        show(topic)
        resize()
    }

    private func layoutLesson(_ w: CGFloat) {
        guard !ball, page == nil, motionDemo || teaching != nil else { return }
        composer.isHidden = true
        more.isHidden = true
        fold.isHidden = true
        openDetail.isHidden = true
        primary.isHidden = motionDemo
        speak.isHidden = motionDemo && teaching == nil
        speak.frame.origin.x = w-46
        status.frame.size.width = w-(motionDemo ? 76 : 112)
        if let lesson = teaching {
            headline.isHidden = true
            lesson.caption.frame = NSRect(x:54,y:16,width:w-108,height:23)
            lesson.caption.stringValue = "OpenSkydive   ·   AI 正在学习"
            if lesson.speaking { lesson.caption.stringValue += "   ·   正在听" }
            else if lesson.revision > 0 { lesson.caption.stringValue += "   ·   已收到 \(lesson.revision) 条教学" }
            status.stringValue = lesson.topic
            status.toolTip = lesson.topic
            status.textColor = .labelColor
            speak.toolTip = recording ? "停止收音" : "语音教学"
        } else {
            headline.isHidden = false
            headline.frame = NSRect(x:54,y:16,width:w-76,height:23)
            headline.stringValue = "OpenSkydive   ·   实时演示"
        }
        (panel.contentView as? ControlSurface)?.learning = teaching != nil
    }

    func finishLesson() {
        guard let lesson = teaching else { return }
        guided?.close()
        guided=nil
        foldWriter()
        composer.value=commandDraft ?? ""
        commandDraft=nil
        if lesson.resident {session?.mute()}
        teaching = nil
        lessonOwner=nil
        lessonBundle=nil
        rememberNotes=false
        if session != nil {paused=false}
        lesson.close()
        session?.learning(false)
        if liveCheck == nil { correction.cancel(); setRecording(session?.listening==true) }
        message = "正在核对操作目标"
        (panel.contentView as? ControlSurface)?.learning = false
        resize()
    }

    func lessonResult(_ revision: Int?) -> JSON {
        guard let lesson = teaching else { return ["accepted":false] }
        let accepted = !paused && !lessonEditor && lesson.keyMonitor == nil && !lesson.speaking && revision == lesson.revision
        let result: JSON = ["accepted":accepted, "revision":lesson.revision,
                            "notes":lesson.notes, "speaking":lessonEditor || lesson.speaking || lesson.keyMonitor != nil]
        if accepted { finishLesson() }
        return result
    }

    private func teachByVoice() {
        if let guided {
            if guided.listening {guided.unlisten();return}
            if paused {return}
        }
        guard let lesson = teaching else { return }
        if correction.active { correction.toggle(); return }
        let voiceGeneration=generation
        lesson.speaking = true
        guided?.publish()
        resize()
        correction.transcribe = { [weak self, weak lesson] text, final in
            guard let self, let lesson, self.teaching === lesson, self.generation==voiceGeneration, final, !text.isEmpty else { return }
            if ["停止","取消","停一下","暂停","别动"].contains(text.trimmingCharacters(in:.punctuationCharacters)) {
                self.pauseGuided()
                if self.guided == nil {self.paused=true;self.resize()}
                return
            }
            if let guided=self.guided {
                guard !self.paused else {return}
                do {try guided.explain(String(text.prefix(240)))} catch {self.pauseGuided()}
                return
            }
            lesson.add(["voice":String(text.prefix(240))])
            self.resize()
        }
        correction.changed = { [weak self, weak lesson] _, error in
            guard let self, let lesson, self.teaching === lesson else { return }
            lesson.speaking = self.correction.active
            self.guided?.publish()
            self.setRecording(self.correction.capturing)
            if !error.isEmpty { lesson.topic = error }
            self.resize()
        }
        correction.toggle()
    }

    func startRunning() {
        guard approved, !started else {return}
        started = true
        show("正在查看屏幕…")
        resize()
    }

    private func pauseForCorrection() {
        keyFeedback.clear()
        finishLesson()
        clearAnnotation()
        pointer.hide()
        paused = true
        generation += 1
        pauseChanged?(true)
        onPause?()
        changedPreferences()
        resize()
    }

    @objc func toggle() {
        if conversation || teaching != nil {openWriter();return}
        if manualTeaching {return}
        lastActivity = ProcessInfo.processInfo.systemUptime
        guard !home, !hidden else { return }
        if !approved {
            if page == .launch { applyPage() } else { present(pending ?? .launch) }
        } else if !started { startRunning() }
        else if !paused { pauseForCorrection() }
        else { submit() }
    }

    @objc func submit() { submitCorrection(fromHost:false) }

    func submitCorrection(fromHost:Bool) {
        guard paused, !manualTeaching else { return }
        if fromHost && (pending != nil || correction.active || !edit.stringValue.isEmpty || hidden) { return }
        if let ownership, ownership.surrendered, !ownership.resume(fromHost:fromHost) {
            show("请先松开键鼠，若监听已失效请停止任务")
            return
        }
        correction.cancel()
        lastActivity = ProcessInfo.processInfo.systemUptime
        let note = pending == .question ? "" : String(edit.stringValue.prefix(500)).trimmingCharacters(in:.whitespacesAndNewlines)
        feedback = note.isEmpty ? nil : note
        if let feedback { title(feedback) }
        if pending != .question { edit.stringValue = "" }
        paused = false
        changedPreferences()
        if !waiting { pauseChanged?(false) }
        physicalYield=false
        resize()
        show("已继续 · 等待最新画面")
        if let onResume {
            feedback = nil
            onResume(note)
        }
    }

    @objc func dictate() {
        guard speak.isEnabled else {return}
        if let session,home,!correction.active {
            session.toggleMicrophone()
            return
        }
        if liveCheck == nil && teaching != nil { teachByVoice(); return }
        lastActivity = ProcessInfo.processInfo.systemUptime
        if correction.active { correction.toggle(); return }
        if recording || liveCheck != nil { onMicrophone?(); return }
        if !home && !started { startRunning() }
        if !home && !paused { pauseForCorrection() }
        notice("")
        let prefix = composer.value
        correction.transcribe = { [weak self] text, final in
            self?.transcription(prefix:prefix,text:text,final:final)
        }
        var cloudNotice = false
        correction.changed = { [weak self] status,error in
            guard let self else {return}
            self.setRecording(self.correction.capturing)
            if self.correction.recordingCloud {cloudNotice = true}
            if !error.isEmpty { self.notice(error) }
            else if cloudNotice { self.notice(status ?? "") }
        }
        correction.toggle()
    }

    func transcription(prefix:String,text:String,final:Bool) {
        guard !hidden, !ball, submitting == nil else { return }
        composer.value = prefix + text
        if final && autoSend && !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
            sendDraft(dictated:prefix.isEmpty)
        }
    }

    @objc func stopNow() {
        if conversation {endConversation();return}
        if let activityLink {activityLink.endConversation()}
        if showingActivity { sharedStop?(); return }
        finishLesson()
        correction.cancel()
        if home { onCancelTask?(); return }
        clearAnnotation()
        pointer.hide()
        if let onEnd {
            onEnd()
            panel.orderOut(nil)
            return
        }
        if let onStop {
            if !paused && !finished { pauseForCorrection() }
            onStop()
            return
        }
        terminateHelper()
    }

    func show(_ message: String) {
        self.message = redacted(message)
        updateStatus()
        if page == .result { explanation.stringValue = detailText }
    }

    private var detailText: String {
        var parts = steps
        if !result.isEmpty { parts.append(result) }
        if parts.isEmpty && !home { parts.append(message) }
        if parts.isEmpty { parts.append(homeBusy ? "等待任务进度…" : "输入任务，按回车发送。按 Shift + 回车换行。") }
        return parts.joined(separator:"\n")
    }

    func activity(_ note:String, completed:Int, round:Int?, final:Bool) {
        if let round { self.round = round }
        step = completed + (final ? 0 : 1)
        finished = final
        show(note)
        if steps.last != message { steps = Array((steps + [message]).suffix(10)) }
        if final || page == .result { resize() }
        if final { changedPreferences() }
    }

    func setIdle(_ name:String, detail:String, preview:String = "", busy:Bool = false,
                 completion:String = "", error:String = "", history:[String] = [], stopped:Bool = false) {
        if closingConversation {return}
        if busy && !homeBusy && !closingConversation {
            if teaching != nil {finishLesson()}
            session?.begin()
        }
        let ended = homeBusy && !busy
        if busy && !homeBusy && submitting == nil { notification = "" }
        steps = history.suffix(10).map(redacted)
        homeBusy = busy
        title(name)
        result = redacted(preview)
        show(detail)
        defer { lastError = error }
        if submitting != nil { resize() }
        else if !error.isEmpty && error != lastError { notice(error) }
        else if ended || !completion.isEmpty { notice(completion.isEmpty ? (stopped ? "已停止" : "已完成") : completion, temporary:true) }
        else { resize() }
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
        while paused || manualTeaching { try await Task.sleep(for:.milliseconds(50)) }
    }

    func check() async throws {
        if ownership?.surrendered == true, InputOwnership.commandRevision != nil {
            throw Failure("用户已接管，请重新观察")
        }
        try await waitUntilResumed()
        // Tiny pointer drift only defers posting, it is not an error.
        while ownership?.inMotion == true { try await Task.sleep(for:.milliseconds(30)) }
        if pending == nil && teaching == nil { try ownership?.check() }
        try liveCheck?()
        if feedback != nil { throw Failure("用户已接管，请重新观察") }
    }

    func covers(_ point: CGPoint) -> Bool {
        if let activityLink { return activityLink.covers(point) }
        return panel.frame.contains(CGPoint(x: point.x, y: CGDisplayBounds(CGMainDisplayID()).height - point.y))
    }
}
