import Darwin
import SwiftUI

let lime = Color(red: 0.19, green: 0.40, blue: 0.92)
let page = Color(nsColor: .textBackgroundColor)
let rail = Color(
  nsColor: NSColor(name: nil) { a in
    a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      ? NSColor(white: 0.15, alpha: 1) : NSColor(srgbRed: 0.965, green: 0.97, blue: 0.98, alpha: 1)
  })
let faded = Color.secondary
let rule = Color.primary.opacity(0.10)

struct Job: Identifiable, Decodable {
  let id, goal, model, kind, mode, until, state, result: String
  let answer, traceId, retryOf: String?
  let duplex: Bool?
  struct Execution: Decodable {
    let name, account, action, profile: String
    let engine, skill: String?
  }
  let execution: Execution?
  let instance: String?
  let failedHosts: [String]?
  let released: Bool?
  let trace: [TraceEvent]?
  let started, ended: Double?
  let remote: OnlineReference?
  let limit, completed: Int
  let created: Double
  var active: Bool { state == "running" || state == "queued" }
  var label: String {
    [
      "running": "执行中", "queued": "等待中", "done": "已完成", "review": "待核对",
      "cancelled": "已取消", "interrupted": "已中断",
    ][state] ?? state
  }
  var detail: String {
    if result.hasPrefix("API ") { return result }
    if result == "online-failed" { return "检查在线配置或模型回复" }
    return [
      "marked": "已标注", "matched": "已匹配回执", "model-reports-done": "模型报告完成",
      "live-ended": "实时协作已结束", "voice-unavailable": "请检查本机普通话听写和语音权限",
      "need-access": "请检查辅助功能和屏幕录制",
      "repeat-blocked": "拦截重复操作",
      "timeout": "已超时", "step-limit": "达到步数上限", "blocked": "模型停止", "no-screen": "无法读取屏幕",
      "restarted": "上次会话未完成", "unverified": "未找到回执", "interrupted": "请核对现场",
      "stopped-or-failed": "执行中止",
    ][result] ?? ""
  }
}
struct ModelChoice: Identifiable, Decodable {
  let id, name, size: String
  let vision: Bool?
  let ready: Bool
}
struct Snapshot: Decodable {
  var models: [ModelChoice] = []
  var model = ""
  var selected: ModelChoice? { models.first { $0.id == model } }
  var jobs: [Job] = []
  var held = false
  var ready = false
  var preparing = false
  var blocked = false
  var error = ""
}

@MainActor
final class AssistantModel: ObservableObject {
  @Published var data = Snapshot()
  @Published var library = LibraryState()
  @Published var draft: Draft?
  @Published var note: Note?
  @Published var skill = ""
  @Published var scope = "个人"
  @Published var used: [String] = []
  @Published var compact = false
  @Published var fullScreen = false
  var toggleFullScreen: () -> Void = {}
  let sites = Accounts()
  @Published var target: Account?
  var operation: String? {
    if question.range(of: "沉淀|保存|生成|提炼|固化|删除|清理|修改|写入|重启", options: .regularExpression) != nil {
      return nil
    }
    let check = [
      ("磁盘|存储空间|硬盘|disk", "disk"), ("内存|memory", "memory"), ("系统版本|系统信息", "system"),
      ("系统时间", "clock"), ("当前身份", "identity"), ("运行状态|负载", "health"),
    ]
    if let pair = check.first(where: {
      question.range(of: $0.0, options: [.regularExpression, .caseInsensitive]) != nil
    }) {
      return pair.1
    }
    if skill == "disk-check" { return "disk" }
    if skill.hasPrefix("self-evolving-"), let op = skill.split(separator: "-").dropFirst(2).first,
      ["disk", "health", "memory", "clock", "system", "identity"].contains(String(op))
    {
      return String(op)
    }
    return nil
  }
  @Published var section = isPersonalApp ? "chat" : "tasks" {
    didSet { if section != "chat" && (listening || connecting) { revealMini() } }
  }
  @Published var personal = PersonalState()
  @Published var question = ""
  // The call belongs to the chat window, not to a model turn or desktop job.
  let call = StreamingVoice()
  var chatOutput: (JSON)->Void = reply
  @Published var listening = false
  @Published var connecting = false
  @Published var caption = ""
  @Published var lesson = ""
  private var connection: Task<Void,Never>?
  private var interrupted = false
  private var overlap = false

  func toggleCall() {
    if connecting || listening { endCall(); return }
    guard transcript == nil, running?.duplex != true else {return}
    reader.stop()
    notice = ""
    connecting=true
    connection = Task { [weak self] in
      guard let self else { return }
      defer { if !Task.isCancelled { self.connecting=false } }
      for permission in [PrivacyAccess.microphone,.speech] {
        await permission.prompt()
        guard !Task.isCancelled else { return }
        guard permission.state=="allowed" else {
          self.notice = "语音对话需要麦克风和语音识别权限"
          self.permissions = true
          return
        }
      }
      do {
        try self.call.start()
        self.listening = true
      } catch { self.notice=error.localizedDescription }
    }
  }

  func endCall() {
    connection?.cancel()
    connection=nil
    connecting=false
    call.stop()
    caption=""
    listening=false
    reader.stop()
  }

  func receiveWords(_ text:String, final:Bool) {
    guard listening else {return}
    let phrase=text.trimmingCharacters(in:.whitespacesAndNewlines.union(.punctuationCharacters))
    guard !phrase.isEmpty else {return}
    if ["结束通话","挂断电话","结束语音","停止监听","关闭麦克风","结束协作"].contains(phrase) {
      endCall()
      return
    }
    if overlap {
      caption = final ? "" : "已打断朗读，请再说一次"
      return
    }
    if phrase.range(of:"^[嗯呃额啊唔哦]+$",options:.regularExpression) != nil {
      if final { caption="" }
      return
    }
    caption=final ? "" : text
    let stop=["停","停一下","停止","停止当前任务","取消","等一下","别动","别说了","算了"].contains(phrase)
    let correction = ["不对","改成","改为","换成","说错了","停一下","等一下","别动"].contains { phrase.hasPrefix($0) }
    if !interrupted && (stop || correction) {
      interrupted=true
      chatOutput(["op":"interruptChat"])
    }
    guard final, !stop else {return}
    guard text.utf16.count<=1500 else {notice="这句话过长，请分段重说";return}
    // Preserve any unfinished keyboard draft. Continuous speech stays local.
    sendChat(text, spoken:true)
  }

  func sendChat(_ text:String, spoken:Bool) {
    reader.stop()
    var payload:JSON=["op":"ask","text":text,"skill":skill,"scope":scope,"spoken":spoken]
    if let online, !spoken {payload["remote"]=online.fields}
    personal.status="正在思考"
    notice=""
    chatOutput(payload)
  }

  @Published var speechSettings = false
  @Published var permissions = false
  let reader = Reader()
  var voiceHint: String {
    isPersonalApp && UserDefaults.standard.bool(forKey: "cloudASR") ? "豆包 · 点停止上传" : "本机听写 · 停顿提交"
  }
  var canAsk: Bool {
    transcript == nil
      && question.utf16.count <= 1500
      && !question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  func ask() {
    guard canAsk else { return }
    reader.stop()
    if running?.duplex==true {
      reply(["op":"liveText","text":question])
      question=""
      return
    }
    if let target,
      question.range(
        of: "(?:沉淀|保存|生成|提炼|固化).{0,10}(?:技能|skills?)",
        options: [.regularExpression, .caseInsensitive]) == nil
    {
      guard let action = operation else {
        notice = "此环境支持磁盘、内存、系统版本、系统时间、当前身份及运行状态检查。普通对话请切回「对话」。"
        return
      }
      sites.prepare(target, action: action, skill: skill)
      return
    }
    sendChat(question,spoken:false)
    question = ""
  }
  func speak(_ text: String) {
    reader.speak(text) { [weak self] in self?.notice = $0 }
  }
  func accept(_ state: PersonalState) {
    let responding = !personal.status.isEmpty
    personal = state
    if responding, state.status.isEmpty, let item = state.messages.last, item.role == "assistant",
      item.desktop == nil, transcript == nil, caption.isEmpty, UserDefaults.standard.bool(forKey: "autoSpeak")
    {
      speak(item.text)
    }
  }
  func startLive() {
    guard running == nil, !data.held, !data.blocked, transcript == nil, target == nil else { return }
    guard library.models.contains(where: { $0.id == library.vision && $0.ready && $0.vision == true }) else {
      notice = "请在模型页安装并选择本机视觉模型"
      return
    }
    guard !connecting && !listening else { return }
    connecting = true
    connection = Task { [weak self] in
      guard let self else { return }
      defer { if !Task.isCancelled { self.connecting = false } }
      for permission in [PrivacyAccess.microphone, .speech] where permission.state == "missing" {
        guard !Task.isCancelled else {return}
        await permission.prompt()
      }
      guard !Task.isCancelled, self.running == nil, !self.data.held, !self.data.blocked,
            self.transcript == nil, self.target == nil, !self.listening else {return}
      self.beginLiveIfAuthorized()
    }
  }
  private func beginLiveIfAuthorized() {
    guard PrivacyAccess.allCases.allSatisfy({ $0.state == "allowed" }) else {
      notice = "实时协作需要下列四项权限。授权后再点「实时协作」开始。"
      permissions = true
      return
    }
    reader.stop()
    notice = ""
    reply(["op":"duplex"])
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
  @Published var miniVisible = false
  var revealMini: () -> Void = {}
  var dismissMini: () -> Void = {}
  init() {
    call.onset = { [weak self] in
      guard let self else {return}
      self.interrupted=false
      self.overlap=self.reader.recentlySpeaking
      self.reader.stop()
    }
    call.words = { [weak self] text,final in self?.receiveWords(text,final:final) }
    call.failed = { [weak self] in
      self?.endCall()
      self?.notice="本机听写中断，请检查麦克风与普通话听写。"
    }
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
      if isPersonalApp && section != "tasks" && length == nil {
        section = "chat"
        show()
        let draft = !question.isEmpty
        question += (draft ? " " : "") + text
        if !draft { ask() }
        return
      }
      section = "tasks"
      let draft = !goal.isEmpty || !receipt.isEmpty
      goal += (goal.isEmpty ? "" : " ") + text
      if canAdd && !draft {
        add()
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
  func add() {
    guard canAdd else { return }
    notice = ""
    var payload: JSON = [
      "op": "add", "goal": goal, "mode": mode, "until": mode == "control" ? receipt : "",
    ]
    if let online { payload["remote"] = online.fields }
    reply(payload)
    goal = ""
    receipt = ""
    query = ""
    if isPersonalApp && !data.held && running == nil {
      dismissMini()
      hide()
    }
  }
  var canAdd: Bool {
    transcript == nil && ready && !goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && goal.utf16.count <= 1500 && receipt.utf16.count <= 160
      && (mode != "control" || !data.blocked)
  }
}

private final class GripView: NSView {
  override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    NSCursor.closedHand.push()
    defer { NSCursor.pop() }
    window?.performDrag(with: event)
  }
}

private struct DragGrip: NSViewRepresentable {
  func makeNSView(context: Context) -> NSView { GripView() }
  func updateNSView(_ view: NSView, context: Context) {}
}

struct Mic: View {
  @ObservedObject var model: AssistantModel
  var body: some View {
    let active = model.transcript != nil
    let calling = model.listening || model.connecting
    let uploading = model.voice.recordingCloud
    Button {
      model.reader.stop()
      if isPersonalApp && (model.section=="chat" || model.listening || model.connecting) && !active {
        model.toggleCall()
      } else { model.voice.toggle() }
    } label: {
      Image(systemName: calling ? "phone.down.fill" : uploading ? "stop.fill" : active ? "xmark" : "waveform")
        .font(.system(size: 16, weight: .medium)).foregroundStyle(Color.white)
        .frame(width: 34, height: 34).background(calling || active ? Color.red : lime, in: Circle())
    }.buttonStyle(.plain).disabled(
      model.running?.duplex == true
    ).help(calling ? "结束语音对话" : isPersonalApp && model.section=="chat" && !active ? "持续语音对话 · 本机听写，明确指令会操作桌面" : uploading ? "停止并上传录音" : active ? "取消收音" : "语音下达任务 · 普通话")
      .accessibilityLabel(calling ? "结束语音对话" : isPersonalApp && model.section=="chat" && !active ? "开始语音对话" : uploading ? "停止并上传录音" : active ? "取消收音" : "语音下达任务")
  }
}

private struct Companion: View {
  @ObservedObject var model: AssistantModel
  var body: some View {
    HStack(spacing: 9) {
      HStack(spacing: 9) {
        Logo(size: 28, running: model.miniVisible && model.running != nil)
        VStack(alignment: .leading, spacing: 4) {
          Text(model.running?.goal ?? "OpenSkydive").font(.system(size: 14, weight: .medium))
            .lineLimit(1).minimumScaleFactor(0.85)
          if model.listening { Text(model.caption.isEmpty ? "正在听" : model.caption).foregroundStyle(lime) }
          else if let text = model.transcript {
            Text(text).lineLimit(1).foregroundStyle(lime)
          } else if let j = model.running {
            TimelineView(.periodic(from: .now, by: 1)) { tick in
              let seconds = Int(tick.date.timeIntervalSince1970 - (j.started ?? j.created) / 1000.0)
              let title = j.trace?.last?.title ?? "执行中"
              Text(title + " · " + String(seconds) + "s").foregroundStyle(lime)
            }
          } else {
            Text(
              model.data.held
                ? "队列已暂停" : (model.ready ? (model.online?.provider.rawValue ?? "点声波说任务") : "准备本机模型")
            ).foregroundStyle(faded)
          }
        }.font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.82)
        Spacer(minLength: 0)
      }.frame(maxHeight: .infinity).overlay(DragGrip().help("拖动调整位置"))
      if let j = model.running {
        Button {
          model.emit("hold")
        } label: {
          Image(systemName: model.data.held ? "play" : "pause")
        }.help("暂停或继续后续队列")
        Button {
          model.emit("cancel", id: j.id)
        } label: {
          Image(systemName: "stop.circle.fill").foregroundStyle(.red)
        }.help("停止当前任务")
      }
      Mic(model: model)
      Button {
        model.section = "tasks"
        model.show()
      } label: {
        Image(systemName: "list.bullet.rectangle")
      }.help("任务管理")
      Button(action: model.dismissMini) {
        Image(systemName: "xmark").font(.system(size: 14, weight: .medium)).frame(
          width: 23, height: 28
        ).foregroundStyle(faded)
      }.help("关闭浮窗，可从菜单栏重新打开").accessibilityLabel("关闭浮窗")
    }.buttonStyle(.plain).font(.system(size: 18)).foregroundStyle(.primary).padding(.horizontal, 15)
      .frame(width: 330, height: 72).background(rail, in: RoundedRectangle(cornerRadius: 20))
      .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(rule))
      .contextMenu {
        Button("打开任务管理", action: model.show)
        Button("关闭浮窗", action: model.dismissMini)
        Button("退出桌面助手") { NSApp.terminate(nil) }
      }
  }
}

private struct Board: View {
  @Environment(\.colorScheme) private var scheme
  @ObservedObject var model: AssistantModel
  @FocusState private var composing: Bool
  var sidebar: some View {
    VStack(alignment: .leading, spacing: isPersonalApp ? 6 : 8) {
      HStack(spacing: 10) {
        Logo()
        Text("OpenSkydive").font(.system(size: 19, weight: .medium))
      }.padding(.bottom, isPersonalApp ? 10 : 32)
      if isPersonalApp {
        ForEach(["chat", "memory", "speech", "permissions"], id: \.self) { key in
          Button {
            model.voice.cancel()
            if key == "speech" {
              model.reader.stop()
              model.speechSettings = true
            } else if key == "permissions" {
              model.permissions = true
            } else {
              model.section = key
            }
          } label: {
            HStack(spacing: 12) {
              Image(
                systemName: key == "chat"
                  ? "bubble.left.and.text.bubble.right"
                  : key == "memory" ? "bookmark" : key == "speech" ? "waveform" : "lock.shield"
              ).frame(width: 18)
              Text(
                key == "chat"
                  ? "个人助理" : key == "memory" ? "我的记忆" : key == "speech" ? "语音设置" : "权限检查")
              Spacer()
            }.padding(.horizontal, 12).frame(height: 33)
              .foregroundStyle(model.section == key ? lime : .primary)
              .background(
                model.section == key ? lime.opacity(0.1) : .clear,
                in: RoundedRectangle(cornerRadius: 9)
              )
              .contentShape(Rectangle())
          }
        }
        Divider().padding(.vertical, 5)
      }
      Button {
        model.voice.cancel()
        model.section = "tasks"
      } label: {
        HStack(spacing: 12) {
          Image(systemName: "rectangle.split.3x1").frame(width: 18)
          Text("任务看板")
          Spacer()
          Text("\(model.data.jobs.count)").monospacedDigit()
        }.padding(.horizontal, 12).frame(height: 38)
          .foregroundStyle(model.section == "tasks" ? lime : .primary)
          .background(
            model.section == "tasks" ? lime.opacity(0.1) : .clear,
            in: RoundedRectangle(cornerRadius: 9)
          )
          .contentShape(Rectangle())
      }
      if let job = model.running {
        Text(job.goal).lineLimit(2).font(.system(size: 13)).padding(.top, 10)
        Text(job.trace?.last?.title ?? "执行中").font(.caption).foregroundStyle(.cyan)
      }
      Spacer()
      if let remote = model.online {
        Label(remote.provider.rawValue, systemImage: "cloud").foregroundStyle(lime)
        Text(remote.model).font(.system(size: 12)).lineLimit(2)
        Text(remote.images ? "文字与整屏截图" : "仅发送文字").foregroundStyle(.orange).font(.caption)
        Button("切回本机模型") { model.online = nil }.foregroundStyle(lime)
      } else {
        HStack {
          Circle().fill(model.data.ready ? lime : .orange).frame(width: 8, height: 8)
          Text(model.data.ready ? "本机视觉模型" : "模型未就绪").font(.system(size: 14, weight: .medium))
        }
        Picker(
          "本机视觉模型",
          selection: Binding(get: { model.data.model }, set: { model.emit("select", id: $0) })
        ) {
          ForEach(model.data.models) { entry in
            Text(entry.name + (entry.ready ? "  ✓" : "")).tag(entry.id)
          }
        }.labelsHidden().buttonStyle(.automatic).disabled(model.data.preparing)
      }
      Button {
        model.voice.cancel()
        model.settings = true
      } label: {
        Label("配置在线 API", systemImage: "slider.horizontal.3").frame(maxWidth: .infinity)
          .padding(.vertical, 9).background(
            .primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
      }.padding(.vertical, 4).disabled(model.data.preparing)
      Text("切换仅影响新任务").font(.system(size: 12)).foregroundStyle(faded)
      Divider().padding(.vertical, isPersonalApp ? 5 : 12)
      Button {
        NSApp.terminate(nil)
      } label: {
        Label("退出桌面助手", systemImage: "power").foregroundStyle(faded)
      }
    }.buttonStyle(.plain).font(.system(size: 15)).padding(22).padding(.top, 28).frame(width: 219)
      .background(rail)
  }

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
          if isPersonalApp { Text("只读屏幕").tag("read") }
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
      if isPersonalApp { SideMenu(model: model) } else { sidebar }
      if model.section == "chat" {
        PersonalView(model: model).frame(maxWidth: .infinity, maxHeight: .infinity)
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
            }.controlSize(.large).help("浮窗空闲 8 秒后自动隐藏")
            Button("收起", action: model.hide).controlSize(.large)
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
    .background(page).foregroundStyle(.primary).tint(lime)
    .onChange(of: scheme, initial: true) { Brand.setDockIcon(scheme) }
    .modifier(
      AccountSheets(
        selection: { text in
          model.section = "chat"
          model.target = nil
          model.question += (model.question.isEmpty ? "" : "\n") + text
          model.notice = "已带回所选文字，尚未发送。请先检查是否包含敏感信息。"
        }, sites: model.sites)
    )
    .sheet(item: $model.draft) { EditSkill(model: model, draft: $0) }
    .sheet(item: $model.note) { EditNote(note: $0) }
    .sheet(isPresented: $model.permissions) { PermissionSettings() }
    .sheet(isPresented: $model.speechSettings) { SpeechSettings() }
    .sheet(isPresented: $model.settings) {
      OnlineSettings(current: model.online?.provider ?? .deepseek) { model.online = $0 }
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
  private let mini = FloatingPanel(
    contentRect: NSRect(x: 0, y: 0, width: 330, height: 72),
    styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  private var shortcut: Shortcut?
  private var item: NSStatusItem?
  private var idleTimer: Timer?
  private var hideAfterFullScreen = false
  private var lastActive = ProcessInfo.processInfo.systemUptime

  private func addMenu() {
    let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item = status
    status.button?.image = Brand.menu
    status.button?.toolTip = "OpenSkydive"
    let menu = NSMenu()
    if isPersonalApp {
      shortcut = Shortcut { [weak self] in self?.chat() }
      let enabled = shortcut?.install() == true
      menu.addItem(
        withTitle: enabled ? "个人助理    ⌃⌥空格" : "个人助理", action: #selector(chat), keyEquivalent: ""
      ).target = self
      if !enabled { model.notice = "快捷键已被占用，请从菜单栏降落伞打开助理。" }
      let main = NSMenu()
      let edit = NSMenu(title: "编辑")
      for (title, action, key) in [
        ("剪切", "cut:", "x"), ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
      ] {
        edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
      }
      main.addItem(withTitle: "OpenSkydive", action: nil, keyEquivalent: "").submenu = NSMenu()
      main.addItem(withTitle: "编辑", action: nil, keyEquivalent: "").submenu = edit
      main.items.first?.submenu?.addItem(
        withTitle: "退出 OpenSkydive", action: #selector(quit), keyEquivalent: "q"
      ).target = self
      let view = NSMenu(title: "窗口")
      view.addItem(
        withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
      view.addItem(
        withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
      let fullScreen = view.addItem(
        withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
      fullScreen.target = window
      fullScreen.keyEquivalentModifierMask = [.control, .command]
      main.addItem(withTitle: "窗口", action: nil, keyEquivalent: "").submenu = view
      NSApp.mainMenu = main
    }
    for (title, action) in [
      ("任务管理", #selector(tasks)), ("显示浮窗", #selector(showMini)), ("关闭浮窗", #selector(closeMini)),
      ("退出 OpenSkydive", #selector(quit)),
    ] {
      let entry = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
      entry.target = self
    }
    status.menu = menu
  }
  @objc private func chat() {
    model.voice.cancel()
    model.section = "chat"
    show()
  }
  @objc private func tasks() {
    model.voice.cancel()
    model.section = "tasks"
    show()
  }
  @objc private func quit() { NSApp.terminate(nil) }
  func applicationWillTerminate(_ notification: Notification) {
    idleTimer?.invalidate()
    model.voice.cancel()
    model.endCall()
    // Closing the native process closes the worker pipe and cancels the queue.
  }
  @objc private func showMini() {
    if !NSScreen.screens.contains(where: { $0.visibleFrame.contains(mini.frame) }),
      let area = NSScreen.main?.visibleFrame
    {
      mini.setFrameOrigin(NSPoint(x: area.maxX - 354, y: area.minY + 25))
    }
    model.miniVisible = true
    lastActive = ProcessInfo.processInfo.systemUptime
    mini.orderFrontRegardless()
    #if !SHOWCASE
      idleTimer?.invalidate()
      idleTimer = Timer.scheduledTimer(
        timeInterval: 0.4, target: self, selector: #selector(checkIdle), userInfo: nil,
        repeats: true)
    #endif
  }
  @objc private func checkIdle() {
    let now = ProcessInfo.processInfo.systemUptime
    if mini.frame.contains(NSEvent.mouseLocation) || model.listening || model.connecting || model.transcript != nil || model.running != nil
    {
      lastActive = now
    } else if now - lastActive >= 8 {
      closeMini()
    }
  }
  @objc private func closeMini() {
    idleTimer?.invalidate()
    idleTimer = nil
    if mini.isVisible && (!window.isVisible || model.section != "chat") { model.voice.cancel(); model.endCall() }
    mini.orderOut(nil)
    model.miniVisible = false
  }
  private func hideBoard() {
    if model.listening || model.connecting { showMini() }
    if !mini.isVisible { model.voice.cancel() }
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
    let notice = Notification.Name(
      (Bundle.main.bundleIdentifier ?? "io.github.aninstein.openskydive") + ".show")
    #if !SHOWCASE
      let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        isPersonalApp
          ? "Library/Caches/OpenSkydive/Personal" : "Library/Application Support/dsh-openskydive")
      try FileManager.default.createDirectory(
        at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      lock = open(folder.appendingPathComponent("assistant.lock").path, O_CREAT | O_RDWR, 0o600)
      guard lock >= 0 else { throw CocoaError(.fileWriteNoPermission) }
      if flock(lock, LOCK_EX | LOCK_NB) != 0 {
        DistributedNotificationCenter.default().postNotificationName(
          notice, object: nil, userInfo: nil, deliverImmediately: true)
        reply(["op": "existing"])
        exit(0)
      }
      DistributedNotificationCenter.default().addObserver(
        self, selector: #selector(show), name: notice, object: nil)
    #endif
    NSApp.delegate = self
    model.show = { [weak self] in self?.show() }
    model.hide = { [weak self] in self?.hideBoard() }
    model.toggleFullScreen = { [weak self] in self?.window.toggleFullScreen(nil) }
    model.revealMini = { [weak self] in self?.showMini() }
    model.dismissMini = { [weak self] in self?.closeMini() }
    window.title = isPersonalApp ? "OpenSkydive · 个人助理" : "OpenSkydive · 任务管理"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = NSHostingView(rootView: Board(model: model))
    window.isMovableByWindowBackground = true
    window.collectionBehavior = [.fullScreenPrimary, .fullScreenAllowsTiling]
    window.contentMinSize = NSSize(width: 800, height: 620)
    window.center()
    if isPersonalApp { _ = window.setFrameAutosaveName("OpenSkydiveMain") }
    mini.backgroundColor = .clear
    mini.isOpaque = false
    mini.isMovableByWindowBackground = true
    mini.level = .floating
    mini.hidesOnDeactivate = false
    mini.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    mini.contentView = NSHostingView(rootView: Companion(model: model))
    if let area = NSScreen.screens.first?.visibleFrame {
      mini.setFrameOrigin(NSPoint(x: area.maxX - 354, y: area.minY + 25))
    }
    #if SHOWCASE
      showMini()
    #else
      _ = mini.setFrameAutosaveName("OpenSkydiveCompanion")
      addMenu()
    #endif
    show()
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
    #endif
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
          let started = self.model.running == nil
          let wasLive = self.model.running?.duplex == true
          self.model.data = data
          if started && self.model.running != nil && isPersonalApp && self.model.running?.duplex != true && self.model.section != "chat" { self.showMini() }
          if self.model.running == nil { self.model.lesson="" }
          if let run = self.model.running, run.duplex == true, run.trace?.last?.phase == "listen",
            self.model.notice != "实时协作中" {
            self.model.notice = "实时协作中"
            self.model.dismissMini()
          }
          if wasLive && self.model.running?.duplex != true {
            let last = data.jobs.last { $0.duplex == true }
            self.model.notice = last?.trace?.last?.detail ?? "实时协作已结束"
            if last?.result == "voice-unavailable" || last?.result == "need-access" {
              self.show()
              self.model.permissions = true
            }
          }
          if !data.error.isEmpty { self.show() }
        } else if let state = try? JSONDecoder().decode(PersonalEvent.self, from: Data(line.utf8)) {
          self.model.accept(state.personal)
        } else if let event = try? JSONDecoder().decode(LibraryEvent.self, from: Data(line.utf8)) {
          self.model.library = event.harness
          if !event.harness.skills.contains(where: {
            $0.name == self.model.skill && $0.enabled == true
          }) {
            self.model.skill = ""
          }
        } else if let flags = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? JSON {
          if let lesson=flags["lesson"] as? String { self.model.lesson=lesson }
          if let draft = flags["draft"] as? String {
            self.model.personal.status = ""
            self.model.section = "skills"
            self.model.draft = Draft(
              text: draft, source: flags["source"] as? String ?? "",
              task: flags["task"] as? String ?? "", external: flags["source"] != nil)
            self.show()
          }
          if let used = flags["used"] as? [String] { self.model.used = used }
          if let view = flags["view"] as? String {
            self.model.section = view
            self.model.question = ""
            self.model.query = ""
          }
          if let link = flags["compat"] as? String, let url = URL(string: link),
            url.scheme == "http", url.host == "127.0.0.1", url.port != nil
          {
            self.model.sites.compat = url
          }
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
