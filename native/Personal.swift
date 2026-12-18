import SwiftUI

struct PersonalState: Decodable {
  struct Message: Decodable, Identifiable {
    let id: Int
    let role, text: String
    let desktop: String?
  }
  struct Memory: Decodable, Identifiable {
    let id: Int
    let text: String
    let kind, source, scope: String
    let cloud, pinned: Int
    let expires: Double
  }
  #if SKY_DESKTOP
  var sessions: DesktopSessions?
  #endif
  var messages: [Message] = []
  var memories: [Memory] = []
  var status = ""
  var warning = ""
}
struct PersonalEvent: Decodable { let personal: PersonalState }

struct PersonalView: View {
  @ObservedObject var model: AssistantModel
  @State private var clearing=false
  @FocusState private var editing:Bool
  private var busy:Bool { !model.personal.status.isEmpty }
  private var calling:Bool { model.listening || model.connecting }
  private var live:Bool { model.running?.duplex == true }
  var body:some View {
    VStack(spacing:0) {
      HStack(spacing:12) {
        #if SKY_DESKTOP
        DesktopHeader(model:model)
        #else
        Text("对话").font(.system(size:20,weight:.semibold))
        #endif
        Spacer()
        #if SKY_DESKTOP
        DesktopModel(model:model)
        #else
        Button(model.online?.model ?? model.data.selected?.name ?? "模型"){model.section="models"}
          .buttonStyle(.plain).foregroundStyle(faded).lineLimit(1)
        #endif
        Button(action:model.hide) {
          Image(systemName:"rectangle.compress.vertical").font(.system(size:17))
        }.buttonStyle(.plain).help("收起到浮窗").accessibilityLabel("收起到浮窗")
        Menu {
          Button(model.miniVisible ? "关闭浮窗":"显示浮窗"){if model.miniVisible {model.dismissMini()} else {model.revealMini()}}
          Button("收起",action:model.hide)
          Button("停止朗读"){model.reader.stop()}
          Divider()
          Button("清空对话",role:.destructive){clearing=true}.disabled(busy || model.personal.messages.isEmpty)
        } label:{Image(systemName:"ellipsis.circle").font(.system(size:18))}
          .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("对话选项")
      }.padding(.horizontal,28).padding(.vertical,20)
      .alert("清空当前对话？",isPresented:$clearing){
        Button("取消",role:.cancel){}
        Button("清空",role:.destructive){model.reader.stop();model.emit("clearChat")}
      }message:{Text("保留单独添加的记忆和桌面任务。")}
      VStack(spacing:14) {
        if model.personal.messages.isEmpty {
          Spacer()
          Logo(size:44)
          Text("今天想做点什么？").font(.system(size:25,weight:.medium))
          Text("直接输入，或点麦克风开始连续对话。").foregroundStyle(faded)
          Spacer()
        } else {
          ScrollViewReader { scroll in
            ScrollView {
              LazyVStack(alignment:.leading,spacing:22) {
                ForEach(model.personal.messages){item in bubble(item)}
                Color.clear.frame(height:1).id("bottom")
              }.padding(.horizontal,6).padding(.top,12)
            }.onChange(of:model.personal.messages.last?.id,initial:true){scroll.scrollTo("bottom",anchor:.bottom)}
          }
        }
        if let job=model.running {
          HStack {
            if model.panelPaused { Image(systemName:"pause.fill") }
            else { ProgressView().controlSize(.small) }
            Text(model.lesson.isEmpty ? job.goal+" · "+(job.trace?.last?.detail ?? job.label) : model.lesson).lineLimit(3)
            Spacer()
            if model.panelJob == job.id {
              Button(model.panelPaused ? "继续" : "暂停") {
                model.panelAction(model.panelPaused ? "resume" : "pause")
              }
            }
            Button(live ? "结束协作":"停止操作"){model.emit("cancel",id:job.id)}
          }.foregroundStyle(lime)
        }
        if busy {
          HStack {
            ProgressView().controlSize(.small)
            Text(model.personal.status).foregroundStyle(faded)
            Spacer()
            Button("停止回答"){model.emit("stopChat")}
          }
        }
        ForEach([model.personal.warning,model.notice,model.data.error].filter{!$0.isEmpty && $0 != "实时协作中"},id:\.self){
          Text($0).foregroundStyle(.orange).lineLimit(3)
        }
        #if SKY_DESKTOP
        DesktopProgress(model:model)
        #else
        if model.online != nil { Text("文字使用在线模型。连续语音和桌面执行使用本机模型。").font(.caption).foregroundStyle(.orange) }
        #endif
        composer
      }.frame(maxWidth:780).padding(.horizontal,32).padding(.bottom,24)
    }.onAppear{editing=true}
  }
  private func annotate(_ prefix:String) {
    let tools=["用文字标注","用指针指向","用箭头指向","圈出"]
    let previous=tools.first(where:model.question.hasPrefix) ?? ""
    model.question=prefix+model.question.dropFirst(previous.count)
    editing=true
  }
  private func submit() { model.ask(); editing=true }
  var composer:some View {
    VStack(alignment:.leading,spacing:12) {
      if calling || model.transcript != nil {
        HStack(spacing:9) {
          Image(systemName:"waveform").symbolEffect(.variableColor.iterative,isActive:model.listening)
          Text(model.transcript ?? (model.connecting ? "正在连接…" : model.caption.isEmpty ? "正在听 · 说“结束通话”可挂断" : model.caption)).lineLimit(3)
          Spacer()
          if model.transcript != nil {Button(model.voice.recordingCloud ? "停止并上传":"取消"){model.voice.toggle()}}
        }.foregroundStyle(lime)
      }
      if model.target != nil || !model.skill.isEmpty {
        Button((model.target?.name ?? model.skill)+"  ×"){model.target=nil;model.skill=""}.buttonStyle(.plain).foregroundStyle(lime)
      }
      HStack(alignment:.bottom,spacing:12) {
        Menu {
          Button("实时协作 · 持续看屏",action:model.startLive).disabled(calling || model.running != nil || busy || model.transcript != nil)
          Button("单次听写"){model.voice.toggle()}.disabled(calling || live || model.transcript != nil)
          Button("语音设置"){model.speechSettings=true}
          Button("权限检查"){model.permissions=true}
          Menu("屏幕标注") {
            Button("文字说明"){annotate("用文字标注")}
            Button("虚拟指针"){annotate("用指针指向")}
            Button("箭头指引"){annotate("用箭头指向")}
            Button("圈选目标"){annotate("圈出")}
          }.disabled(model.target != nil)
          Menu("技能") {
            Button("自动匹配"){model.skill=""}
            ForEach(model.library.skills.filter{$0.enabled == true}){s in Button(s.name){model.skill=s.name}}
            Button("管理技能"){model.section="skills"}
          }
          Menu("环境") {
            Button("对话"){model.target=nil}
            Button("本机 Mac · 只读"){model.target = .local}
            ForEach(model.sites.items.filter{$0.environment}){p in Button(p.name){model.target=p}}
            Button("管理执行位置"){model.section="env"}
          }.disabled(calling)
          if !model.used.isEmpty {Divider();Text("本次引用 "+model.used.joined(separator:"、"))}
        } label:{Image(systemName:"plus.circle").font(.system(size:21)).frame(height:34)}
          .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("对话工具")
        TextField(model.target == nil ? "发消息，或直接说要我做什么…":"输入环境检查项…",text:$model.question,axis:.vertical)
          .textFieldStyle(.plain).font(.system(size:16)).lineLimit(1...6).focused($editing)
          .onKeyPress(.return,phases:.down){key in
            if key.modifiers.contains(.shift) || (NSApp.keyWindow?.firstResponder as? NSTextView)?.hasMarkedText()==true {return .ignored}
            submit()
            return .handled
          }.padding(.vertical,7)
        Mic(model:model).disabled(model.target != nil && !calling)

        Button(action:submit) {
          Image(systemName:"arrow.up").font(.system(size:17,weight:.semibold))
            .frame(width:34,height:34).foregroundStyle(.white).background(model.canAsk ? lime : Color.secondary.opacity(0.28),in:Circle())
        }.buttonStyle(.plain).disabled(!model.canAsk).keyboardShortcut(.return,modifiers:.command)
          .accessibilityLabel(model.target == nil ? "发送":"检查")
      }
    }.padding(15).background(rail,in:RoundedRectangle(cornerRadius:20))
      .overlay(RoundedRectangle(cornerRadius:20).strokeBorder(editing ? lime.opacity(0.32):rule))
  }
  func bubble(_ item:PersonalState.Message)->some View {
    let user=item.role=="user"
    return HStack(alignment:.top,spacing:10) {
      if user {Spacer(minLength:52)}
      else if item.role=="assistant" {Logo(size:23).padding(.top,2)}
      Text(item.text).font(.system(size:16)).lineSpacing(4).textSelection(.enabled)
        .fixedSize(horizontal:false,vertical:true)
        .foregroundStyle(item.role=="notice" ? faded : .primary)
        .padding(.horizontal,user ? 15:0).padding(.vertical,user ? 10:2)
        .background(user ? lime.opacity(0.10):.clear,in:RoundedRectangle(cornerRadius:16))
        .contextMenu {
          Button("复制"){NSPasteboard.general.clearContents(); NSPasteboard.general.setString(item.text,forType:.string)}
          Button("朗读"){model.speak(item.text)}
          Button("放回输入框"){model.question=item.text;editing=true}
          Button("记为经验"){model.note=Note(text:String(item.text.prefix(1000)),scope:model.scope,kind:"经验",source:"对话 "+String(item.id))}
          Button("沉淀技能"){reply(["op":"skillDraft","text":item.text])}
        }
      if !user {Spacer(minLength:30)}
    }.frame(maxWidth:.infinity)
  }
}

struct PermissionSettings: View {
  @Environment(\.dismiss) private var dismiss
  @State private var states: [String: String] = [:]
  private let names = [
    "accessibility": "辅助功能", "screen": "屏幕录制", "microphone": "麦克风", "speech": "语音识别",
  ]
  private func check() {
    states = Dictionary(
      uniqueKeysWithValues: PrivacyAccess.allCases.map { ($0.rawValue, $0.state) })
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack {
        Text("权限检查").font(.title2.bold())
        Spacer()
        Button("刷新", action: check)
        Button("完成") { dismiss() }
      }
      Text("打字聊天不需要授权。听写用麦克风和语音识别，读屏用屏幕录制，控制鼠标键盘还需要辅助功能。")
        .fixedSize(horizontal: false, vertical: true)
      ForEach(PrivacyAccess.allCases, id: \.rawValue) { access in
        HStack {
          Text(names[access.rawValue] ?? access.rawValue)
          Spacer()
          if states[access.rawValue] == "allowed" {
            Label("已允许", systemImage: "checkmark.circle").foregroundStyle(.green)
          } else {
            Button("请求授权") {
              Task {
                await access.prompt()
                check()
              }
            }
          }
          Button("系统设置 ↗") {
            if let url = URL(
              string:
                "x-apple.systempreferences:com.apple.preference.security?Privacy_\(access.pane)")
            {
              NSWorkspace.shared.open(url)
            }
          }
        }
      }
      if states["screen"]=="missing" || states["accessibility"]=="missing" {
        Text("开关已开启？请退出并重新打开应用。若辅助功能仍未生效，移除旧条目后重新添加下方应用。")
          .foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
        Button(Bundle.main.bundlePath){NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])}
          .buttonStyle(.link).lineLimit(2)
      }
    }.padding(26).frame(width: 500).onAppear(perform: check)
      .onReceive(
        NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
      ) { _ in check() }
  }
}
