import SwiftUI
import UniformTypeIdentifiers

struct LibraryState: Decodable {
  var models: [ModelChoice] = []
  var busy = "", message = "", vision = ""
  var catalogWarning, catalogUpdatedAt: String?
  var running = false
  var canRestore = false
}
struct LibraryEvent: Decodable { let harness: LibraryState }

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
      if model.data.held || !model.deferred.isEmpty || model.data.jobs.contains(where: { $0.active }) || model.section == "tasks" { nav("tasks", "运行与等待", "clock") }
      nav("models", "模型管理", "cube")
      nav("board","屏幕画板","pencil.and.scribble")
      nav("settings", "设置", "gearshape")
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
  private var state: LibraryState { model.library }
  private var heading: String {
    [
      "board":"屏幕画板", "models":"模型管理", "settings":"设置"
    ][model.section] ?? "Harness"
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack {
        Text(heading).font(.system(size: 24, weight: .semibold))
        Spacer()
        if model.section == "models" {
          HStack(spacing: 7) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("搜索模型", text: $search).textFieldStyle(.plain)
            if !search.isEmpty {
              Button { search = "" } label: { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("清除搜索")
            }
          }.padding(.horizontal, 12).frame(maxWidth: 226, minHeight: 34).configurationGroup()
        }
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
      if !model.notice.isEmpty { Text(model.notice).foregroundStyle(.orange) }
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          switch model.section {
          case "board": boardPage
          case "models": models
          default: settings
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
          .padding(.vertical, 8)
      }
    }.padding(.horizontal, 32).padding(.top, 20)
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
      setting("folder","画板配置 · board.json","CLI 和 MCP 共用，修改后自动生效。",tint:.teal){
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
        Divider().padding(.leading, 66)
        setting("folder", "本机数据", "查看本机模型偏好和任务记录。") {
          Menu("在 Finder 中查看") {
            let support = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support")
            ForEach(["dsh-openskydive","OpenSkydive"],id:\.self) { path in
              let url = support.appendingPathComponent(path)
              if FileManager.default.fileExists(atPath:url.path) {
                Button(path == "OpenSkydive" ? "共享配置" : "视觉模型与任务") {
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
      Image(systemName: item.ready ? (item.weightsOnly == true ? "shippingbox" : "checkmark.circle.fill") : "arrow.down.circle")
        .font(.system(size:20)).foregroundStyle(item.ready && item.weightsOnly != true ? configurationTint : faded).frame(width:25)
      VStack(alignment:.leading,spacing:5) {
        HStack(spacing:7) {
          Text(item.name).font(.system(size:15,weight:.medium))
          if item.recommended == true {
            Text("推荐").font(.caption.weight(.semibold)).foregroundStyle(configurationTint)
              .padding(.horizontal,7).padding(.vertical,2).background(configurationTint.opacity(0.11),in:Capsule())
          }
        }
        Text(item.size + " · " + (item.backend ?? (item.vision == true ? "本机视觉" : "本机对话")))
          .foregroundStyle(faded).font(.callout)
        if let engine = item.engine {
          Text(engine + " · 仅桌面视觉").foregroundStyle(faded).font(.caption)
        }
        if let bench=item.bench {
          Text(bench).foregroundStyle(faded).font(.caption).monospacedDigit()
        }
      }
      Spacer()
      if item.ready {
        if item.weightsOnly == true {
          Text(item.engine == nil ? "仅权重 · 暂不可运行" : "需安装引擎").font(.caption).foregroundStyle(faded)
            .help("已下载模型文件，OpenSkydive 尚未接入此模型的推理引擎。")
          if let path = item.path {
            Button("查看权重") {NSWorkspace.shared.open(URL(fileURLWithPath:path))}
          }
        } else {
          if item.vision == true {
            Button(state.vision == item.id && model.online == nil ? "当前视觉" : "用于视觉") {
              model.useLocal(.vision,id:item.id)
            }
          }
        }
        Button("校验") { model.emit("modelVerify",id:item.id) }
      } else {
        Button(item.weightsOnly == true && item.engine == nil ? "下载权重" : "安装") { model.emit("modelInstall",id:item.id) }
      }
      Link(destination:URL(string:item.repo.map{"https://huggingface.co/"+$0} ?? "https://ollama.com/library/"+item.id)!) {
        Image(systemName:"arrow.up.right")
      }.help("查看来源与许可")
    }.disabled(model.catalogBusy)
  }
  var models: some View {
    let filtered=state.models.filter { matches($0.name+" "+$0.id) }
    let runnable=filtered.filter{$0.ready && $0.weightsOnly != true}
    let weights=filtered.filter{$0.ready && $0.weightsOnly == true}
    let installed=runnable + weights
    let available=filtered.filter{!$0.ready}
    return VStack(alignment:.leading,spacing:14) {
      HStack {
        Text("当前分工").font(.headline)
        Spacer()
        Text("切换仅影响新任务").font(.caption).foregroundStyle(faded)
      }
      HStack(spacing:12) {
        VStack(alignment:.leading,spacing:7) {
          Label("文本理解",systemImage:"text.bubble").font(.callout.weight(.medium))
          Text("宿主处理目标与对话，本机任务可用视觉模型理解文字。")
            .font(.callout).foregroundStyle(faded).fixedSize(horizontal:false,vertical:true)
        }.frame(maxWidth:.infinity,alignment:.leading).padding(14).configurationGroup()
        ModelAssignment(model:model, role:.vision)
      }.disabled(model.catalogBusy)
      OnlineModelList(model:model, search:search)
      VStack(alignment:.leading,spacing:9) {
        HStack {
          Text("本机模型").font(.headline)
          Text("可运行 " + String(runnable.count) + (weights.isEmpty ? "" : "  ·  仅权重 " + String(weights.count)))
            .font(.callout).foregroundStyle(faded)
        }
        VStack(spacing:0) {
          if installed.isEmpty {
            Text("暂无匹配的已安装模型").foregroundStyle(faded)
              .frame(maxWidth:.infinity,alignment:.leading).padding(.horizontal,16).padding(.vertical,12)
          } else {
            ModelRows(items:installed) { modelRow($0) }
          }
          if let plugin = state.models.first(where: { $0.engine != nil }), let engine = plugin.engine {
            Divider().padding(.horizontal,16)
            HStack(spacing:14) {
              Image(systemName:"puzzlepiece.extension").foregroundStyle(faded).frame(width:25)
              Text("本机推理引擎").font(.callout.weight(.medium))
              Text(engine + " · " + (plugin.engineVersion ?? "未安装")).foregroundStyle(faded)
              Spacer()
              Button(plugin.engineVersion == nil ? "安装引擎" : "检查并更新") {
                model.emit(plugin.engineVersion == nil ? "engineInstall" : "engineUpdate",id:engine)
              }.disabled(model.catalogBusy)
            }.font(.callout).padding(.horizontal,16).padding(.vertical,10)
          }
        }.configurationGroup()
      }.padding(.top,6)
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

extension ModelChoice {
  func unavailableReason(for role: ModelRole) -> String? {
    if !ready { return "未安装" }
    if weightsOnly == true { return engine == nil ? "仅权重，暂不可运行" : "请先安装推理引擎" }
    if role == .chat && visionOnly == true { return "仅桌面视觉" }
    if role == .vision && vision != true { return "不支持视觉" }
    return nil
  }
}

private struct ModelAssignment: View {
  @ObservedObject var model: AssistantModel
  let role: ModelRole
  private var installed: [ModelChoice] {
    model.library.models.filter { $0.ready }
  }
  private var local: String {
    if role == .vision { return model.library.vision }
    return ""
  }
  private var remote: OnlineReference? { model.assignments.selected(role) }
  private var detail: String {
    guard let remote else { return "本机" }
    if role == .chat { return remote.provider.rawValue }
    return remote.images ? "在线 · 含主屏截图" : "在线 · 仅屏幕文字"
  }
  var body: some View {
    let current = local
    let choices = installed
    let name = remote?.model ?? choices.first(where: { $0.id == current && $0.unavailableReason(for:role) == nil })?.name ?? "选择模型"
    HStack(spacing:11) {
      Image(systemName:role == .vision ? "viewfinder" : "bubble.left")
        .font(.system(size:16,weight:.medium)).foregroundStyle(configurationTint)
        .frame(width:32,height:32).background(configurationTint.opacity(0.10),in:RoundedRectangle(cornerRadius:9))
      VStack(alignment:.leading,spacing:4) {
        HStack(spacing:7) {
          Text(role.rawValue).font(.callout.weight(.medium))
          Text(detail).font(.caption).foregroundStyle(remote == nil ? faded : Color.orange)
        }.lineLimit(1)
        Menu {
          options(choices, current:current)
        } label: {
          Text(name).lineLimit(1).truncationMode(.middle)
        }
        .menuStyle(.borderlessButton).menuIndicator(.visible).font(.system(size:14,weight:.medium))
        .frame(maxWidth:.infinity,alignment:.leading)
        .accessibilityLabel(role.rawValue + "模型").accessibilityValue(name + " · " + detail)
        .help((remote?.provider.rawValue ?? "本机") + " · " + (remote?.model ?? current))
      }
    }.frame(maxWidth:.infinity,alignment:.leading).padding(.horizontal,14).padding(.vertical,10)
      .configurationGroup()
  }

  @ViewBuilder private func options(_ choices:[ModelChoice], current:String) -> some View {
      Section("本机模型") {
        if choices.isEmpty { Text("暂无可用的本机模型") }
        ForEach(choices.filter { $0.unavailableReason(for:role) == nil }) { item in
          Button {
            model.useLocal(role,id:item.id)
          } label: {
            if remote == nil && current == item.id { Label(item.name,systemImage:"checkmark") }
            else { Text(item.name) }
          }
        }
        ForEach(choices) { item in
          if let reason = item.unavailableReason(for:role) {
            Text(item.name + " · " + reason).disabled(true)
          }
        }
      }
      Section("在线模型") {
        ForEach(model.assignments.options(role), id:\.fingerprint) { ref in
          let title = ref.provider.rawValue + " · " + ref.model
          Button {
            model.assignments.select(role,ref)
          } label: {
            if remote == ref { Label(title,systemImage:"checkmark") }
            else { Text(title) }
          }
        }
        Button { model.configureOnline(role) } label: {
          Label("配置在线 API…",systemImage:"slider.horizontal.3")
        }
      }
  }
}

private struct OnlineModelList: View {
  @ObservedObject var model:AssistantModel
  let search:String
  @State private var removing:OnlineReference?

  private var saved:[OnlineReference] {
    let roles = ModelRole.allCases
    return roles.flatMap { model.assignments.options($0) }
  }
  var body:some View {
    let rows = saved.filter { ref in
      search.isEmpty || (ref.provider.rawValue + " " + ref.model + " " + ref.role.rawValue)
        .localizedCaseInsensitiveContains(search)
    }
    VStack(alignment:.leading,spacing:9) {
      HStack {
        Text("在线模型").font(.headline)
        Text("已配置 " + String(saved.count)).font(.callout).foregroundStyle(faded)
        Spacer()
        Button { model.configureOnline(.vision,add:true) } label: {
          Label("添加在线模型",systemImage:"plus")
        }
      }
      if rows.isEmpty {
        Text(saved.isEmpty ? "添加服务商和模型 ID 后，可在这里管理和切换在线模型。" : "没有匹配的在线模型")
          .font(.callout).foregroundStyle(faded)
          .frame(maxWidth:.infinity,alignment:.leading).padding(.horizontal,16).padding(.vertical,12)
          .configurationGroup()
      } else {
        ModelList(items:rows) { ref in row(ref) }
      }
    }
    .alert("删除在线模型配置？",isPresented:Binding(get:{removing != nil},set:{if !$0 { removing=nil }}),
           presenting:removing) { ref in
      Button("取消",role:.cancel) {}
      Button("删除",role:.destructive) {
        do {
          try OnlineProfile.store.remove(ref)
          model.assignments.remove(ref.role,ref)
        } catch {model.notice = error.localizedDescription}
      }
    } message: { ref in
      Text(ref.provider.rawValue + " · " + ref.model + "（" + ref.role.rawValue + "）的本机配置将被移除。其他模型不受影响。")
    }
  }

  private func row(_ ref:OnlineReference) -> some View {
    let active = ref.role == .vision && model.assignments.selected(ref.role) == ref
    let scope = ref.role == .chat ? "对话" : (ref.images ? "桌面视觉 · 含主屏截图" : "桌面视觉 · 仅屏幕文字")
    return HStack(spacing:14) {
      Image(systemName:active ? "checkmark.circle.fill" : "cloud")
        .font(.system(size:20)).foregroundStyle(active ? configurationTint : faded).frame(width:25)
      VStack(alignment:.leading,spacing:4) {
        Text(ref.model).font(.system(size:15,weight:.medium)).lineLimit(1).truncationMode(.middle).help(ref.model)
        Text(ref.provider.rawValue + " · " + scope).font(.callout).foregroundStyle(faded).lineLimit(2)
      }
      Spacer()
      if ref.role == .chat {
        Text("已保存 · 不切换宿主").font(.callout).foregroundStyle(faded)
      } else if active {
        Text("当前视觉").font(.callout.weight(.medium)).foregroundStyle(configurationTint)
      } else {
        Button("用于视觉") { model.assignments.select(.vision,ref) }
      }
      Button("编辑") { model.configureOnline(ref.role,edit:ref) }
      Button { removing=ref } label: { Image(systemName:"trash") }.help("删除此在线模型")
    }
  }
}
