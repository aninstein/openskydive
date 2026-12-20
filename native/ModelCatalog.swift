import SwiftUI

struct VisionStore: Decodable {
  struct Variant: Decodable, Identifiable {
    let tag, size: String
    var id: String { tag }
  }
  struct Family: Decodable, Identifiable {
    let name: String
    let variants: [Variant]
    var id: String { name }
  }
  let updatedAt: String
  let families: [Family]
}
struct VisionStoreEvent: Decodable { let store: VisionStore }

private func catalogTime(_ value: String?) -> String {
  guard let value else { return "—" }
  let iso = ISO8601DateFormatter()
  iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  guard let date = iso.date(from:value) ?? ISO8601DateFormatter().date(from:value) else { return "—" }
  let display = DateFormatter()
  display.dateFormat = "yyyy-MM-dd HH:mm"
  return display.string(from:date)
}

struct CatalogTools: View {
  @ObservedObject var model: AssistantModel
  var body: some View {
    VStack(alignment:.leading,spacing:10) {
      HStack(spacing:12) {
        Label("配置文件 · " + catalogTime(model.library.catalogUpdatedAt),systemImage:"doc.text")
          .font(.callout).foregroundStyle(faded).monospacedDigit()
        Menu {
          Button("复制配置文件路径") { model.emit("catalogPath",id:"copy") }
          Button("在 Finder 中显示") { model.emit("catalogPath",id:"reveal") }
          Link("查看 GitHub 源文件",destination:URL(string:"https://github.com/aninstein/openskydive/blob/main/src/model-catalog.json")!)
        } label: { Text("model-catalog.json").lineLimit(1) }
          .menuStyle(.borderlessButton).fixedSize().foregroundStyle(isPersonalApp ? lime : configurationTint)
          .help("~/Library/Application Support/OpenSkydive/model-catalog.json")
        Spacer()
        Button { model.emit("catalogRefresh") } label: {
          Label("刷新推荐列表",systemImage:"arrow.clockwise")
        }.disabled(model.catalogBusy).help("从 GitHub 更新本地配置，旧文件备份到同目录的 .bak 文件")
      }
      if !model.catalogProgress.isEmpty {
        HStack { ProgressView().controlSize(.small); Text(model.catalogProgress).font(.callout) }
      } else if !model.catalogMessage.isEmpty {
        HStack {
          Text(model.catalogMessage).font(.callout).foregroundStyle(faded)
          Spacer()
          Button { model.catalogMessage = "" } label: { Image(systemName:"xmark") }.buttonStyle(.plain).help("关闭")
        }
      }
    }
  }
}

struct ShopModels: View {
  @ObservedObject var model: AssistantModel
  let search: String
  private var available: [VisionStore.Family] {
    let installed = Set(model.library.models.filter(\.ready).map(\.id))
    return (model.visionStore?.families ?? []).compactMap { family in
      let variants = family.variants.filter { v in
        let key = family.name + ":" + v.tag
        return !installed.contains(key) && (search.isEmpty || key.localizedCaseInsensitiveContains(search))
      }
      return variants.isEmpty ? nil : VisionStore.Family(name:family.name,variants:variants)
    }
  }
  var body: some View {
    let families = available
    VStack(alignment:.leading,spacing:14) {
      HStack {
        Link("本地 · Vision ↗",destination:URL(string:"https://ollama.com/search?c=local&c=vision")!)
        Text("\(families.count) 个系列 · " + catalogTime(model.visionStore?.updatedAt)).foregroundStyle(faded)
        Spacer()
        Button("刷新商店") { model.emit("storeRefresh") }.disabled(model.catalogBusy)
      }.font(.callout)
      Text("仅列出支持图片输入的本地版本。安装前请核对大小，实际运行取决于内存和 Ollama 版本。")
        .font(.callout).foregroundStyle(faded)
      if model.visionStore == nil { ProgressView().controlSize(.small) }
      else if families.isEmpty { Text("没有匹配的视觉模型").foregroundStyle(faded) }
      ModelList(items: families) { family in
        ShopRow(family:family, model:model)
      }
    }.onAppear { model.emit("storeList") }
  }
}

private struct ShopRow: View {
  let family: VisionStore.Family
  @ObservedObject var model: AssistantModel
  @State private var selection = ""
  var body: some View {
    if let tag = family.variants.first(where:{$0.tag == selection}) ?? family.variants.first {
      let id = family.name + ":" + tag.tag
      HStack(spacing:14) {
        Image(systemName:"arrow.down.circle").font(.system(size:20)).foregroundStyle(faded).frame(width:25)
        VStack(alignment:.leading,spacing:5) {
          Text(family.name).font(.system(size:15,weight:.medium)).lineLimit(1)
          Text(tag.size + " · 视觉").font(.callout).foregroundStyle(faded)
        }
        Spacer()
        Picker("版本",selection:Binding(get:{tag.tag},set:{selection=$0})) {
          ForEach(family.variants) { v in Text(v.tag).tag(v.tag) }
        }.labelsHidden().frame(width:170).help(id)
        Button("安装") { model.emit("modelInstall",id:id) }.disabled(model.catalogBusy)
        Link(destination:URL(string:"https://ollama.com/library/"+id)!) {
          Image(systemName:"arrow.up.right")
        }.help("查看版本与许可")
      }
    }
  }
}
