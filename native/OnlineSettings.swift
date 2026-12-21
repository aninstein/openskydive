import SwiftUI

struct OnlineSettings: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: AssistantModel
    @State var role: ModelRole
    @State private var draft = OnlineProfile(.deepseek)
    @State private var saved: OnlineProfile?
    @State private var message = ""
    @State private var testing = false
    @State private var deleting = false

    private func load(_ provider: Provider, ref: OnlineReference? = nil, new:Bool = false) {
        draft = OnlineProfile(provider)
        draft.vision = role == .vision ? true : nil
        saved = nil
        message = ""
        do {
            if !new { saved = try OnlineProfile.read(provider,vision:role == .vision,matching:ref) }
            if let saved { draft = saved; draft.key = "" }
        } catch { message = error.localizedDescription }
    }
    private func loadSelection() {
        let ref = model.assignments.selected(role) ?? model.assignments.options(role).last
        load(ref?.provider ?? draft.provider,ref:ref)
    }
    private func resolve() throws -> OnlineProfile {
        var result = draft
        result.base = result.base.trimmingCharacters(in:.whitespacesAndNewlines)
        result.model = result.model.trimmingCharacters(in:.whitespacesAndNewlines)
        result.key = result.key.trimmingCharacters(in:.whitespacesAndNewlines)
        if result.key.isEmpty, let saved {
            guard saved.base == result.base else { throw Failure("接口地址已变化，请重新输入 API Key。") }
            result.key = saved.key
        }
        if result.key != saved?.key { result.revision = UUID() }
        _ = try result.endpoint()
        return result
    }
    var body: some View {
        VStack(alignment:.leading,spacing:17) {
            Text(model.editingProfile != nil ? "编辑在线模型" : model.addingProfile ? "添加在线模型" : "在线模型").font(.title2.bold())
            Text(role == .vision ? "桌面视觉" : "文本配置 · 不切换宿主").font(.headline)
            if model.editingProfile == nil && !model.addingProfile {
              HStack {
                Text("已保存模型")
                Menu {
                    ForEach(model.assignments.options(role),id:\.fingerprint) { ref in
                        Button(ref.provider.rawValue + " · " + ref.model) { load(ref.provider,ref:ref) }
                    }
                    Divider()
                    Button("新增模型…") { load(draft.provider,new:true) }
                } label: {
                    if let saved, saved.vision == draft.vision {
                        Text(saved.provider.rawValue + " · " + saved.model)
                    } else { Text("新增模型") }
                }
            }
            }
            Text("密钥仅保存在本机文件，界面不会显示已保存的密钥。")
                .font(.callout).foregroundStyle(.secondary)
            Grid(alignment:.leading,horizontalSpacing:16,verticalSpacing:14) {
                GridRow {
                    Text("服务商")
                    Picker("服务商",selection:Binding(get:{ draft.provider },set:{load($0,new:model.addingProfile)})) {
                        ForEach(Provider.allCases,id:\.self) { Text($0.rawValue).tag($0) }
                    }.labelsHidden().disabled(model.editingProfile != nil)
                }
                GridRow {
                    Text("Base URL")
                    TextField("https://example.com/v1",text:$draft.base).disabled(draft.provider != .custom)
                }
                GridRow { Text("模型 ID"); TextField("按服务商控制台填写",text:$draft.model) }
                GridRow {
                    Text("API Key")
                    SecureField(saved == nil ? "输入密钥" : "已保存 · 留空继续使用",text:$draft.key)
                }
            }.textFieldStyle(.roundedBorder)
            if role == .vision {
                if saved == nil {
                    Button("复用该服务已保存的 API 配置") {
                        do {
                            guard let existing = try OnlineProfile.read(draft.provider) else {
                                message = "该服务没有已保存的配置。"
                                return
                            }
                            saved = existing
                            draft.base = existing.base
                            draft.model = existing.model
                            draft.key = ""
                            message = "将沿用原密钥，可单独修改视觉模型 ID。"
                        } catch { message = error.localizedDescription }
                    }
                }
                Toggle("发送整个目标屏截图（需支持图片的模型）",isOn:$draft.images)
                Text(draft.images ? "将发送目标屏截图、任务、控件、识别文字与操作记录。" :
                    "仅发送任务、控件、识别文字与操作记录，不发送截图。")
                    .foregroundStyle(draft.images ? Color.orange : Color.secondary)
            } else {
                Text("发送对话及允许在线使用的上下文，不发送屏幕截图。").foregroundStyle(.secondary)
            }
            Text("测试连接仅发送测试文字，可能产生费用。").font(.callout).foregroundStyle(.secondary)
            if !message.isEmpty { Text(message).foregroundStyle(.orange) }
            HStack {
                Button("测试连接") {
                    testing = true
                    message = "正在连接…"
                    Task {
                        defer { testing = false }
                        do {
                            let profile = try resolve()
                            _ = try await profile.complete(system:"Reply only OK.",prompt:"ping")
                            message = "连接成功，已收到模型回复。"
                        } catch let failure as Failure { message = failure.localizedDescription }
                        catch { message = "无法连接，请核对网络和接口。" }
                    }
                }
                if let saved, saved.vision == draft.vision {
                    Button("删除配置",role:.destructive) { deleting = true }
                    .confirmationDialog("删除此模型的配置和密钥？",isPresented:$deleting) {
                        Button("删除",role:.destructive) {
                            do {
                                try OnlineProfile.remove(draft.provider,vision:role == .vision,matching:saved.reference)
                                model.assignments.remove(role,saved.reference)
                                dismiss()
                            } catch { message = error.localizedDescription }
                        }
                    }
                }
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(model.editingProfile == nil ? "保存并使用" : "保存修改") {
                    do {
                        let profile = try resolve()
                        let old = model.editingProfile
                        let selected = model.assignments.selected(role)
                        try OnlineProfile.store.upsert(profile,replacing:old,inserting:model.addingProfile)
                        if let old { model.assignments.remove(role,old) }
                        model.assignments.select(role,profile.reference)
                        if old != nil && selected != old { model.assignments.select(role,selected) }
                        dismiss()
                    } catch { message = error.localizedDescription }
                }.keyboardShortcut(.defaultAction)
            }
        }.padding(28).frame(width:520).disabled(testing).onAppear {
            if let ref = model.editingProfile { load(ref.provider,ref:ref) }
            else if model.addingProfile { load(draft.provider,new:true) }
            else { loadSelection() }
        }
    }
}
