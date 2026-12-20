import SwiftUI
import UniformTypeIdentifiers

struct LibraryState: Decodable {
  struct Skill: Identifiable, Decodable {
    let name, description: String
    let text, source, origin, status, pending, task: String?
    let trusted, enabled, evolved, auto: Bool?
    let version: Int?
    let changes: [String]?
    var id: String { name }
  }
  struct Plugin: Identifiable, Decodable {
    let name, version: String
    var id: String { name }
  }
  var skills: [Skill] = []
  var market: [Skill] = []
  var models: [ModelChoice] = []
  var plugins: [Plugin] = []
  var busy = "", message = "", vision = ""
  var catalogWarning, catalogUpdatedAt: String?
  var running = false
  var canRestore = false
}
struct LibraryEvent: Decodable { let harness: LibraryState }
struct Draft: Identifiable {
  let id = UUID()
  var text: String
  var source = ""
  var task = ""
  var edit = ""
  var external = false
}
struct Note: Identifiable {
  let id = UUID()
  var key: Int?
  var text = ""
  var scope = "个人"
  var kind = "记忆"
  var source = ""
  var cloud = false
  var pinned = false
  var expires: Double = 0
}

struct SideMenu: View {
  @ObservedObject var model: AssistantModel
  @State private var hoveredSection: String?
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.colorSchemeContrast) private var contrast
  private var screenTitle: String { model.fullScreen ? "退出全屏" : "进入全屏" }
  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      HStack(spacing: 6) {
        if !model.compact {
          Logo(size: 26, running:model.taskAnimating)
          Text(appDisplayName).font(.system(size: 16, weight: .medium))
            .lineLimit(1).minimumScaleFactor(0.85)
          Spacer(minLength: 0)
        }
        Button(action: model.toggleFullScreen) {
          Image(systemName: model.fullScreen
            ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
            .frame(width: 30, height: 30).contentShape(Rectangle())
        }.help(screenTitle + "  ⌃⌘F").accessibilityLabel(screenTitle)
      }.padding(.leading, 8).padding(.bottom, 16)
      if model.agentAvailable { nav("chat", "对话", "bubble.left") }
      nav("tasks", "任务看板", "rectangle.split.3x1")
      nav("models", "本机模型", "cube")
      nav("board","屏幕画板","pencil.and.scribble")
      if model.agentAvailable {
        if !model.compact {
          Text("个人助理").font(.system(size: 12, weight: .medium)).foregroundStyle(faded).padding(
            .leading, 12
          ).padding(.top, 19).padding(.bottom, 4)
        } else {
          Divider().padding(.vertical, 9)
        }
        nav("memory", "记忆与经验", "book")
        nav("skills", "技能", "sparkles")
        nav("plugins", "插件", "puzzlepiece.extension")
        nav("env", "环境", "desktopcomputer")
        nav("keys", "密钥与账号", "key")
      } else {
        nav("settings", "设置", "gearshape")
      }
      Spacer()
      if !model.compact, !model.library.busy.isEmpty {
        HStack {
          ProgressView().controlSize(.small)
          Text(model.library.busy).lineLimit(2)
        }.font(.caption).padding(9)
      }
      if !model.compact, let j = model.running {
        Text(j.goal).lineLimit(2).padding(.horizontal, 12)
        Text(j.trace?.last?.title ?? "执行中").foregroundStyle(lime).padding(.horizontal, 12)
      }
      if model.agentAvailable { nav("settings", "设置", "gearshape") }
    }.font(.system(size: 14)).buttonStyle(.plain).padding(12).padding(.top, 14)
      .frame(width: model.compact ? 70 : (appDisplayName == "OpenSkydive" ? 208 : 250))
      .background {
        if reduceTransparency || contrast == .increased { rail }
        else {
          Color(nsColor: .windowBackgroundColor).opacity(scheme == .dark ? 0.34 : 0.28)
            .overlay(alignment: .trailing) { Rectangle().fill(rule).frame(width: 0.5) }
            .ignoresSafeArea()
        }
      }
  }
  func nav(_ key: String, _ text: String, _ icon: String) -> some View {
    Button {
      model.voice.cancel()
      model.section = key
      model.notice = ""
    } label: {
      HStack(spacing: 11) {
        Image(systemName: icon).frame(width: 19)
        if !model.compact {
          Text(text)
          Spacer()
          if key == "tasks" { Text("\(model.data.jobs.count)").font(.caption).monospacedDigit() }
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 12).frame(height: 38)
        .foregroundStyle(model.section == key ? Color.white : Color.primary)
        .background {
          if model.section == key {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
              .fill(lime.gradient).shadow(color: lime.opacity(0.16), radius: 4, y: 2)
          } else if hoveredSection == key {
            RoundedRectangle(cornerRadius: 11, style: .continuous).fill(rule)
          }
        }.contentShape(Rectangle())
    }.help(text).accessibilityLabel(text)
      .onHover { inside in
        if inside { hoveredSection = key }
        else if hoveredSection == key { hoveredSection = nil }
      }
  }
}

struct HarnessView: View {
  @ObservedObject var model: AssistantModel
  @State private var search = ""
  @State private var spec = ""
  @State private var address = ""
  @State private var market = false
  @State private var confirmPlugin = false
  @State private var approve: LibraryState.Skill?
  @State private var binding: LibraryState.Skill?
  @State private var remove: ModelChoice?
  private var state: LibraryState { model.library }
  private var heading: String {
    [
      "board":"屏幕画板", "models": "本机模型", "settings": "设置", "memory": "记忆与经验", "skills": "技能", "plugins": "插件",
      "env": "环境", "keys": "密钥与账号",
    ][model.section] ?? "Harness"
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack {
        Text(heading).font(.system(size: 24, weight: .semibold))
        Spacer()
        if model.section == "memory" {
          Button("添加记录") { model.note = Note() }.buttonStyle(.borderedProminent)
        }
        if model.section == "skills" {
          Button("导入技能") { model.draft = Draft(text: "", external: true) }.buttonStyle(
            .borderedProminent)
        }
        if model.section == "models" {
          HStack(spacing: 7) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("搜索模型", text: $search).textFieldStyle(.plain)
            if !search.isEmpty {
              Button { search = "" } label: { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("清除搜索")
            }
          }.padding(.horizontal, 12).frame(maxWidth: 226, minHeight: 34).configurationGroup()
          Button("配置在线 API") { model.voice.cancel(); model.settings = true }
            .controlSize(.large)
        }
      }
      if ["skills", "memory"].contains(model.section) {
        TextField("搜索" + heading, text: $search).textFieldStyle(.roundedBorder).frame(maxWidth: 340)
      }
      if model.section == "models" { CatalogTools(model:model) }
      if model.section == "models", let warning = state.catalogWarning {
        Label(warning, systemImage:"exclamationmark.triangle").foregroundStyle(.orange).font(.callout)
      }
      if model.section != "settings" && !state.busy.isEmpty {
        HStack {
          ProgressView().controlSize(.small)
          Text(state.busy)
          Spacer()
          if !state.busy.contains("DSH") { Button("停止") { model.emit("modelStop") } }
        }
      }
      if model.section != "settings" && !state.message.isEmpty {
        HStack {
          Text(state.message)
          Spacer()
          Button("关闭") { model.library.message = "" }.buttonStyle(.plain)
        }
        .foregroundStyle(lime).font(.callout)
      }
      if !model.personal.warning.isEmpty { Text(model.personal.warning).foregroundStyle(.orange) }
      if !model.notice.isEmpty { Text(model.notice).foregroundStyle(.orange) }
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          switch model.section {
          case "board": boardPage
          case "models": models
          case "memory": memories
          case "skills": skills
          case "plugins": plugins
          case "env", "keys":
            AccountsView(model: model, sites: model.sites, environment: model.section == "env")
          default: settings
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
          .padding(.vertical, 8)
      }
    }.padding(.horizontal, 32).padding(.top, 20)
      .onChange(of: model.section) {
        search = ""
        market = false
      }
      .alert("确认运行第三方插件？", isPresented: $confirmPlugin) {
        Button("取消", role: .cancel) {}
        Button("信任并安装") {
          model.emit("pluginAdd", id: spec)
          spec = ""
        }
      } message: {
        Text("插件可以执行本机代码。兼容运行时拥有独立配置目录，但没有系统级沙箱。请仅安装信任的来源。")
      }
      .sheet(item: $approve) { item in
        VStack(alignment: .leading, spacing: 14) {
          Text("审核更新 · " + item.name).font(.title3)
          HStack {
            preview("当前版本", item.text ?? "")
            preview("待更新版本", item.pending ?? "")
          }
          HStack {
            Button("取消") { approve = nil }
            Spacer()
            Button("采用新版本") {
              model.emit("skillApprove", id: item.name)
              approve = nil
            }
          }
        }.padding(24).frame(width: 760, height: 490)
      }
      .sheet(item: $binding) { item in
        VStack(alignment: .leading, spacing: 18) {
          Text("绑定更新源 · " + item.name)
          TextField("HTTPS SKILL.md 地址", text: $address)
          HStack {
            Button("取消") { binding = nil }
            Spacer()
            Button("绑定") {
              reply(["op": "skillBind", "id": item.name, "source": address])
              binding = nil
            }
          }
        }.padding(26).frame(width: 480)
      }
      .alert(
        "删除本机模型文件？", isPresented: Binding(get: { remove != nil }, set: { if !$0 { remove = nil } }),
        presenting: remove
      ) { item in
        Button("取消", role: .cancel) {}
        Button("删除", role: .destructive) { model.emit("modelRemove", id: item.id) }
      } message: { item in
        Text(item.name + " 可在模型市场重新安装。")
      }
  }
  func preview(_ label: String, _ content: String) -> some View {
    VStack(alignment: .leading) {
      Text(label)
      ScrollView {
        Text(content).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
  func matches(_ value: String) -> Bool {
    search.isEmpty || value.localizedCaseInsensitiveContains(search)
  }
  func title(_ text: String, _ desc: String) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(text).font(.system(size: 15, weight: .medium)).textSelection(.enabled)
      Text(desc).font(.system(size: 12)).foregroundStyle(faded).textSelection(.enabled)
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
  private func setting<Control: View>(_ icon: String, _ name: String, _ detail: String,
                                       tint: Color = .blue, @ViewBuilder control: () -> Control) -> some View {
    HStack(spacing: 14) {
      Image(systemName: icon).font(.system(size: 16, weight: .medium))
        .foregroundStyle(.white).frame(width: 34, height: 34)
        .background(tint.gradient, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityHidden(true)
      title(name, detail)
      control()
    }.padding(.horizontal, 18).padding(.vertical, 16)
  }

  private var boardPage:some View {
    VStack(alignment:.leading,spacing:14){
      VStack(spacing:0){
        setting("pencil.and.scribble","直接在桌面上画图","拖动图形，双击编辑。左上角相机保存整屏截图，× 退出。",tint:.indigo){
          Button(model.boardActive ? "关闭画板" : "打开画板"){model.showInk(InkPlan(model.boardActive ? "close" : "open"))}
            .buttonStyle(.borderedProminent).controlSize(.large)
        }
        InkPreferences(model:model)
      }.configurationGroup()
      setting("camera","截图保存位置","图片 / OpenSkydive · PNG 格式，保存当前屏幕和画板内容。",tint:.blue){
        Button("打开文件夹"){
          let dir=InkSettings.file(UUID()).deletingLastPathComponent()
          do {
            try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            NSWorkspace.shared.open(dir)
          } catch {model.notice="无法打开截图文件夹"}
        }
      }.configurationGroup()
      setting("folder","画板配置 · board.json","CLI、MCP 和桌面版共用，修改后自动生效。",tint:.teal){
        Button("打开配置目录"){
          NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:model.boardPath)])
        }.disabled(model.boardPath.isEmpty).help(model.boardPath)
      }.configurationGroup()
    }
  }
  var settings: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("桌面显示").font(.headline)
      VStack(spacing: 0) {
        setting("rectangle.on.rectangle", "桌面浮窗", "在其他窗口上方显示，可拖动调整位置。") {
          Toggle("桌面浮窗", isOn: Binding(
            get: { model.miniVisible },
            set: { if $0 { model.revealMini() } else { model.dismissMini() } }
          )).toggleStyle(.switch).labelsHidden().accessibilityLabel("桌面浮窗")
        }
        Divider().padding(.leading, 66)
        setting("keyboard","悬浮球快捷键","按一次显示，再按隐藏。隐藏时会暂停操作。",tint:.indigo) {
          ShortcutPicker(shortcut:model.shortcut)
        }
        Divider().padding(.leading,66)
        setting("waveform","语音来源","单次听写与朗读可分别选用本机、豆包或 MOSS。",tint:.teal) {
          Button("语音设置") { model.speechSettings = true }
        }
        Divider().padding(.leading,66)
        setting("rectangle.inset.filled", "屏幕边缘跑马灯", "执行任务、播放画板动画或朗读时显示流光，暂停或结束时淡出。", tint: .indigo) {
          Toggle("屏幕边缘跑马灯", isOn: $model.edgeGlowEnabled)
            .toggleStyle(.switch).labelsHidden().accessibilityLabel("屏幕边缘跑马灯")
        }
        Divider().padding(.leading, 66)
        setting("pencil.and.scribble","屏幕画板","空白处默认穿透。点左上角 × 关闭画板和旁白。"){
          Button("打开画板"){model.showInk(InkPlan("open"))}
        }
        InkPreferences(model:model)
      }.configurationGroup()
      Text("权限与数据").font(.headline).padding(.top, 12)
      VStack(spacing: 0) {
        setting("lock.shield", "系统权限", "检查屏幕录制、辅助功能与语音输入权限。", tint: .teal) {
          Button("权限检查") { model.permissions = true }.controlSize(.large)
        }
        if model.agentAvailable {
          Divider().padding(.leading,66)
          setting("bubble.left","个人助理",model.agentRunning ? "结束助理后，悬浮窗、CLI 和 MCP 仍可使用。" : "打开对话时启动，沿用 Desktop 会话和记忆。") {
            Button(model.agentRunning ? "结束助理" : "打开对话") {
              if model.agentRunning { model.emit("agentClose") } else { model.section = "chat" }
            }.disabled(model.listening || model.connecting || !model.personal.status.isEmpty || model.running != nil || !model.question.isEmpty)
              .help(model.question.isEmpty ? "只结束 Desktop 个人助理" : "请先处理对话草稿")
          }
        }
        Divider().padding(.leading, 66)
        setting("folder", "本机数据", "查看本机模型偏好和任务看板记录。") {
          Menu("在 Finder 中查看") {
            let support = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support")
            ForEach(model.agentAvailable ? ["dsh-openskydive","OpenSkydive","OpenSkydive/Desktop","OpenSkydive/Personal"] : ["dsh-openskydive","OpenSkydive"],id:\.self) { path in
              let url = support.appendingPathComponent(path)
              if FileManager.default.fileExists(atPath:url.path) {
                Button(["dsh-openskydive":"视觉模型与任务","OpenSkydive":"共享配置",
                        "OpenSkydive/Desktop":"对话与记忆","OpenSkydive/Personal":"旧版数据"][path] ?? path) {
                  NSWorkspace.shared.open(url)
                }
              }
            }
          }.fixedSize().controlSize(.large)
        }
      }.configurationGroup()
      HStack {
        Text(appDisplayName + " " + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""))
          .foregroundStyle(faded)
        Spacer()
        Link("项目与更新 ↗", destination: URL(string: "https://github.com/aninstein/openskydive")!)
      }.font(.callout).padding(.top, 8)
    }
  }

  @ViewBuilder func modelRow(_ item: ModelChoice) -> some View {
    HStack(spacing:14) {
      Image(systemName: item.ready ? "checkmark.circle.fill" : "arrow.down.circle")
        .font(.system(size:20)).foregroundStyle(item.ready ? (configurationTint) : faded).frame(width:25)
      VStack(alignment:.leading,spacing:5) {
        Text(item.name).font(.system(size:15,weight:.medium))
        Text(item.size + " · " + (item.backend ?? (item.vision == true ? "本机视觉" : "本机对话")))
          .foregroundStyle(faded).font(.callout)
        if let bench=item.bench {
          Text(bench).foregroundStyle(faded).font(.caption).monospacedDigit()
        }
      }
      Spacer()
      if item.ready {
        if item.weightsOnly == true {
          Text("仅权重").font(.caption).foregroundStyle(faded)
          if let path = item.path {
            Button("查看权重") {NSWorkspace.shared.open(URL(fileURLWithPath:path))}
          }
        } else {
          if model.agentAvailable {
            Button(model.chatModel == item.id && model.online == nil ? "当前对话" : "用于对话") {
              model.emit("chatModel", id:item.id); model.online=nil
            }
          }
          if item.vision == true {
            Button(state.vision == item.id && (model.agentAvailable || model.online == nil) ? "当前视觉" : "用于视觉") {
              model.emit("select",id:item.id)
              model.online=nil
            }
          }
        }
        Button("校验") { model.emit("modelVerify",id:item.id) }
        if model.agentRunning {
          Button { remove=item } label: { Image(systemName:"trash") }.help("删除模型")
        }
      } else {
        Button(item.weightsOnly == true ? "下载权重" : "安装") { model.emit("modelInstall",id:item.id) }
      }
      Link(destination:URL(string:item.repo.map{"https://huggingface.co/"+$0} ?? "https://ollama.com/library/"+item.id)!) {
        Image(systemName:"arrow.up.right")
      }.help("查看来源与许可")
    }.disabled(model.catalogBusy)
  }
  var models: some View {
    let filtered=state.models.filter { matches($0.name+" "+$0.id) }
    let installed=filtered.filter{$0.ready}
    let available=filtered.filter{!$0.ready}
    return VStack(alignment:.leading,spacing:14) {
      if model.agentAvailable {
        title("当前分工","对话 · " + (model.online?.model ?? model.chatModel ?? "未选择") + "     桌面视觉 · " + state.vision)
      } else if let remote = model.online {
        title(remote.provider.rawValue + " · " + remote.model, remote.images ? "发送文字与整屏截图" : "仅发送屏幕文字")
      }
      if model.online != nil { Button("切回本机模型") { model.online = nil } }
      HStack {
        Text("已安装 · "+String(installed.count)).font(.headline)
        Spacer()
        Text("切换仅影响新任务").font(.caption).foregroundStyle(faded)
      }
      if installed.isEmpty {Text("暂无匹配的已安装模型").foregroundStyle(faded)}
      ModelList(items: installed) { modelRow($0) }
      HStack {
        Text("可安装").font(.headline)
        Picker("模型来源",selection:$model.shop) {
          Text("推荐模型 · " + String(available.count)).tag(false)
          Text("Ollama 商店").tag(true)
        }.pickerStyle(.segmented).labelsHidden().frame(width:255)
        Spacer()
        if !model.shop && available.contains(where: { $0.bench != nil }) {
          Link("查看基准 ↗",destination:URL(string:"https://openskydive.ai/benchmarks/")!).font(.callout)
        }
      }.padding(.top, 8)
      if model.shop { ShopModels(model:model,search:search) }
      else {
        if available.isEmpty { Text("暂无匹配的可安装模型").foregroundStyle(faded) }
        if let starter=available.first(where:{$0.id=="qwen3-vl:4b-instruct"}) {
          HStack {
            Text("默认使用千问 4B，其他模型按需下载。")
            Spacer()
            Button("安装千问 4B"){ model.emit("modelInstall",id:starter.id) }
              .buttonStyle(.borderedProminent).disabled(model.catalogBusy)
          }
        }
        if available.contains(where: { $0.bench != nil }) {
          Text("静态点击 · 720p · 19 个目标 · RTX PRO 6000").font(.caption).foregroundStyle(faded)
        }
        if available.contains(where: { $0.weightsOnly == true }) {
          Text("标为「下载权重」的模型可校验、导出，暂不能直接驱动桌面。").font(.callout).foregroundStyle(faded)
        }
        ModelList(items: available) { modelRow($0) }
      }
    }
  }
  var memories: some View {
    Group {
      HStack {
        Text("本机优先，仅向在线模型提供明确开启共享的记录。").foregroundStyle(faded)
        Spacer()
        TextField("当前项目", text: $model.scope).frame(width: 155)
      }
      if model.personal.memories.isEmpty { Text("添加工作偏好，或从任务详情保存一条经验。").foregroundStyle(faded) }
      ForEach(model.personal.memories.filter { matches($0.text + " " + $0.scope) }) { m in
        Divider()
        HStack {
          title(
            m.text,
            [
              m.kind, m.scope, m.cloud == 1 ? "允许在线使用" : "仅本机", m.pinned == 1 ? "常用" : "相关时引用",
              m.source.isEmpty ? "" : "来源 #" + m.source.prefix(8),
            ].filter { !$0.isEmpty }.joined(separator: " · "))
          Button("编辑") {
            model.note = Note(
              key: m.id, text: m.text, scope: m.scope, kind: m.kind, source: m.source,
              cloud: m.cloud == 1, pinned: m.pinned == 1, expires: m.expires)
          }
          Button("移除") { reply(["op": "forget", "id": m.id]) }
        }
      }
    }
  }
  var skills: some View {
    Group {
      Picker("范围", selection: $market) {
        Text("我的技能").tag(false)
        Text("技能市场").tag(true)
      }.labelsHidden().pickerStyle(.segmented).frame(width: 240)
      Text("可在任务里选择步骤，或直接说「把这部分沉淀成 skills」。外部技能仅作为方法说明使用，不自动执行附带脚本。").foregroundStyle(faded)
      ForEach((market ? state.market : state.skills).filter { matches($0.name + $0.description) }) {
        item in
        Divider()
        HStack {
          title(item.name, item.description)
          if item.evolved == true {
            Text("self-evolving").font(.caption).foregroundStyle(lime).padding(5).background(
              lime.opacity(0.1), in: RoundedRectangle(cornerRadius: 5))
          }
          if market {
            let installed = state.skills.contains { $0.id == item.id }
            Button(installed ? "已安装" : "安装") { model.emit("skillMarket", id: item.name) }.disabled(
              installed)
          } else {
            Button("在对话中用") {
              model.skill = item.name
              model.section = "chat"
            }.disabled(item.enabled != true)
            Button(item.enabled == true ? "停用" : "启用") { model.emit("skillEnable", id: item.name) }
          }
        }
        if !market { skillOptions(item) }
      }
    }
  }
  func skillOptions(_ item: LibraryState.Skill) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        let meta = [item.origin ?? "", "v" + String(item.version ?? 1), item.status ?? ""]
        Text(meta.joined(separator: " · ")).foregroundStyle(faded)
        if item.pending != nil { Button("审核差异") { approve = item } }
      }
      DisclosureGroup("内容、版本和更新策略") {
        VStack(alignment: .leading, spacing: 10) {
          Text(item.text ?? "").textSelection(.enabled).font(.callout)
          if let src = item.source, !src.isEmpty {
            Text(src).textSelection(.enabled).foregroundStyle(faded)
            Toggle(
              "每天检查更新",
              isOn: Binding(
                get: { item.auto == true }, set: { _ in model.emit("skillAuto", id: item.id) }))
            Toggle(
              "信任来源，允许无新增权限的说明更新自动生效",
              isOn: Binding(
                get: { item.trusted == true }, set: { _ in model.emit("skillTrust", id: item.id) }))
          }
          HStack {
            Button("编辑") { model.draft = Draft(text: item.text ?? "", edit: item.id) }
            Button("更新源") {
              address = item.source ?? ""
              binding = item
            }
            if item.source?.isEmpty == false {
              Button("检查更新") { model.emit("skillCheck", id: item.id) }
            }
            if (item.version ?? 0) > 1 { Button("回退") { model.emit("skillBack", id: item.id) } }
            Button("移除") {
              model.emit("skillRemove", id: item.id)
              if model.skill == item.id { model.skill = "" }
            }
          }
          Text((item.changes ?? []).joined(separator: "  /  ")).font(.caption).foregroundStyle(
            faded)
        }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
  var plugins: some View {
    Group {
      HStack {
        title("DSH 兼容运行时", "独立 Web 配置 · 0.3.0-rc.3 · " + (state.running ? "运行中" : "未启动"))
        if state.canRestore && !state.running {
          Button("回退插件目录") { model.emit("pluginBack") }.help("还原上一次从此页安装或卸载前的 Web 配置及插件")
        }
        if state.running { Button("停止") { model.emit("pluginStop") } }
        Button("打开插件市场") { model.emit("pluginOpen") }.buttonStyle(.borderedProminent)
      }
      Text("首次启动会解压自带运行时。可在独立 DSH 页面管理市场插件、界面和模型。仅安装可信代码，配置隔离不等同于系统沙箱。").foregroundStyle(faded)
      HStack {
        TextField("npm 包名、GitHub 网址或 tgz 路径", text: $spec)
        Button("选择文件") {
          let p = NSOpenPanel()
          p.allowedContentTypes = [UTType(filenameExtension: "tgz") ?? .archive]
          if p.runModal() == .OK { spec = p.url?.path ?? "" }
        }
        Button("安装") { confirmPlugin = true }.disabled(spec.isEmpty || state.running)
      }
      ForEach(state.plugins) { plugin in
        Divider()
        HStack {
          title(plugin.name, plugin.version)
          Button("指定版本") { spec = plugin.name + "@" }.disabled(state.running)
          Button("卸载") { model.emit("pluginRemove", id: plugin.name) }.disabled(state.running)
        }
      }
      Link(
        "官方插件索引说明 ↗",
        destination: URL(
          string: "https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market")!)
    }
  }
}

struct EditNote: View {
  @State var note: Note
  @Environment(\.dismiss) var dismiss
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("保存到 Harness").font(.title3)
      Picker("分类", selection: $note.kind) {
        Text("记忆").tag("记忆")
        Text("经验").tag("经验")
      }.pickerStyle(.segmented)
      TextField("个人，或指定项目名称", text: $note.scope)
      TextEditor(text: $note.text).font(.body).frame(height: 120).padding(6).overlay(
        RoundedRectangle(cornerRadius: 7).stroke(rule))
      Toggle("常用记录", isOn: $note.pinned)
      Toggle("允许提供给在线模型", isOn: $note.cloud)
      Toggle(
        "限时使用",
        isOn: Binding(
          get: { note.expires > 0 },
          set: {
            note.expires =
              $0 ? Date().addingTimeInterval(2_592_000).timeIntervalSince1970 * 1000 : 0
          }))
      if note.expires > 0 {
        DatePicker(
          "截止日期",
          selection: Binding(
            get: { Date(timeIntervalSince1970: note.expires / 1000) },
            set: { note.expires = $0.timeIntervalSince1970 * 1000 }))
      }
      HStack {
        Text("请勿填写密码和令牌。").foregroundStyle(faded)
        Spacer()
        Button("取消") { dismiss() }
        Button("保存") {
          reply([
            "op": note.key == nil ? "remember" : "editMemory", "id": note.key ?? 0,
            "text": note.text, "kind": note.kind, "scope": note.scope, "cloud": note.cloud,
            "pinned": note.pinned, "source": note.source, "expires": note.expires,
          ])
          dismiss()
        }.disabled(note.text.isEmpty || note.text.utf16.count > 1200).keyboardShortcut(
          .defaultAction)
      }
    }.padding(25).frame(width: 510)
  }
}

struct EditSkill: View {
  @ObservedObject var model: AssistantModel
  @State var draft: Draft
  @Environment(\.dismiss) var dismiss
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(draft.external ? "导入 SKILL.md" : "技能草稿").font(.title2)
      if draft.external {
        HStack {
          TextField("HTTPS 或 GitHub SKILL.md 地址", text: $draft.source)
          Button("获取") {
            model.draft = nil
            reply(["op": "skillFetch", "source": draft.source])
          }.disabled(draft.source.isEmpty)
          Button("本地文件") {
            let p = NSOpenPanel()
            p.allowedContentTypes = [
              UTType(filenameExtension: "md") ?? .plainText, .zip, .gzip,
              UTType(filenameExtension: "tgz") ?? .archive,
            ]
            if p.runModal() == .OK, let url = p.url {
              if url.pathExtension.lowercased() == "md",
                let text = try? String(contentsOf: url, encoding: .utf8)
              {
                draft.text = text
                draft.source = ""
              } else {
                model.draft = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                  reply(["op": "skillPackage", "source": url.path])
                }
              }
            }
          }
        }
      }
      Text("审核触发条件和步骤，移除真实主机名、账号、密钥和私人数据。此处保存方法说明，不会重放任务。").foregroundStyle(faded)
      TextEditor(text: $draft.text).font(.system(.body, design: .monospaced)).padding(9).overlay(
        RoundedRectangle(cornerRadius: 8).stroke(rule))
      HStack {
        Button("取消") { dismiss() }
        Spacer()
        Button("检查并保存") {
          reply([
            "op": draft.external ? "skillImport" : draft.edit.isEmpty ? "skillCreate" : "skillEdit",
            "id": draft.edit, "text": draft.text, "source": draft.source, "task": draft.task,
          ])
          model.section = "skills"
          dismiss()
        }.keyboardShortcut(.defaultAction).disabled(draft.text.isEmpty)
      }
    }.padding(24).frame(width: 650, height: 490)
  }
}

private struct InkPreferences: View {
  @ObservedObject var model:AssistantModel
  private var background:Binding<Int> {Binding(get:{model.boardBackground},set:{model.changeBoard(background:$0)})}
  private var elements:Binding<Int> {Binding(get:{model.boardElements},set:{model.changeBoard(elements:$0)})}

  private func row(_ name:String,_ value:Binding<Int>,_ minimum:Int,_ maximum:Int) -> some View {
    HStack(spacing:12) {
      Text(name)
      Spacer()
      Slider(value:Binding(get:{ Double(value.wrappedValue) },set:{value.wrappedValue=Int($0)}),
             in:Double(minimum)...Double(maximum),step:5).frame(width:160).accessibilityLabel(name)
      Text("\(value.wrappedValue)%").monospacedDigit().frame(width:46,alignment:.trailing)
    }.padding(.horizontal,18).padding(.leading,36)
  }
  var body: some View {
    VStack(spacing:10){
      row("整屏背景不透明度",background,5,30)
      row("元素底色不透明度",elements,0,60)
      Text("数值越大，底色越明显。文字、轮廓和连线保持清晰。")
        .font(.caption).foregroundStyle(.secondary).frame(maxWidth:.infinity,alignment:.leading).padding(.leading,54)
    }.padding(.bottom,16)
      .disabled(model.boardPath.isEmpty)
  }
}
