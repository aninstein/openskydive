import Combine
import Darwin
import SwiftUI

@MainActor
final class AssistantModel: ObservableObject {
  @Published var data = Snapshot()
  @Published var deferred: [DeferredTask] = []
  @Published var library = LibraryState()
  @Published var shop = false
  @Published var visionStore: VisionStore?
  @Published var catalogProgress = ""
  @Published var catalogMessage = ""
  var catalogBusy: Bool { !library.busy.isEmpty || !catalogProgress.isEmpty }

  @Published var compact = false
  @Published var fullScreen = false
  var toggleFullScreen: () -> Void = {}
  @Published var extra: WindowExtension?
  var activity:JSON { extra?.activity ?? [:] }
  var listening:Bool { activity["listening"] as? Bool == true }
  var connecting:Bool { activity["connecting"] as? Bool == true }
  var phase:String { activity["status"] as? String ?? "" }
  var routed:Bool { activity["routed"] as? Bool == true }
  @Published var section = "tasks" {
    didSet {
      if section != extra?.pages.first?.first && (listening || connecting) { autoRevealMini() }
    }
  }
  var output:(JSON)->Void = reply
  let stream = StreamingVoice()
  var pendingPermission:Task<Void,Never>?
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
  @Published var focusRequested = false
  @Published var mode = "guide"
  @Published var receipt = ""
  @Published var online: OnlineReference?
  @Published var settings = false
  var ready: Bool { online != nil || data.ready }
  let voice = VoiceInput()
  @Published var transcript: String?
  @Published var notice = ""
  let shortcut = Shortcut()
  @Published var miniVisible = false
  @Published var panelJob: String?
  @Published var panelPaused = false
  @Published var panelWaiting = false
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
  var edgeGlowBusy: Bool { taskAnimating || !phase.isEmpty }
  var panelQuestion = false
  func panelAction(_ action:String, note:String = "") {
    guard let panelJob else {return}
    reply(["op":"panel","action":action,"id":panelJob,"note":note])
  }
  var autoRevealMini: () -> Void = {}
  var revealMini: () -> Void = {}
  var revealCard: (FloatingCard) -> Void = { _ in }
  var dismissMini: () -> Void = {}
  init() {
    voice.changed = { [weak self] partial, problem in
      self?.transcript = partial
      self?.notice = problem
      if !problem.isEmpty { self?.show() }
    }
    voice.submit = { [weak self] intent in self?.handle(intent) }
  }
  func handle(_ intent: VoiceIntent) {
    switch intent {
    case .board:
      section = "tasks"
      show()
    case .pause: if !data.held { emit("hold") }
    case .resume: if data.held { emit("hold") }
    case .stop: if let job = running { emit("cancel", id: job.id) }
    case .discard: break
    case .task(let text, let length):
      if length == nil, extra?.perform("dictation", ["text":text]) as? Bool == true { return }
      section = "tasks"
      let draft = !goal.isEmpty || !receipt.isEmpty
      goal += (goal.isEmpty ? "" : " ") + text
      if canAdd && !draft {
        add(spoken:true)
        if !data.held && running == nil { hide() } else { show() }
      } else {
        notice = draft ? "已补充到草稿，核对后点加入队列。" : "请检查模型和模式，再加入队列。"
        show()
      }
    }
  }
  var show: () -> Void = {}
  var hide: () -> Void = {}
  var running: Job? { data.jobs.first { $0.state == "running" } }
  func emit(_ op: String, id: String = "") {
    reply(["op": op, "id": id])
  }
  func submitFloating(_ text:String) -> String? {
    guard running == nil, phase.isEmpty else { return "请等当前任务结束后再发送" }
    guard transcript == nil, !connecting else { return "请先结束当前语音输入" }
    if routed { return extra?.perform("submit", ["text":text]) as? String }
    guard !data.held else {return "请先在任务看板继续队列"}
    guard mode != "control" || !data.blocked else {return "系统输入已禁用"}
    var payload:JSON = ["op":"floatTask","mode":mode,"goal":text,"until":""]
    if let online { payload["remote"] = online.fields }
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
    if let online { payload["remote"] = online.fields }
    reply(payload)
    goal = ""
    receipt = ""
    query = ""
  }
  var canAdd: Bool {
    transcript == nil && ready && !goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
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
      if model.listening || model.connecting { _ = model.extra?.perform("stopVoice",[:]) }
      else { model.voice.toggle() }
    } label: {
      Image(systemName: uploading ? "stop.fill" : active ? "xmark" : "waveform")
        .font(.system(size: 16, weight: .medium)).foregroundStyle(Color.white)
        .frame(width: 34, height: 34).background(active ? Color.red : lime, in: Circle())
    }.buttonStyle(.plain).disabled(model.running?.duplex == true)
      .accessibilityLabel(uploading ? "停止并上传录音" : active ? "取消收音" : "语音下达任务")
  }
}

private struct Board: View {
  @Environment(\.colorScheme) private var scheme
  @ObservedObject var model: AssistantModel
  @FocusState private var composing: Bool
  var composer: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 14) {
        Mic(model: model)
        if let text = model.transcript {
          Text(text).font(.system(size: 18)).foregroundStyle(lime).lineLimit(2)
          Spacer()
          Text(model.voiceHint).foregroundStyle(faded)
        } else {
          TextField("点声波说「标出保存按钮」，或在这里输入…", text: $model.goal, axis: .vertical)
            .focused($composing).onChange(of: model.focusRequested) {
              if model.focusRequested {
                composing = true
                model.focusRequested = false
              }
            }.lineLimit(2...3).textFieldStyle(.plain).font(.system(size: 18))
        }
      }
      if model.mode == "control" {
        TextField("可选回执 · 操作成功后才会出现的屏幕文字", text: $model.receipt).textFieldStyle(.plain)
      }
      HStack(spacing: 12) {
        Picker("模式", selection: $model.mode) {
          model.widget("modes")
          Text("仅指引").tag("guide")
          Text("允许操作").tag("control")
        }.labelsHidden().frame(width: 112)
        Spacer()
        if model.ready {
          Button(action: model.add) {
            Label("加入队列", systemImage: "plus").font(.system(size: 14, weight: .medium))
              .padding(.horizontal, 15).frame(height: 34).foregroundStyle(Color.white)
              .background(
                lime.opacity(model.canAdd ? 1 : 0.45), in: RoundedRectangle(cornerRadius: 8))
          }.buttonStyle(.plain).disabled(!model.canAdd)
        } else {
          Button(model.data.preparing ? "下载中…" : "下载模型 · " + (model.data.selected?.size ?? "")) {
            model.emit("prepare")
          }.disabled(model.data.preparing)
        }
      }
    }.padding(19).background(rail, in: RoundedRectangle(cornerRadius: 14))
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(rule))
  }

  var body: some View {
    HStack(spacing: 0) {
      SideMenu(model: model)
      if model.extra?.pages.contains(where:{$0.first == model.section}) == true {
        model.widget("page").id(model.section).frame(maxWidth: .infinity, maxHeight: .infinity)
      } else if model.section != "tasks" {
        HarnessView(model: model).id(model.section)
      } else {
        VStack(alignment: .leading, spacing: 21) {
          HStack {
            Text("任务管理").font(.system(size: 21, weight: .medium))
            Spacer()
            Button {
              model.emit("hold")
            } label: {
              Label(
                model.data.held ? "继续队列" : "暂停队列",
                systemImage: model.data.held ? "play.fill" : "pause.fill")
            }.controlSize(.large)
            Button(model.miniVisible ? "关闭浮窗" : "显示浮窗") {
              if model.miniVisible { model.dismissMini() } else { model.revealMini() }
            }.controlSize(.large).help("显示或关闭任务浮窗")
            Button("收起", action: model.hide).controlSize(.large)
          }
          if let remote = model.online {
            Label(remote.provider.rawValue + " · " + remote.model +
              (remote.images ? " · 将发送文字与整屏截图" : " · 将发送屏幕文字"), systemImage: "cloud")
              .foregroundStyle(.orange).font(.callout)
          }
          composer
          if !model.notice.isEmpty { Text(model.notice).foregroundStyle(.orange) }
          if !model.data.error.isEmpty { Text(model.data.error).foregroundStyle(.orange) }
          if model.data.blocked && model.mode == "control" {
            Text("DSH 已禁用系统输入").foregroundStyle(.orange)
          }
          TaskBoard(model: model)
        }.padding(32)
      }
    }.frame(
      minWidth: 800, idealWidth: 1180, maxWidth: .infinity, minHeight: 620, idealHeight: 780,
      maxHeight: .infinity
    )
    .background { ConfigurationBackground().ignoresSafeArea() }
    .foregroundStyle(.primary).tint(configurationTint)
    .onChange(of: scheme, initial: true) { Brand.setDockIcon(scheme) }
    .background { model.widget("sheets") }
    .sheet(isPresented: $model.permissions) { PermissionSettings().configurationSheet() }
    .sheet(isPresented: $model.speechSettings) {
      CLISpeechSettings().configurationSheet()
    }
    .sheet(isPresented: $model.settings) {
      OnlineSettings(current: model.online?.provider ?? .deepseek) { model.online = $0 }
        .configurationSheet()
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
  private var taskAnswer:String?
  private var thread:String?
  private var standalone: DispatchSourceProcess?
  private var item: NSStatusItem?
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
    menu.addItem(withTitle:"本机模型",action:#selector(modelSettings),keyEquivalent:"").target = self
    menu.addItem(withTitle:"设置…",action:#selector(generalSettings),keyEquivalent:",").target = self
    for (title, action) in [
      ("屏幕画板…",#selector(boardSettings)), ("任务管理", #selector(tasks)), ("显示浮窗", #selector(showMini)), ("关闭浮窗", #selector(closeMini)),
      ("退出 " + appDisplayName, #selector(quit)),
    ] {
      let entry = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
      entry.target = self
    }
    status.menu = menu
  }
  private func attach(_ root:String) {
    do {
      if model.extra == nil {
        let factory = try WindowLoader.load(root)
        model.extra = factory.init { [weak self] key,args in
          guard let self else {return nil}
          switch key {
          case "pending": return self.companion.submitting
          case "ack": self.companion.acknowledge(error:args["error"] as? String ?? ""); return nil
          default: return self.model.service(key,args)
          }
        }
      }
      reply(["op":"windowReady"])
    } catch {
      reply(["op":"windowFailed"])
      model.notice = error.localizedDescription
      companion.notice(model.notice)
      generalSettings()
    }
  }

  private func openExtension() {
    guard let page = model.extra?.pages.first?.first else { return }
    model.voice.cancel()
    model.section = page
    show()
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
  @objc private func tasks() {
    model.voice.cancel()
    model.section = "tasks"
    show()
  }
  @objc private func quit() { NSApp.terminate(nil) }
  func applicationWillTerminate(_ notification: Notification) {
    ScreenInk.shared.close()
    updates?.cancel()
    edgeGlow.stop()
    model.voice.cancel()
    _ = model.extra?.perform("stopVoice",[:])
    // Closing the native process closes the worker pipe and cancels the queue.
  }
  private func publishPreferences() {
    var fields = companion.preferences.fields
    fields["hidden"] = suppressed && !temporaryMini
    fields["recording"] = recording
    reply(["op":"panel","action":"preferences","panel":fields])
  }

  private func showCard(_ card:FloatingCard) {
    if model.panelJob != nil || standalone != nil || model.running != nil || companion.pending != nil || companion.hasRemoteActivity {
      queuedCard = card
      return
    }
    queuedCard = nil
    showMini()
    companion.showCard(card)
  }

  private func syncMini() {
    let state = model.activity
    let currentThread = state["thread"] as? String
    if thread != currentThread {
      if thread != nil {
        companion.clearCard()
        queuedCard = nil
        floatingJob = nil
      }
      thread = currentThread
    }
    let active = model.listening || model.transcript != nil
    if recording != active {
      recording = active
      companion.setRecording(active)
      publishPreferences()
    }
    if let run = model.running { lastJob = run.id }
    guard model.panelJob == nil else { return }
    let preview = state["preview"] as? String ?? ""
    let current = model.running?.goal ?? (state["goal"] as? String)
    let detail = [model.transcript ?? "",state["caption"] as? String ?? "",model.phase,
                  model.connecting ? "正在连接…" : "",active ? "正在听" : "",model.running?.label ?? ""]
                  .first(where:{!$0.isEmpty}) ?? ""
    let ended = model.data.jobs.first { $0.id == lastJob && !$0.active }
    if ended != nil { lastJob = nil }
    let stopped = state["stopped"] as? Bool == true
    let completion = ended.map { job in
      job.result == "user-stopped" || job.state == "cancelled" ? "已停止" :
        [job.label,job.detail].filter{!$0.isEmpty}.joined(separator:" · ")
    } ?? ""
    companion.contextTitle = state["context"] as? String ?? "新任务"
    let history = state["history"] as? [String] ?? []
    var warning = model.data.error.isEmpty ? state["warning"] as? String ?? "" : model.data.error
    if ended?.state == "review" || (ended?.state == "interrupted" && ended?.result != "user-stopped") {
      warning = completion
    }
    companion.setIdle(current ?? "", detail:detail, preview:current == nil ? (ended?.answer ?? preview) : "",
                      busy:model.running != nil || !model.phase.isEmpty,
                      completion:completion,error:warning,history:history,stopped:stopped)
    guard model.running == nil, model.phase.isEmpty, standalone == nil else { return }
    if let answer = model.extra?.perform("completion",[:]) as? String, !suppressed, !companion.ball {
      queuedCard = FloatingCard(title:"最新回复",summary:answer)
    }
    if let id = floatingJob, let job = model.data.jobs.first(where:{$0.id == id && !$0.active}) {
      floatingJob = nil
      if !suppressed, job.state == "done", UserDefaults.standard.bool(forKey:"autoSpeak") {
        let answer = taskAnswer ?? job.answer ?? ""
        model.reader.speak(answer.isEmpty ? job.label : answer) { [weak self] in self?.companion.notice($0) }
      }
      if let text = taskAnswer ?? job.answer, !text.isEmpty, !suppressed, !companion.ball,
         job.state == "done" || job.state == "review" {
        queuedCard = FloatingCard(title:job.label,summary:text)
      }
      taskAnswer = nil
    }
    if let value = queuedCard, companion.pending == nil { showCard(value) }
  }

  private func stopMicrophone() {
    if model.voice.active { model.voice.cancel() }
    if model.listening || model.connecting { _ = model.extra?.perform("stopVoice",[:]) }
  }

  private func panelEvent(_ event:String, _ flags:JSON) {
    guard let id = flags["id"] as? String else {return}
    switch event {
    case "state":
      guard model.running?.id == id else {return}
      let attached = model.panelJob != id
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
        if !recording { companion.stopListening() }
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
      if !suppressed && (keepMini || !window.isVisible || model.listening) { showMini() }
    case "home" where id == model.panelJob: if model.routed { openExtension() } else { tasks() }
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
    companion.suspendedFeedback = true
    suppressed = state == "hidden"
    if suppressed { keepMini = false }
    model.miniVisible = !suppressed
    companion.stopListening()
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
    temporaryMini = false
    queuedCard = nil
    _ = model.extra?.perform("dismiss",[:])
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
    model.autoRevealMini = { [weak self] in if self?.suppressed == false { self?.showMini() } }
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
    window.setContentSize(NSSize(width: 1040, height: 680))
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
    companion.onCancelTask = { [weak self] in
      guard let self else {return}
      if let job = self.model.running { self.model.emit("cancel",id:job.id) }
      else { _ = self.model.extra?.perform("stop",[:]) }
    }
    companion.onHide = { [weak self] in self?.closeMini() }
    companion.onHome = { [weak self] in
      if self?.model.routed == true { self?.openExtension() } else { self?.tasks() }
    }
    companion.extraMenu = { [weak self] menu,primary in self?.model.extra?.menu(menu,primary) }
    companion.onMicrophone = { [weak self] in self?.stopMicrophone() }
    companion.onPreferences = { [weak self] _ in self?.publishPreferences() }
    companion.resize()
    updates = model.objectWillChange.sink { [weak self] _ in
      DispatchQueue.main.async {
        guard let self else { return }
        _ = self.model.extra?.perform("refresh",[:])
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
    if mode == "--desktop" || mode == "--activity" { return }
    if mode == "--board-settings" {boardSettings();return}
    if mode == "--float" { showMini(); return }
    if ["--config","--store"].contains(mode) {
      model.shop = mode == "--store"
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
        self.model.extra?.receive(Data(line.utf8))
        if let data = try? JSONDecoder().decode(Snapshot.self, from: Data(line.utf8)) {
          if let value = self.companion.submitting {
            if !data.error.isEmpty { self.companion.acknowledge(error:data.error) }
            else if let created = data.jobs.first(where:{ job in
                job.goal == value && !self.model.data.jobs.contains(where:{$0.id == job.id})
            }) { self.floatingJob = created.id; self.taskAnswer = nil; self.companion.acknowledge() }
          }
          self.model.data = data
          if !data.error.isEmpty { self.show() }
        } else if let event = try? JSONDecoder().decode(InkEvent.self, from: Data(line.utf8)) {
          _ = self.model.extra?.perform("ink",[:])
          self.model.showInk(event.inkPlan,id:event.cardId)
        } else if let event = try? JSONDecoder().decode(DeferredUpdate.self, from: Data(line.utf8)) {
          self.model.deferred = event.deferred
        } else if let event = try? JSONDecoder().decode(LibraryEvent.self, from: Data(line.utf8)) {
          self.model.library = event.harness
        } else if let event = try? JSONDecoder().decode(VisionStoreEvent.self, from: Data(line.utf8)) {
          self.model.visionStore = event.store
        } else if let flags = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? JSON {
          if let page = flags["navigate"] as? String { self.openRequested("--" + page) }
          if let root = flags["attachWindow"] as? String { self.attach(root) }
          if flags["detachWindow"] as? Bool == true { self.model.detachExtension() }
          if flags["desktopOpen"] as? Bool == true {
            self.openExtension()
            if !self.suppressed && !self.model.miniVisible { self.showMini() }
          }
          if let error = flags["windowError"] as? String {
            self.model.notice = error
            self.companion.acknowledge(error:error)
            self.companion.notice(error)
          }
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
          if let value=flags["forwardFloating"] as? String,self.companion.submitting==value,
             let error=self.model.submitFloating(value) {self.companion.acknowledge(error:error)}
          if flags["boardSave"] != nil,let id=flags["cardId"] as? String {ScreenInk.shared.save(id)}
          if flags["boardStatus"] != nil,let id=flags["cardId"] as? String {
            reply(["op":"cardReceipt","cardId":id,"board":ScreenInk.shared.status])
          }
          if let answer = flags["taskAnswer"] as? String, let id = flags["id"] as? String,
             self.floatingJob == id { self.taskAnswer = answer }
          if let payload = flags["card"] as? JSON, let id = flags["cardId"] as? String,
             let bytes = try? JSONSerialization.data(withJSONObject:payload),
             let card = try? JSONDecoder().decode(FloatingCard.self,from:bytes) {
            self.showCard(card)
            let shown = self.queuedCard == nil && self.mini.isVisible
            reply(["op":"cardReceipt","cardId":id,"displayed":shown,
                   "width":shown ? self.mini.frame.width : 0,"height":shown ? self.mini.frame.height : 0])
          }
          if let status = flags["catalogProgress"] as? String { self.model.catalogProgress = status }
          if let message = flags["catalogMessage"] as? String { self.model.catalogMessage = message }
          if let path = flags["catalogPath"] as? String {
            if flags["action"] as? String == "copy" {
              NSPasteboard.general.clearContents()
              self.model.catalogMessage = NSPasteboard.general.setString(path,forType:.string) ? "已复制配置文件路径。" : "路径复制失败。"
            } else {
              NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:path)])
            }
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
