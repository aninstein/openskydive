import SwiftUI

struct PersonalState:Decodable {
    struct Message:Decodable, Identifiable {
        let id:Int
        let role,text:String
        let desktop:String?
    }
    struct Memory:Decodable, Identifiable {
        let id:Int
        let text:String
    }
    var messages:[Message] = []
    var memories:[Memory] = []
    var status = ""
    var warning = ""
}
struct PersonalEvent:Decodable { let personal:PersonalState }

struct PersonalView:View {
    @ObservedObject var model:AssistantModel
    @State private var memory = ""
    @State private var clearing = false
    @FocusState private var editing:Bool
    var busy:Bool { !model.personal.status.isEmpty }
    var body:some View {
        VStack(alignment:.leading,spacing:18) {
            HStack(spacing:12) {
                Text(model.section == "memory" ? "我的记忆" : "个人助理").font(.system(size:25,weight:.semibold))
                Spacer()
                if model.section == "chat" {
                    Button("停止朗读") { model.reader.stop() }
                    Button("清空对话") { clearing = true }.disabled(busy || model.personal.messages.isEmpty)
                        .alert("删除本机的所有对话？",isPresented:$clearing) {
                            Button("取消",role:.cancel) {}
                            Button("清空",role:.destructive) { model.reader.stop(); model.emit("clearChat") }
                        } message: { Text("保留你单独添加的记忆和桌面任务。") }
                }
                Button(model.miniVisible ? "关闭浮窗":"显示浮窗") {
                    if model.miniVisible { model.dismissMini() } else { model.revealMini() }
                }
                Button("收起",action:model.hide)
            }.controlSize(.large)
            if model.section == "memory" { memories }
            else { chat }
            ForEach([model.personal.warning,model.notice,model.data.error].filter { !$0.isEmpty },id:\.self) {
                Text($0).foregroundStyle(.orange)
            }
        }.padding(32).padding(.top,15)
    }

    var memories:some View {
        VStack(alignment:.leading,spacing:18) {
            Text("只记住你主动添加的内容。每次提问都会附上这些偏好，使用在线模型时也会发送。请勿存放密钥。")
                .foregroundStyle(faded).fixedSize(horizontal:false,vertical:true)
            HStack {
                TextField("例如，我偏好中文，先给结论再列步骤",text:$memory).textFieldStyle(.plain)
                    .onSubmit { remember() }
                Button("添加记忆") { remember() }.disabled(busy || memory.isEmpty)
            }.padding(16).background(rail,in:RoundedRectangle(cornerRadius:12))
            Text("已保存 \(model.personal.memories.count) / 20").foregroundStyle(faded)
            ScrollView {
                ForEach(model.personal.memories) { item in
                    HStack {
                        Text(item.text).textSelection(.enabled)
                        Spacer()
                        Button("删除") { reply(["op":"forget","id":item.id]) }.disabled(busy)
                    }.padding(.vertical,9)
                    Divider()
                }
            }
        }.font(.system(size:15))
    }
    func remember() {
        guard !busy, !memory.isEmpty, memory.utf16.count <= 240,model.personal.memories.count<20 else {
            model.notice = "最多 20 条记忆，每条限 240 字符。"; return
        }
        reply(["op":"remember","text":memory])
        memory = ""
        model.notice = ""
    }

    var chat:some View {
        VStack(alignment:.leading,spacing:12) {
            if model.personal.messages.isEmpty {
                Spacer()
                VStack(spacing:16) {
                    Image(systemName:"paperplane.fill").font(.system(size:36)).foregroundStyle(lime)
                    Text("今天想做点什么？").font(.system(size:27,weight:.medium))
                    Text("可以打字，也可以点声波说话。").foregroundStyle(faded).font(.system(size:16))
                    HStack(spacing:10) {
                        ForEach(["整理今天的任务","算一下 128 × 36","帮我打开计算器"],id:\.self) { prompt in
                            Button { model.question = prompt; editing = true } label: {
                                Text(prompt).padding(.horizontal,14).padding(.vertical,10)
                                    .background(rail,in:RoundedRectangle(cornerRadius:9))
                            }.buttonStyle(.plain)
                        }
                    }.padding(.top,10)
                }.frame(maxWidth:.infinity)
                Spacer()
            } else {
                ScrollViewReader { scroll in
                    ScrollView {
                        VStack(alignment:.leading,spacing:20) {
                            ForEach(model.personal.messages) { item in bubble(item) }
                            Color.clear.frame(height:1).id("bottom")
                        }.padding(.trailing,12)
                    }.onChange(of:model.personal.messages.last?.id,initial:true) { scroll.scrollTo("bottom",anchor:.bottom) }
                }
            }
            if busy {
                HStack { ProgressView().controlSize(.small); Text(model.personal.status).foregroundStyle(lime)
                    Spacer(); Button("停止") { model.emit("stopChat") } }
            }
            if model.online != nil {
                Text("在线对话会发送问题、记忆和该配置的近期对话，查询任务时也会发送同配置的任务摘要。")
                    .foregroundStyle(.orange).font(.caption)
            }
            VStack(alignment:.leading,spacing:15) {
                if let transcript = model.transcript {
                    HStack { Text(transcript).foregroundStyle(lime).lineLimit(2); Spacer(); Button("取消"){model.voice.cancel()} }
                } else {
                    TextField("说说你的目标，或输入一个问题…",text:$model.question,axis:.vertical)
                        .font(.system(size:17)).lineLimit(2...3).textFieldStyle(.plain).focused($editing)
                        .onSubmit { model.ask() }
                }
                HStack(spacing:12) {
                    Mic(model:model)
                    Text(model.voiceHint).foregroundStyle(faded)
                    Toggle("本次语音直接执行",isOn:$model.directVoice)
                        .disabled(!model.ready || model.transcript != nil || busy)
                        .help("下一条语音直接进入桌面队列，允许操作键鼠。切换页面或收起后关闭。")
                    Spacer()
                    if model.ready {
                        Button("直接执行桌面任务") { model.dispatchDesktop(model.question) }
                            .disabled(!model.canAsk).help("允许操作键鼠，按长任务执行，可在浮窗停止")
                        Button { model.ask() } label: {
                            Label("发送",systemImage:"arrow.up").fontWeight(.semibold).padding(.horizontal,17).frame(height:34)
                                .foregroundStyle(page).background(lime.opacity(model.canAsk ? 1:0.45),in:RoundedRectangle(cornerRadius:9))
                        }.buttonStyle(.plain).disabled(!model.canAsk).keyboardShortcut(.return,modifiers:.command)
                    } else {
                        Button(model.data.preparing ? "下载中…" : "下载本机模型 · " + (model.data.selected?.size ?? "")) {
                            model.emit("prepare")
                        }.disabled(model.data.preparing)
                    }
                }
            }.padding(18).background(rail,in:RoundedRectangle(cornerRadius:16))
                .overlay(RoundedRectangle(cornerRadius:16).strokeBorder(rule))
            Text(model.directVoice ? "下一条语音会直接操作桌面，双按 Esc 可中止。" : "发送用于对话和工具查询。直接执行允许操作键鼠，双按 Esc 可中止。")
                .font(.system(size:12)).foregroundStyle(faded)
        }
    }
    func bubble(_ item:PersonalState.Message)->some View {
        let user = item.role == "user"
        return VStack(alignment:.leading,spacing:8) {
            HStack {
                Text(user ? "我" : item.role == "notice" ? "提示" : "OpenSkydive").fontWeight(.semibold)
                    .foregroundStyle(user ? faded:lime)
                Spacer()
                if item.role == "assistant" && item.desktop == nil {
                    Button("朗读") { model.speak(item.text) }.disabled(model.transcript != nil)
                }
                Button("复制") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(item.text,forType:.string) }
            }.buttonStyle(.plain).foregroundStyle(faded)
            Text(item.text).font(.system(size:16)).lineSpacing(4).textSelection(.enabled).fixedSize(horizontal:false,vertical:true)
            if let goal = item.desktop {
                Button("允许操作并执行 · " + String(goal.prefix(44))) { model.dispatchDesktop(goal) }
                    .disabled(!model.ready || busy || model.transcript != nil)
            }
        }
    }
}

struct PermissionSettings:View {
    @Environment(\.dismiss) private var dismiss
    @State private var states:[String:String] = [:]
    private let names = ["accessibility":"辅助功能","screen":"屏幕录制","microphone":"麦克风","speech":"语音识别"]
    private func check() {
        states = Dictionary(uniqueKeysWithValues:PrivacyAccess.allCases.map { ($0.rawValue,$0.state) })
    }
    var body:some View {
        VStack(alignment:.leading,spacing:18) {
            HStack {
                Text("权限检查").font(.title2.bold())
                Spacer()
                Button("刷新",action:check)
                Button("完成") { dismiss() }
            }
            Text("打字聊天不需要授权。听写用麦克风和语音识别，读屏用屏幕录制，控制鼠标键盘还需要辅助功能。")
                .fixedSize(horizontal:false,vertical:true)
            ForEach(PrivacyAccess.allCases,id:\.rawValue) { access in
                HStack {
                    Text(names[access.rawValue] ?? access.rawValue)
                    Spacer()
                    if states[access.rawValue] == "allowed" {
                        Label("已允许",systemImage:"checkmark.circle").foregroundStyle(.green)
                    } else {
                        Button("请求授权") { Task { await access.prompt(); check() } }
                    }
                    Button("系统设置 ↗") {
                        if let url = URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_\(access.pane)") {
                            NSWorkspace.shared.open(url)
                        }
                    }
                }
            }
            Text("若没有弹窗，请在系统设置里开启 OpenSkydive，然后退出并重新打开本应用。").foregroundStyle(.secondary)
        }.padding(26).frame(width:500).onAppear(perform:check)
            .onReceive(NotificationCenter.default.publisher(for:NSApplication.didBecomeActiveNotification)) { _ in check() }
    }
}
