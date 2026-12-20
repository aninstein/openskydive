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
      if let first = model.extra?.pages.first { nav(first[0],first[1],first[2]) }
      nav("tasks", "任务看板", "rectangle.split.3x1")
      nav("models", "本机模型", "cube")
      nav("board","屏幕画板","pencil.and.scribble")
      if let extra = model.extra {
        if !model.compact {
          Text(extra.group).font(.system(size: 12, weight: .medium)).foregroundStyle(faded).padding(
            .leading, 12
          ).padding(.top, 19).padding(.bottom, 4)
        } else {
          Divider().padding(.vertical, 9)
        }
        ForEach(Array(extra.pages.dropFirst()), id: \.first) { page in
          nav(page[0], page[1], page[2])
        }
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
      if model.extra != nil { nav("settings", "设置", "gearshape") }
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
  @State private var remove: ModelChoice?
  private var state: LibraryState { model.library }
  private var heading: String {
    [
      "board":"屏幕画板", "models":"本机模型", "settings":"设置"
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
          Button("配置在线 API") { model.voice.cancel(); model.settings = true }
            .controlSize(.large)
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
      .alert(
        "删除本机模型文件？", isPresented: Binding(get: { remove != nil }, set: { if !$0 { remove = nil } }),
        presenting: remove
      ) { item in
        Button("取消", role: .cancel) {}
        Button("删除", role: .destructive) { _ = model.extra?.perform("removeModel",["id":item.id]) }
      } message: { item in
        Text(item.name + " 可在模型市场重新安装。")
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
        model.widget("settings")
        Divider().padding(.leading, 66)
        setting("folder", "本机数据", "查看本机模型偏好和任务看板记录。") {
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
            model.widget("folders")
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
          model.widget("model",["id":item.id])
          if item.vision == true {
            Button(state.vision == item.id && (model.extra != nil || model.online == nil) ? "当前视觉" : "用于视觉") {
              model.emit("select",id:item.id)
              model.online=nil
            }
          }
        }
        Button("校验") { model.emit("modelVerify",id:item.id) }
        if model.extra != nil {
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
      if model.extra != nil {
        model.widget("modelSummary",["vision":state.vision])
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
