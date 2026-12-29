import Combine
import Darwin
import SwiftUI

@MainActor
final class AssistantModel: ObservableObject {
  @Published var data = Snapshot()
  @Published var deferred: [DeferredTask] = []
  @Published var compact = false
  @Published var fullScreen = false
  var toggleFullScreen: () -> Void = {}
  @Published var section = "tasks"
  var output:(JSON)->Void = reply
  @Published var speechSettings = false
  @Published var permissions = false
  let reader = Reader()
  var voiceHint: String {
    SpeechSource.input != .system ? SpeechSource.input.title + " · 点停止上传" : "本机听写 · 停顿提交"
  }
  func speak(_ text: String) {
    reader.speak(text) { [weak self] in self?.notice = $0 }
  }
  @Published var boardBackground=5
  @Published var boardElements=15
  @Published var boardPath=""
  @Published var boardActive=false
  func changeBoard(background:Int?=nil,elements:Int?=nil) {
    if let background {boardBackground=background}
    if let elements {boardElements=elements}
    reply(["op":"boardSettings","background":boardBackground,"elements":boardElements])
  }
  func showInk(_ plan:InkPlan,id:String?=nil) {
    reader.stop()
    if !["close","save"].contains(plan.kind) {hide()}
    do {try ScreenInk.shared.show(plan,id:id)} catch {notice="画板启动失败";show()}
  }
  @Published var query = ""
  @Published var goal = ""
  @Published var showAdvancedInput = false
  var revealSteps: () -> Void = {}
  @Published var mode = "guide"
  @Published var receipt = ""
  @Published var live = RealtimeConfig.load()
  let voice = VoiceInput()
  @Published var transcript: String?
  @Published var notice = ""
  let shortcut = Shortcut()
  @Published var miniVisible = false
  @Published var panelJob: String?
  @Published var panelPaused = false
  @Published var panelWaiting = false
  @Published var showTaskDetails = TaskDetails.enabled {
    didSet { TaskDetails.enabled = showTaskDetails }
  }
  @Published var edgeGlowEnabled = UserDefaults.standard.bool(forKey: EdgeGlow.preference) {
    didSet {
      UserDefaults.standard.set(edgeGlowEnabled, forKey: EdgeGlow.preference)
      if SpeechSource.cli { StandaloneFloat.post(StandaloneFloat.glowChanged,"refresh") }
    }
  }
  var taskAnimating: Bool {
    guard let job = running, !panelPaused, !panelWaiting else { return false }
    return job.duplex != true || panelJob == job.id
  }
  var edgeGlowBusy: Bool { taskAnimating }
  var panelQuestion = false
  func panelAction(_ action:String, note:String = "") {
    guard let panelJob else {return}
    reply(["op":"panel","action":action,"id":panelJob,"note":note])
  }
  var revealMini: () -> Void = {}
  var revealCard: (FloatingCard) -> Void = { _ in }
  var dismissMini: () -> Void = {}
  init() {
    voice.changed = { [weak self] partial, problem in
      self?.transcript = partial
      self?.notice = problem
      if !problem.isEmpty { self?.showInputOptions() }
    }
    voice.submit = { [weak self] intent in self?.handle(intent) }
  }
  private func showInputOptions() {
    section = "settings"
    showAdvancedInput = true
    show()
  }
  func handle(_ intent: VoiceIntent) {
    switch intent {
    case .board: revealSteps()
    case .pause: if !data.held { emit("hold") }
    case .resume: if data.held { emit("hold") }
    case .stop: if let job = running { emit("cancel", id: job.id) }
    case .discard: break
    case .task(let text, _):
      let draft = !goal.isEmpty || !receipt.isEmpty
      goal += (goal.isEmpty ? "" : " ") + text
      if canAdd && !draft {
        add(spoken:true)
        if !data.held && running == nil { hide() } else { revealMini() }
      } else {
        notice = draft ? "已补充到草稿，核对后点加入队列。" : "请检查模型和模式，再加入队列。"
        showInputOptions()
      }
    }
  }
  var show: () -> Void = {}
  var hide: () -> Void = {}
  var running: Job? { data.jobs.first { $0.state == "running" } }
  func emit(_ op: String, id: String = "") {
    reply(["op": op, "id": id])
  }
  func submitFloating(_ text:String,dictated:Bool=false) -> String? {
    guard transcript == nil else { return "请先结束当前语音输入" }
    guard !data.held else {return "队列已暂停，请右击浮窗选择「继续队列」"}
    guard mode != "control" || !data.blocked else {return "系统输入已禁用"}
    var payload:JSON = ["op":"floatTask","mode":mode,"goal":text,"until":"","submissionId":UUID().uuidString]
    if live.model != nil { payload["liveRevision"]=live.revision.uuidString }
    else { payload["hostOnly"]=true }
    if dictated { payload["dictated"]=true; payload["speechSource"]=SpeechSource.input.rawValue }
    output(payload)
    return nil
  }

  func add() { add(spoken:false) }
  private func add(spoken:Bool) {
    guard canAdd else { return }
    notice = ""
    var payload: JSON = [
      "op": spoken ? "voiceTask" : "add", "goal": goal, "mode": mode, "until": mode == "control" ? receipt : "",
    ]
    if live.model != nil { payload["liveRevision"]=live.revision.uuidString }
    else { payload["hostOnly"]=true }
    if spoken {payload["speechSource"]=SpeechSource.input.rawValue}
    reply(payload)
    goal = ""
    receipt = ""
    query = ""
  }
  var canAdd: Bool {
    transcript == nil && !goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && goal.utf16.count <= 1500 && receipt.utf16.count <= 160
      && (mode != "control" || !data.blocked)
  }
}

struct Mic: View {
  @ObservedObject var model: AssistantModel
  var body: some View {
    let active = model.transcript != nil
    let uploading = model.voice.recordingCloud
    Button {
      model.reader.stop()
      model.voice.toggle()
    } label: {
      Image(systemName: uploading ? "stop.fill" : active ? "xmark" : "waveform")
        .font(.system(size: 16, weight: .medium)).foregroundStyle(Color.white)
        .frame(width: 34, height: 34).background(active ? Color.red : lime, in: Circle())
    }.buttonStyle(.plain).disabled(model.running?.duplex == true)
      .accessibilityLabel(uploading ? "停止并上传录音" : active ? "取消收音" : "语音下达任务")
  }
}

struct AdvancedTaskInput: View {
  @ObservedObject var model: AssistantModel
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if let live = model.live.model {
        Label(live.title + " · 发送任务和相关屏幕截图",systemImage:"cloud")
          .foregroundStyle(.secondary).font(.callout)
      } else {
        Label("宿主模式 · 浮窗可执行打开应用等快捷操作。复杂任务请在 Codex 或 Claude 中使用 OpenSkydive。",systemImage:"desktopcomputer")
          .foregroundStyle(.secondary).font(.callout).fixedSize(horizontal:false,vertical:true)
      }
      HStack(spacing: 14) {
        Mic(model: model)
        if let text = model.transcript {
          Text(text).font(.system(size: 18)).foregroundStyle(lime).lineLimit(2)
          Spacer()
          Text(model.voiceHint).foregroundStyle(faded)
        } else {
          TextField("点声波说「标出保存按钮」，或在这里输入…", text: $model.goal, axis: .vertical)
            .lineLimit(2...3).textFieldStyle(.plain).font(.system(size: 18))
        }
      }
      if model.mode == "control" {
        TextField("可选回执 · 操作成功后才会出现的屏幕文字", text: $model.receipt).textFieldStyle(.plain)
      }
      HStack(spacing: 12) {
        Picker("模式", selection: $model.mode) {
          Text("仅指引").tag("guide")
          Text("允许操作").tag("control")
        }.labelsHidden().frame(width: 112)
        Spacer()
        if model.live.model == nil {
          Button("复制给宿主") {
            let clipboard = NSPasteboard.general
            clipboard.clearContents()
            clipboard.setString("请用 OpenSkydive " + (model.mode == "guide" ? "仅指引，不点击。" : "按授权逐步操作并核对结果。") + model.goal, forType:.string)
            model.notice = "已复制，请粘贴到宿主对话中。"
          }.disabled(!model.canAdd)
        }
        Button(action: model.add) {
            Label("加入队列", systemImage: "plus").font(.system(size: 14, weight: .medium))
              .padding(.horizontal, 15).frame(height: 34).foregroundStyle(Color.white)
              .background(
                lime.opacity(model.canAdd ? 1 : 0.45), in: RoundedRectangle(cornerRadius: 8))
          }.buttonStyle(.plain).disabled(!model.canAdd)
      }
      if model.data.blocked && model.mode == "control" {
        Text("DSH 已禁用系统输入").foregroundStyle(.orange)
      }
    }.padding(.top, 10)
  }
}

private struct Board: View {
  @Environment(\.colorScheme) private var scheme
  @ObservedObject var model: AssistantModel
  var body: some View {
    HStack(spacing: 0) {
      SideMenu(model: model)
      HarnessView(model: model).id(model.section)
    }.frame(
      minWidth: 800, idealWidth: 1180, maxWidth: .infinity, minHeight: 620, idealHeight: 780,
      maxHeight: .infinity
    )
    .background { ConfigurationBackground().ignoresSafeArea() }
    .foregroundStyle(.primary).tint(configurationTint)
    .onChange(of: scheme, initial: true) { Brand.setDockIcon(scheme) }
    .sheet(isPresented: $model.permissions) { PermissionSettings().configurationSheet() }
    .sheet(isPresented: $model.speechSettings) {
      CLISpeechSettings().configurationSheet()
    }
  }
}

@MainActor
final class AssistantHost: NSObject, NSWindowDelegate, NSApplicationDelegate {
  private let model = AssistantModel()
  private let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
    styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
    backing: .buffered, defer: false)
  private lazy var companion = Controls(goal:"",control:true,image:false,local:true,
                                        screen:NSScreen.main ?? NSScreen.screens[0],visible:false,submitted:true)
  private var mini: FloatingPanel { companion.panel }
  private var updates: AnyCancellable?
  private let edgeGlow = EdgeGlow()
  private let taskActivities = TaskActivityHost()
  private var recording = false
  private var keepMini = false
  private var temporaryMini = false
  private var activeFeedback = false
  private func syncFeedback() {
    let busy = companion.hasTaskActivity
    let mic=companion.session?.microphone==true
    muteItem?.isHidden = !mic
    stopItem?.isHidden = companion.session?.active != true
    if mic != menuRecording {
      menuRecording=mic
      item?.button?.image = mic ? NSImage(systemSymbolName:"mic.fill",accessibilityDescription:"持续收音已开启") : Brand.menu
      item?.button?.toolTip = mic ? "OpenSkydive · 持续收音已开启" : appDisplayName
    }
    if busy && queuedCard != nil && model.running==nil && !companion.hasRemoteActivity,
       let card=queuedCard,companion.pending==nil,model.panelJob==nil,standalone==nil {
      queuedCard=nil
      showCard(card)
    }
    guard busy != activeFeedback else { return }
    activeFeedback = busy
    guard standalone == nil, model.panelJob == nil else {return}
    if !busy, let card = queuedCard { showCard(card); return }
    if busy && !mini.isVisible {
      temporaryMini = true
      companion.display()
    } else if !busy && temporaryMini {
      temporaryMini = false
      companion.dismiss()
    }
  }
  private var suppressed = UserDefaults.standard.bool(forKey:"float.closed")
  private var lastJob:String?
  private var queuedCard:FloatingCard?
  private var floatingJob:String?
  private let pageReply=PageReply()
  private var detailsItem:NSMenuItem?
  @objc private func toggleDetails(){ model.showTaskDetails.toggle() }
  private func syncDetails(){
    detailsItem?.state=model.showTaskDetails ? .on : .off
    guard SpeechSource.cli,let plan=model.data.taskPlan,
          let job=model.data.jobs.first(where:{$0.id==plan.id}) else {
      companion.setTaskPlan(nil)
      return
    }
    var reason=""
    if !job.active && plan.steps.isEmpty {
      reason=job.state=="done" ? "本轮没有桌面操作" : "未生成可执行步骤"
    }
    if !job.active && job.state != "done" && !job.detail.isEmpty && !plan.steps.contains(where:{$0.detail==job.detail}) {
      reason += (reason.isEmpty ? "" : " · ")+job.detail
    }
    companion.setTaskPlan(TaskPresentation(plan:plan,goal:companion.redacted(plan.original),
      label:job.label,reason:reason,showList:model.showTaskDetails))
  }
  private var taskAnswer:String?
  private var standalone: DispatchSourceProcess?
  private var item: NSStatusItem?
  private var menuRecording=false
  private var muteItem:NSMenuItem?
  private var stopItem:NSMenuItem?
  @objc private func muteSession(){companion.session?.mute()}
  @objc private func stopSession(){companion.endConversation()}
  private var hideAfterFullScreen = false

  static func editMenu() -> NSMenu {
    let menu = NSMenu(title: "编辑")
    for (title, action, key) in [
      ("剪切", #selector(NSText.cut(_:)), "x"), ("复制", #selector(NSText.copy(_:)), "c"),
      ("粘贴", #selector(NSText.paste(_:)), "v"), ("全选", #selector(NSText.selectAll(_:)), "a"),
    ] {
      menu.addItem(withTitle: title, action: action, keyEquivalent: key)
    }
    return menu
  }

  private func addMenu() {
    let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item = status
    status.button?.image = Brand.menu
    status.button?.toolTip = appDisplayName
    let menu = NSMenu()
    // The accessory app also needs a main menu so AppKit can route editing shortcuts
    // to the active field editor, including a secure field inside a sheet.
    let main = NSMenu()
    main.addItem(withTitle: appDisplayName, action: nil, keyEquivalent: "").submenu = NSMenu()
    main.addItem(withTitle: "编辑", action: nil, keyEquivalent: "").submenu = Self.editMenu()
    NSApp.mainMenu = main
    model.shortcut.show = { [weak self] in
      guard let self else {return}
      if self.model.miniVisible { self.closeMini() } else { self.showMini() }
    }
    model.shortcut.install(model.shortcut.current)
    menu.addItem(withTitle:"Live 模型",action:#selector(modelSettings),keyEquivalent:"").target = self
    menu.addItem(withTitle:"设置…",action:#selector(generalSettings),keyEquivalent:",").target = self
    for (title, action) in [
      ("屏幕画板…",#selector(boardSettings)), ("显示浮窗", #selector(showMini)), ("关闭浮窗", #selector(closeMini)),
      ("退出 " + appDisplayName, #selector(quit)),
    ] {
      let entry = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
      entry.target = self
    }
    if SpeechSource.cli {
      detailsItem=menu.insertItem(withTitle:"显示任务详情",action:#selector(toggleDetails),keyEquivalent:"",at:0)
      detailsItem?.target=self
      detailsItem?.state=TaskDetails.enabled ? .on : .off
      muteItem=menu.insertItem(withTitle:"关麦，保持任务运行",action:#selector(muteSession),keyEquivalent:"",at:0)
      stopItem=menu.insertItem(withTitle:"停止任务",action:#selector(stopSession),keyEquivalent:"",at:1)
      for control in [muteItem,stopItem] {control?.target=self;control?.isHidden=true}
    }
    status.menu = menu
  }
  @objc private func boardSettings() {
    model.section="board"
    show()
  }
  @objc private func generalSettings() {
    model.voice.cancel()
    model.section = "settings"
    show()
  }
  @objc private func modelSettings() {
    model.section="models"
    show()
  }
  private func addQueueControls(to menu:NSMenu) {
    let active=model.data.jobs.filter { $0.active }
    guard model.data.held || !active.isEmpty else {return}
    let toggle=menu.addItem(withTitle:model.data.held ? "继续队列" : "暂停队列",action:#selector(toggleQueue(_:)),keyEquivalent:"")
    toggle.representedObject=model.data.held
    toggle.target=self
    if !active.isEmpty {
      let actions=NSMenu()
      for job in active {
        let title=String(companion.redacted(job.goal).replacingOccurrences(of:"\n",with:" ").prefix(40))
        let entry=actions.addItem(withTitle:job.label+" · "+title,action:#selector(cancelJob(_:)),keyEquivalent:"")
        entry.target=self
        entry.representedObject=job.id
      }
      menu.addItem(withTitle:"取消单项任务",action:nil,keyEquivalent:"").submenu=actions
    }
    menu.addItem(.separator())
  }
  @objc private func toggleQueue(_ item:NSMenuItem) {
    guard item.representedObject as? Bool == model.data.held else {return}
    model.emit("hold")
  }
  @objc private func cancelJob(_ item:NSMenuItem) {
    guard let id=item.representedObject as? String,
          let job=model.data.jobs.first(where:{$0.id==id && $0.active}) else {return}
    model.emit("cancel",id:job.id)
  }
  @objc private func quit() { NSApp.terminate(nil) }
  func applicationWillTerminate(_ notification: Notification) {
    ScreenInk.shared.close()
    updates?.cancel()
    edgeGlow.stop()
    model.voice.cancel()
    // Closing the native process closes the worker pipe and cancels the queue.
  }
  private func publishPreferences() {
    var fields = companion.preferences.fields
    fields["hidden"] = suppressed && !temporaryMini
    fields["recording"] = recording
    reply(["op":"panel","action":"preferences","panel":fields])
  }

  private func showCard(_ card:FloatingCard) {
    guard card.hasContent else {return}
    if model.panelJob != nil || standalone != nil || model.running != nil || companion.pending != nil || companion.hasRemoteActivity {
      queuedCard = card
      return
    }
    queuedCard = nil
    showMini()
    companion.showCard(card)
  }

  private func syncMini() {
    syncDetails()
    let active = model.transcript != nil
    if recording != active {
      recording = active
      companion.setRecording(active || companion.session?.listening==true)
      publishPreferences()
    }
    if let run = model.running { pageReply.dismiss(); lastJob = run.id }
    guard model.panelJob == nil else { return }
    let current = model.running?.goal
    let detail = [model.transcript ?? "",active ? "正在听" : "",model.running?.label ?? ""]
                  .first(where:{!$0.isEmpty}) ?? ""
    let ended = model.data.jobs.first { $0.id == lastJob && !$0.active }
    if ended != nil { lastJob = nil }
    let stopped = ended?.result == "user-stopped"
    let completion = ended.map { job in
      job.result == "user-stopped" || job.state == "cancelled" ? (companion.session?.active==true ? "本步已打断 · 等待下一条指令":"已停止") :
        [job.label,job.detail].filter{!$0.isEmpty}.joined(separator:" · ")
    } ?? ""
    var warning = model.data.error
    if ended?.state == "review" || (ended?.state == "interrupted" && ended?.result != "user-stopped") {
      warning = completion
    }
    var preview=""
    if current==nil,let ended,let answer=ended.answer,!PageReply.needsSpace(answer),
       FloatingCard(title:ended.label,summary:answer).hasContent { preview=answer }
    companion.setIdle(current ?? "", detail:detail, preview:preview,
                      busy:model.running != nil,
                      completion:completion,error:warning,history:[],stopped:stopped)
    guard model.running == nil, standalone == nil else { return }
    if let id = floatingJob, let job = model.data.jobs.first(where:{$0.id == id && !$0.active}) {
      floatingJob = nil
      if !suppressed, job.state == "done", UserDefaults.standard.bool(forKey:"autoSpeak") {
        let answer = taskAnswer ?? job.answer ?? ""
        model.reader.speak(answer.isEmpty ? job.label : answer) { [weak self] in self?.companion.notice($0) }
      }
      // Keep ordinary task replies out of the explicit report queue, even
      // when a user folds the panel while a worker is returning its result.
      let inlineApproval = model.data.taskPlan?.id == id && model.data.taskPlan?.canApprove == true
      if !inlineApproval, let text = taskAnswer ?? job.answer, !suppressed,
         job.state == "done" || job.state == "review" {
        let card=FloatingCard(title:job.label,summary:text)
        if card.hasContent && PageReply.needsSpace(text) {
          pageReply.show(companion.redacted(text),beside:mini)
        } else {
          companion.previewReply(card)
        }
      }
      taskAnswer = nil
    }
    if let value = queuedCard, companion.pending == nil { showCard(value) }
  }

  private func stopMicrophone() {
    if model.voice.active { model.voice.cancel() }
  }

  private func panelEvent(_ event:String, _ flags:JSON) {
    guard let id = flags["id"] as? String else {return}
    switch event {
    case "state":
      guard model.running?.id == id else {return}
      let attached = model.panelJob != id
      pageReply.dismiss()
    companion.suspendedFeedback = true
      model.panelJob = id
      model.panelPaused = flags["paused"] as? Bool == true
      model.panelWaiting = flags["waiting"] as? Bool == true
      model.panelQuestion = flags["question"] as? Bool == true
      if let values = flags["panel"] as? JSON, let data = try? JSONSerialization.data(withJSONObject:values),
         let prefs = try? JSONDecoder().decode(PanelPreferences.self,from:data) {
        companion.apply(prefs)
      }
      if companion.pending == nil { mini.orderOut(nil) }
      if attached {
        if !recording && companion.session?.microphone != true { companion.stopListening() }
        model.miniVisible = !suppressed
        if suppressed && !temporaryMini { model.panelAction("hide") }
      }
    case "closed" where id == model.panelJob:
      model.panelJob = nil
      companion.suspendedFeedback = standalone != nil
      model.panelPaused = false
      model.panelWaiting = false
      model.panelQuestion = false
      model.miniVisible = false
      if temporaryMini && !activeFeedback { temporaryMini = false; companion.dismiss() }
      if !suppressed && (keepMini || !window.isVisible) { showMini() }
    case "home" where id == model.panelJob: modelSettings()
    case "microphone" where id == model.panelJob: stopMicrophone()
    case "hide" where id == model.panelJob: closeMini()
    case "stop" where id == model.panelJob: model.emit("cancel",id:id)
    default: break
    }
  }

  @objc private func standaloneState(_ event:Notification) {
    guard let pid = event.userInfo?["pid"] as? Int32, pid != getpid(),
          let app = NSRunningApplication(processIdentifier:pid),
          app.bundleIdentifier == Bundle.main.bundleIdentifier,
          let state = event.object as? String, ["visible","hidden"].contains(state) else {return}
    if !model.shortcut.error.isEmpty { model.shortcut.install(model.shortcut.current) }
    if standalone?.handle != UInt(pid) {
      standalone?.cancel()
      let source = DispatchSource.makeProcessSource(identifier:pid,eventMask:.exit,queue:.main)
      source.setEventHandler { [weak self] in
        guard let self, self.standalone?.handle == UInt(pid) else {return}
        self.standalone?.cancel()
        self.standalone = nil
        self.companion.suspendedFeedback = self.model.panelJob != nil
        self.suppressed = UserDefaults.standard.bool(forKey:"float.closed")
        self.model.miniVisible = false
        if self.temporaryMini && !self.activeFeedback {
          self.temporaryMini = false
          self.companion.dismiss()
        }
        if let card = self.queuedCard { self.showCard(card) }
        else if !self.suppressed && self.keepMini { self.showMini() }
        else if self.activeFeedback && self.model.panelJob == nil {
          self.temporaryMini = true
          self.companion.display()
        }
      }
      standalone = source
      source.resume()
    }
    pageReply.dismiss()
    companion.suspendedFeedback = true
    suppressed = state == "hidden"
    if suppressed { keepMini = false }
    model.miniVisible = !suppressed
    if companion.session?.microphone != true { companion.stopListening() }
    mini.orderOut(nil)
    publishPreferences()
  }

  @objc private func showMini() {
    temporaryMini = false
    suppressed = false
    UserDefaults.standard.set(false,forKey:"float.closed")
    keepMini = true
    model.miniVisible = true
    publishPreferences()
    if model.panelJob != nil { model.panelAction("show");return }
    StandaloneFloat.post(StandaloneFloat.request,"show")
    if standalone != nil {return}
    syncMini()
    companion.display()
  }
  @objc private func closeMini() {
    pageReply.dismiss()
    temporaryMini = false
    queuedCard = nil
    floatingJob = nil
    suppressed = true
    UserDefaults.standard.set(true,forKey:"float.closed")
    keepMini = false
    stopMicrophone()
    model.reader.stop()
    companion.dismiss()
    publishPreferences()
    model.panelAction("hide")
    StandaloneFloat.post(StandaloneFloat.request,"hide")
    model.miniVisible = false
  }
  private func hideBoard() {
    if !suppressed { showMini() }
    if window.styleMask.contains(.fullScreen) {
      guard !hideAfterFullScreen else { return }
      hideAfterFullScreen = true
      window.toggleFullScreen(nil)
    } else {
      window.orderOut(nil)
    }
  }
  private var lock: Int32 = -1
  #if SHOWCASE
    let recorder = Recorder()
    let companionRecorder = Recorder()
  #endif

  func start() throws {
    #if !SHOWCASE
      let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        "Library/Application Support/dsh-openskydive")
      try FileManager.default.createDirectory(
        at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      lock = open(folder.appendingPathComponent("assistant.lock").path, O_CREAT | O_RDWR, 0o600)
      guard lock >= 0 else { throw CocoaError(.fileWriteNoPermission) }
      if flock(lock, LOCK_EX | LOCK_NB) != 0 {
        reply(["op": "existing"])
        exit(0)
      }
    #endif
    NSWorkspace.shared.notificationCenter.addObserver(forName:NSWorkspace.didWakeNotification, object:nil, queue:.main) { _ in
      reply(["op":"schedulerWake"])
    }
    for name in [Notification.Name.NSSystemTimeZoneDidChange, Notification.Name.NSSystemClockDidChange] {
      NotificationCenter.default.addObserver(forName:name, object:nil, queue:.main) { _ in reply(["op":"schedulerWake"]) }
    }
    NSApp.delegate = self
    model.show = { [weak self] in self?.show() }
    ScreenInk.shared.onFailure = { [weak self] message in
      self?.model.notice=message
      self?.companion.notice(message)
    }
    ScreenInk.shared.onState = { [weak self] text,active in
      if !active,self?.companion.boardPreparing==true {reply(["op":"cancelBoardPlan"])}
      self?.model.boardActive=active
      if !SpeechSource.cli {self?.companion.boardState(text,active:active)}
    }
    model.hide = { [weak self] in self?.hideBoard() }
    model.toggleFullScreen = { [weak self] in self?.window.toggleFullScreen(nil) }
    model.revealCard = { [weak self] in self?.showCard($0) }
    model.revealMini = { [weak self] in self?.showMini() }
    model.dismissMini = { [weak self] in self?.closeMini() }
    window.title = appDisplayName
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = true
    window.contentView = NSHostingView(rootView: Board(model: model))
    window.isMovableByWindowBackground = true
    window.collectionBehavior = [.fullScreenPrimary, .fullScreenAllowsTiling]
    window.contentMinSize = NSSize(width: 800, height: 620)
    window.setContentSize(NSSize(width: 1180, height: 740))
    window.center()
    if SpeechSource.cli {
      ScreenInk.shared.companion = companion
      companion.attachFeedback(edgeGlow)
      if Bundle.main.bundleIdentifier == sharedBundle { taskActivities.start(companion) }
      companion.activityChanged = { [weak self] in self?.syncFeedback() }
      model.reader.onActivity = { [weak self] in self?.companion.replyActivity = $0 }
    }
    companion.onCompose = { text in
      reply(["op":"floating","text":text])
      return nil
    }
    if SpeechSource.cli {
      companion.enableConversation { [weak self] in self?.model.reader.recentlySpeaking == true }
      companion.onSettings = { [weak self] in self?.generalSettings() }
      companion.onApproveTask = { id in reply(["op":"approveFloating","id":id]) }
      companion.onTaskDetails = { [weak self] in self?.toggleDetails() }
      companion.onVoiceCommand = { [weak self] text in
        guard let self else {return}
        let intent=VoiceIntent(text)
        if VoiceIntent.noSend(text) || VoiceIntent.exits(text,spoken:true) || VoiceIntent.uncertainStop(text) {
          reply(["op":"voiceControl","text":text])
          return
        }
        if intent == .pause || intent == .resume || intent == .board {self.model.handle(intent);return}
        if let error=self.model.submitFloating(text,dictated:true){self.companion.notice(error)}
      }
      companion.onVoiceInterrupt = { [weak self] in
        guard let self else {return}
        self.model.reader.stop()
        self.taskActivities.interruptWorkers()
        reply(["op":"haltFloating"])
      }
      companion.session?.edge = { [weak self] event,at in
        if event != "quiet" {self?.model.reader.listen(event == "start")}
        reply(["op":"speechEdge","event":event,"at":at])
      }
      // Never upload a draft or a partial dictation.
      companion.session?.prepare = { reply(["op":"inputWarm"]) }
      companion.onDemonstration = { bundle,notes,remember in
        reply(["op":"demonstrated","bundle":bundle,"notes":notes,"remember":remember])
      }
      companion.onStopConversation = { [weak self] in
        guard let self else {return}
        self.taskActivities.interruptWorkers()
        self.model.reader.stop()
        self.model.voice.cancel()
        self.pageReply.dismiss()
        self.companion.setTaskPlan(nil)
        self.queuedCard=nil
        self.floatingJob=nil
        self.taskAnswer=nil
        reply(["op":"endConversation"])
      }
    }
    companion.onCancelTask = { [weak self] in
      guard let self else {return}
      if let job = self.model.running { self.model.emit("cancel",id:job.id) }
    }
    companion.onHide = { [weak self] in self?.closeMini() }
    companion.onHome = { [weak self] in self?.modelSettings() }
    companion.queueMenu = { [weak self] menu in self?.addQueueControls(to:menu) }
    model.revealSteps = { [weak self] in
      guard let self else {return}
      self.showMini()
      if self.model.panelJob==nil && self.standalone==nil {self.companion.revealDetail()}
    }
    companion.onMicrophone = { [weak self] in self?.stopMicrophone() }
    companion.onPreferences = { [weak self] _ in self?.publishPreferences() }
    companion.resize()
    updates = model.objectWillChange.sink { [weak self] _ in
      DispatchQueue.main.async {
        guard let self else { return }
        self.syncMini()
      }
    }
    #if SHOWCASE
      showMini()
    #else
      addMenu()
    #endif
    DistributedNotificationCenter.default().addObserver(self,selector:#selector(standaloneState(_:)),
        name:StandaloneFloat.state,object:nil,suspensionBehavior:.deliverImmediately)
    StandaloneFloat.post(StandaloneFloat.request,"query")
    openRequested(CommandLine.arguments.last ?? "")
    read()
    #if SHOWCASE
      Task {
        try await Task.sleep(for: .milliseconds(500))
        try await recorder.start(window, file: URL(fileURLWithPath: CommandLine.arguments[2]))
        try await companionRecorder.start(
          mini, file: URL(fileURLWithPath: CommandLine.arguments[2] + ".mini.mp4"))
        reply(["op": "ready"])
      }
    #else
      reply(["op": "ready"])
      publishPreferences()
    #endif
  }
  private func openRequested(_ mode:String) {
    if mode == "--activity" { return }
    if mode == "--board-settings" {boardSettings();return}
    if mode == "--float" { showMini(); return }
    if ["--config","--store"].contains(mode) {
      model.live = RealtimeConfig.load()
      model.section = "models"
    }
    if mode == "--settings" { generalSettings(); return }
    show()
  }
  @objc func show() {
    hideAfterFullScreen = false
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    show()
    return true
  }
  func windowDidEnterFullScreen(_ notification: Notification) { model.fullScreen = true }
  func windowDidExitFullScreen(_ notification: Notification) {
    model.fullScreen = false
    if hideAfterFullScreen {
      hideAfterFullScreen = false
      window.orderOut(nil)
    }
  }
  func windowDidFailToExitFullScreen(_ window: NSWindow) { hideAfterFullScreen = false }
  func windowDidResize(_ notification: Notification) { model.compact = window.frame.width < 1010 }
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    hideBoard()
    return false
  }
  private func read() {
    DispatchQueue.global().async {
      guard let line = readLine() else { exit(0) }
      Task { @MainActor in
        if let data = try? JSONDecoder().decode(Snapshot.self, from: Data(line.utf8)) {
          if let value = self.companion.submitting {
            if !data.error.isEmpty { self.companion.acknowledge(error:data.error) }
            else if let created = data.jobs.first(where:{ job in
                job.goal == value.trimmingCharacters(in:.whitespacesAndNewlines) && !self.model.data.jobs.contains(where:{$0.id == job.id})
            }) {
              self.floatingJob = created.id
              self.taskAnswer = nil
              self.companion.acknowledge()
            }
          }
          self.model.data = data
          if !data.error.isEmpty && self.suppressed && !self.window.isVisible { self.showMini() }
        } else if let event = try? JSONDecoder().decode(InkEvent.self, from: Data(line.utf8)) {
          self.model.showInk(event.inkPlan,id:event.cardId)
        } else if let event = try? JSONDecoder().decode(DeferredUpdate.self, from: Data(line.utf8)) {
          self.model.deferred = event.deferred
        } else if let flags = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? JSON {
          if let delay=flags["endpointMs"] as? Double {self.companion.session?.setEndpoint(delay)}
          if let notice=flags["controlNotice"] as? String {
            self.model.reader.stop()
            self.companion.acknowledge()
            self.companion.notice(notice,temporary:true)
          }
          if flags["exitAssistant"] as? Bool == true { self.quit();return }
          if let page = flags["navigate"] as? String { self.openRequested("--" + page) }
          if let cfg=flags["boardSettings"] as? JSON, let bg=cfg["background"] as? Int,
             let el=cfg["elements"] as? Int, let path=cfg["path"] as? String {
            self.model.boardBackground=bg;self.model.boardElements=el;self.model.boardPath=path
            InkSettings.background=bg;InkSettings.elements=el
            ScreenInk.shared.configure()
          }
          if let message=flags["boardError"] as? String {
            self.companion.notice(message)
            self.model.notice=message
          }
          if let preparing=flags["boardPreparing"] as? Bool {self.companion.boardPreparing=preparing}
          if flags["boardAccepted"] != nil {self.companion.acceptBoard()}
          if flags["conversationEnded"] as? Bool == true {self.companion.conversationEnded()}
          if let value=flags["forwardFloating"] as? String,self.companion.submitting==value,
             let error=self.model.submitFloating(value,dictated:self.companion.submittedDictation) {self.companion.acknowledge(error:error)}
          if flags["boardSave"] != nil,let id=flags["cardId"] as? String {ScreenInk.shared.save(id)}
          if flags["boardStatus"] != nil,let id=flags["cardId"] as? String {
            reply(["op":"cardReceipt","cardId":id,"board":ScreenInk.shared.status])
          }
          if let answer = flags["taskAnswer"] as? String, let id = flags["id"] as? String {
            // Dictation and one-time approvals have no pending text draft.
            // Bind replies only to the matching running submission.
            if flags["voiceReply"] as? Bool == true || self.model.running?.composer=="floatTask",
               self.model.running?.id == id,
               self.floatingJob == nil, !self.suppressed { self.floatingJob = id }
            if self.floatingJob == id { self.taskAnswer = answer }
          }
          if let payload = flags["card"] as? JSON, let id = flags["cardId"] as? String,
             let bytes = try? JSONSerialization.data(withJSONObject:payload),
             let card = try? JSONDecoder().decode(FloatingCard.self,from:bytes) {
            self.showCard(card)
            let queued = card.hasContent && self.queuedCard != nil
            let shown = card.hasContent && !queued && self.mini.isVisible
            reply(["op":"cardReceipt","cardId":id,"displayed":shown,"queued":queued,
                   "width":shown ? self.mini.frame.width : 0,"height":shown ? self.mini.frame.height : 0])
          }
          if let event=flags["panelEvent"] as? String { self.panelEvent(event,flags) }
          if flags["show"] as? Bool == true { self.show() }
          #if SHOWCASE
            if flags["finish"] as? Bool == true {
              try await self.recorder.stop()
              try await self.companionRecorder.stop()
              exit(0)
            }
          #endif
        }
        self.read()
      }
    }
  }
}
