import SwiftUI

struct OnlineSettings: View {
    @Environment(\.dismiss) private var dismiss
    let current: Provider
    let select: (OnlineReference?) -> Void
    @State private var draft = OnlineProfile(.deepseek)
    @State private var saved: OnlineProfile?
    @State private var message = ""
    @State private var testing = false
    @State private var deleting = false

    private func load(_ provider: Provider) {
        draft = OnlineProfile(provider)
        saved = nil
        message = ""
        do {
            saved = try OnlineProfile.read(provider)
            if let saved { draft = saved; draft.key = "" }
        } catch { message = error.localizedDescription }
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
            Text("在线模型").font(.title2.bold())
            Text("每个服务单独保存在本机钥匙串。重启后默认使用本机模型。").foregroundStyle(.secondary)
            Grid(alignment:.leading,horizontalSpacing:16,verticalSpacing:14) {
                GridRow {
                    Text("服务商")
                    Picker("服务商",selection:Binding(get:{ draft.provider },set:load)) {
                        ForEach(Provider.allCases,id:\.self) { Text($0.rawValue).tag($0) }
                    }.labelsHidden()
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
            Toggle("发送整个主屏截图（需视觉模型）",isOn:$draft.images)
            Text("在线任务会发送任务文字、控件、OCR 和操作记录。测试连接仅发送一条测试消息，可能产生费用。").foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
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
                if saved != nil {
                    Button("删除配置",role:.destructive) { deleting = true }
                    .confirmationDialog("删除这个服务的配置和密钥？",isPresented:$deleting) {
                        Button("删除",role:.destructive) {
                            do {
                                try OnlineProfile.remove(draft.provider)
                                select(nil)
                                dismiss()
                            } catch { message = error.localizedDescription }
                        }
                    }
                }
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("保存并使用") {
                    do {
                        let profile = try resolve()
                        try profile.save()
                        select(profile.reference)
                        dismiss()
                    } catch { message = error.localizedDescription }
                }.keyboardShortcut(.defaultAction)
            }
        }.padding(28).frame(width:520).disabled(testing).onAppear { load(current) }
    }
}
