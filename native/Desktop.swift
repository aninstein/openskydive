import SwiftUI
import AppKit

struct DesktopSessions: Decodable {
    struct Thread: Decodable, Identifiable {
        let id, title, engine, workspace: String
    }
    let current: String
    let list: [Thread]
    let steps: [String]
    let connected: Bool
    var active: Thread? { list.first { $0.id == current } }
    var hosted: Bool { active?.engine == "dsh" }
}

struct DesktopHeader: View {
    @ObservedObject var model: AssistantModel
    @State private var renaming = false
    @State private var removing = false
    @State private var title = ""
    var body: some View {
        let sessions = model.personal.sessions
        HStack(spacing: 10) {
            Menu {
                Button("新建普通对话") { create(false) }
                Button("新建 DSH 对话…") { create(true) }
                Divider()
                ForEach(sessions?.list ?? []) { item in
                    Button { change(["op":"sessionSelect", "id":item.id]) } label: {
                        Label(item.title, systemImage:item.id == sessions?.current ? "checkmark" :
                            item.engine == "dsh" ? "cloud" : "bubble.left")
                    }
                }
                Divider()
                Button("在悬浮窗展示最新回复") {
                    if let result = model.personal.messages.last(where:{$0.role=="assistant"}) {
                        model.revealCard(FloatingCard(title:"最新回复",summary:result.text))
                    }
                }.disabled(!model.personal.messages.contains(where:{$0.role=="assistant"}))
                Button("重命名…") { title = sessions?.active?.title ?? ""; renaming = true }
                Button("删除当前对话…",role:.destructive) { removing = true }
            } label: {
                Text(sessions?.active?.title ?? "对话").font(.system(size:18,weight:.semibold))
                    .lineLimit(1).truncationMode(.tail)
            }.menuStyle(.borderlessButton).frame(maxWidth:260, alignment:.leading)
            Button {model.showInk(InkPlan(model.boardActive ? "close" : "open"))} label:{
                Image(systemName:"pencil.and.scribble").font(.system(size:16))
                    .foregroundStyle(model.boardActive ? Color.indigo : Color.primary)
            }.buttonStyle(.plain).help(model.boardActive ? "关闭画板" : "打开屏幕画板")
                .accessibilityLabel(model.boardActive ? "关闭画板" : "打开屏幕画板")
            Button { create(false) } label: {Image(systemName:"square.and.pencil").font(.system(size:16))}
                .buttonStyle(.plain).help("新建对话").keyboardShortcut("n", modifiers:.command)
        }
        .disabled(!model.personal.status.isEmpty || model.running != nil || model.connecting || model.listening || sessions == nil)
        .alert("重命名对话",isPresented:$renaming) {
            TextField("对话标题",text:$title)
            Button("保存") { reply(["op":"sessionRename","title":title]) }
            Button("取消",role:.cancel) {}
        }
        .alert("删除当前对话和本机 SDK 记录？",isPresented:$removing) {
            Button("取消",role:.cancel) {}
            Button("删除",role:.destructive) { change(["op":"sessionDelete"]) }
        } message: { Text("单独保存的记忆和任务看板记录会保留。") }
    }
    private func change(_ command: JSON) {
        model.reader.stop()
        model.skill=""
        model.target=nil
        model.used=[]
        model.question=""
        model.notice=""
        reply(command)
    }
    private func create(_ hosted: Bool) {
        var request: JSON = ["op":"sessionNew","engine":hosted ? "dsh" : "local"]
        if hosted {
            let panel = NSOpenPanel()
            panel.canChooseDirectories=true
            panel.canChooseFiles=false
            panel.message="请选择可信工作区。DSH 将向 DeepSeek 发送对话、项目指令、相关技能和已授权的工具结果。连续语音在本机转写后发送文字。"
            panel.prompt="创建 DSH 对话"
            guard panel.runModal() == .OK, let url=panel.url else { return }
            request["workspace"]=url.path
        }
        change(request)
    }
}

struct DesktopModel: View {
    @ObservedObject var model: AssistantModel
    var body: some View {
        if let sessions=model.personal.sessions, sessions.hosted {
            Button(sessions.connected ? "DSH · 断开":"连接 DSH · DeepSeek") {
                if sessions.connected { reply(["op":"sessionDisconnect"]); return }
                do {
                    guard let profile = try OnlineProfile.read(.deepseek) else {
                        model.section="models"
                        model.notice="请在在线模型中保存 DeepSeek API Key，再连接 DSH"
                        return
                    }
                    _ = try profile.endpoint()
                    reply(["op":"sessionConnect","key":profile.key,"fingerprint":profile.reference.fingerprint])
                } catch { model.notice="请在模型页检查 DeepSeek 配置和钥匙串访问权限" }
            }.disabled(!model.personal.status.isEmpty).help("使用钥匙串中的 DeepSeek 密钥和 deepseek-flash")
        } else {
            Button(model.online?.model ?? model.chatModel ?? "模型"){model.section="models"}
                .buttonStyle(.plain).foregroundStyle(faded).lineLimit(1)
        }
    }
}

struct DesktopProgress: View {
    @ObservedObject var model: AssistantModel
    @State private var expanded=false
    var body: some View {
        if let sessions = model.personal.sessions {
            VStack(alignment:.leading,spacing:6) {
                if !sessions.steps.isEmpty {
                    DisclosureGroup(isExpanded:$expanded) {
                        ScrollView {
                            VStack(alignment:.leading,spacing:5) {
                                ForEach(sessions.steps.indices,id:\.self) { i in
                                    Text(sessions.steps[i]).frame(maxWidth:.infinity, alignment:.leading)
                                }
                            }
                        }.frame(maxHeight:108)
                    } label: {
                        Text(sessions.steps.last ?? "").lineLimit(1)
                    }
                }
                if sessions.hosted {
                    Text("DSH · " + ((sessions.active?.workspace ?? "") as NSString).lastPathComponent +
                         " · 对话、语音转写和授权的屏幕文字将发送至 DeepSeek").foregroundStyle(.orange)
                } else if model.online != nil {
                    Text("文字使用在线模型。连续语音和桌面执行使用本机模型。").foregroundStyle(.orange)
                }
            }.font(.caption).foregroundStyle(faded).frame(maxWidth:.infinity,alignment:.leading)
        }
    }
}

// The shared panel uses the selected thread, including the same DSH connection and scope.
extension AssistantModel {
    var floatingContext: String { personal.sessions?.active?.title ?? "当前对话" }

    func sendFloatingMessage(_ text: String) -> String? {
        guard let sessions = personal.sessions, sessions.active != nil else { return "正在载入对话，请稍后重试" }
        guard !sessions.hosted || sessions.connected else { return "请先在当前对话连接 DSH" }
        guard target == nil else { return "请在主窗口确认当前环境和操作" }
        sendChat(text, spoken:false)
        return nil
    }
}
