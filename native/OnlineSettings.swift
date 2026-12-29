import SwiftUI

struct RealtimeSettings: View {
    @ObservedObject var model: AssistantModel
    @State private var transport = RealtimeConfig.load().kind
    @State private var address = (try? RealtimeConfig.load().address()) ?? LiveTransport.realtime.example
    @State private var modelID = RealtimeConfig.load().model?.id ?? ""
    @State private var draft = ""
    @State private var status = ""
    @State private var testing = false
    @State private var removing = false
    @State private var failed = false

    private var key:String { draft.trimmingCharacters(in:.whitespacesAndNewlines) }
    private var env:Bool {
        transport != .sash && (try? transport.normalize(address)) == transport.example && RealtimeKey.environment != nil
    }
    private func config() throws -> RealtimeConfig {
        try RealtimeConfig(model:RealtimeModel(validating:modelID),endpoint:transport.normalize(address),transport:transport)
    }
    private func resolve(_ config:RealtimeConfig) throws -> String {
        if key.isEmpty || env { return try RealtimeKey.read(config.account) }
        return try RealtimeKey.validate(key)
    }
    private func apply(_ next:RealtimeConfig,message:String) throws {
        try next.save()
        model.live = next
        model.emit("liveChanged")
        model.data.error = ""
        draft = ""
        failed = false
        status = message
    }
    private func save() {
        do {
            let next = try config()
            let value = try resolve(next)
            if !key.isEmpty && !env { try RealtimeKey.store(value,account:next.account) }
            try apply(next,message:"已保存，新任务将使用 "+(next.model?.id ?? "")+"。")
        } catch { failed=true; status=error.localizedDescription }
    }
    private func disable(remove:Bool = false) {
        do {
            if remove { try RealtimeKey.remove(model.live.account) }
            try apply(RealtimeConfig(),message:remove ? "已移除密钥并关闭 Live。" : "已关闭 Live。")
        } catch { failed=true; status=error.localizedDescription }
    }
    private func test() {
        testing=true
        status="正在连接…"
        failed=false
        Task {
            defer { testing=false }
            do {
                let input=RealtimeInput(instructions:"Reply only OK.",prompt:"ping",images:[],tokens:1024)
                let selected = try config()
                _ = try await RealtimeConnection().generate(input,config:selected,testKey:resolve(selected))
                status=transport == .sash ? "网关健康检查通过，尚未测试推理。" : "已收到文字回复，尚未测试图片输入。"
            } catch { failed=true; status=error.localizedDescription }
        }
    }
    private func changeTransport(_ next:LiveTransport) {
        if address==transport.example || address.isEmpty {
            address=next == .sash ? "" : next.example
        }
        transport=next
        draft=""
        status=""
    }
    private func fill(_ item:RealtimeModel) {
        let next:LiveTransport=item == .motor ? .sash : .realtime
        let service=next == .sash ? (model.live.kind == .sash ? model.live.endpoint ?? "" : "") : next.example
        if transport != next || address != service { draft="" }
        transport=next
        address=service
        modelID=item.id
        status=""
    }

    private var form: some View {
        VStack(alignment:.leading,spacing:14) {
            HStack {
                Label("接入在线模型 · 可选",systemImage:"waveform").font(.headline)
                Spacer()
                Text(model.live.model.map { "当前使用 · "+$0.id } ?? "宿主模式")
                    .lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary)
            }
            if model.live.model == nil {
                Text("在 Codex 或 Claude Code 使用 OpenSkydive 插件，由宿主规划和判断，本机执行并核对结果。无需单独的 API Key。启用 Live 后，浮窗也能独立规划。")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
            }
            Grid(alignment:.leading,horizontalSpacing:18,verticalSpacing:12) {
                GridRow {
                    Text("接口协议")
                    Picker("接口协议",selection:Binding(get:{transport},set:changeTransport)) {
                        ForEach(LiveTransport.allCases) { item in Text(item.title).tag(item) }
                    }.labelsHidden()
                }
                GridRow {
                    Text("服务地址")
                    TextField(transport.example,text:Binding(get:{address},set:{ address=$0;draft="";status="" }))
                        .accessibilityLabel("服务地址")
                }
                GridRow {
                    Text("模型 ID")
                    TextField("输入服务商提供的模型名称或部署 ID",text:$modelID)
                        .accessibilityLabel("模型 ID").onChange(of:modelID) { _,_ in status="" }
                }
                GridRow {
                    Text("API Key")
                    if env {
                        Text("使用 OPENSKYDIVE_OPENAI_API_KEY 环境变量").foregroundStyle(.secondary)
                    } else {
                        SecureField("留空沿用此服务的钥匙串密钥",text:Binding(get:{draft},set:{draft=$0;status=""}))
                            .accessibilityLabel("API Key")
                    }
                }
            }.textFieldStyle(.roundedBorder)
            Text(transport == .sash ? "填写独享或按密钥隔离的 SASH 网关根地址。测试仅检查 /health。" :
                "填写完整接口地址或以 /v1 结尾的基础地址。测试会发一条文字，可能计费。桌面视觉需要模型支持图片输入。")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
            Divider()
            Label("密钥保存在本机钥匙串。切换服务地址后需使用对应密钥。",systemImage:"lock")
                .font(.callout).foregroundStyle(.secondary)
            Text(transport == .sash ? "任务和带指针的屏幕截图会发送给上方服务。" :
                "已提交的文字和语音转写、相关记忆、操作记录、选中的讲解代码、控件及跨屏截图可能发送给上方服务，请先隐藏敏感信息。")
                .foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
            HStack {
                Button("测试连接",action:test)
                if testing { ProgressView().controlSize(.small) }
                Spacer()
                if model.live.model != nil {
                    Button("关闭 Live") { disable() }
                    Button("移除密钥",role:.destructive) { removing=true }
                        .confirmationDialog("移除当前已启用服务的钥匙串密钥并关闭 Live？",isPresented:$removing) {
                            Button("移除密钥",role:.destructive) { disable(remove:true) }
                        }
                }
                Button("保存并应用",action:save).buttonStyle(.borderedProminent)
            }
            if !status.isEmpty { Text(status).foregroundStyle(failed ? Color.orange : Color.secondary) }
        }.padding(20).configurationGroup()
    }

    var body:some View {
        VStack(alignment:.leading,spacing:16) {
            form
            if model.running != nil { Text("当前任务结束后可切换模型。").foregroundStyle(.secondary) }
            HStack {
                Text("推荐模型").font(.headline)
                Text("填入后可继续编辑，保存后才生效。").foregroundStyle(.secondary).font(.callout)
            }
            ForEach(RealtimeModel.recommendations) { item in
                HStack(spacing:16) {
                    VStack(alignment:.leading,spacing:6) {
                        HStack {
                            Text(item.title).font(.headline)
                            if item == .motor {
                                Link("项目 ↗",destination:URL(string:"https://openskydive.ai/")!)
                                Link("模型卡 ↗",destination:URL(string:"https://huggingface.co/approximatelabs/OpenSkydive-9B-preview")!)
                            } else {
                                Link("官方文档 ↗",destination:URL(string:"https://developers.openai.com/api/docs/models/"+item.id)!)
                            }
                        }
                        Text(item.detail).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                    }
                    Spacer()
                    Button("填入配置") { fill(item) }.accessibilityLabel("填入 "+item.title)
                }.padding(16).configurationGroup()
            }
        }.disabled(testing || model.running != nil)
    }
}
