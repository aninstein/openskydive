import SwiftUI

typealias JSON = [String: Any]
struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

let sharedBundle = "io.github.aninstein.openskydive"
let appDisplayName = Bundle.main.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String ?? "OpenSkydive"

let lime = Color(red: 0.19, green: 0.40, blue: 0.92)
let page = Color(nsColor: .textBackgroundColor)
let rail = Color(
  nsColor: NSColor(name: nil) { a in
    a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      ? NSColor(white: 0.15, alpha: 1) : NSColor(srgbRed: 0.965, green: 0.97, blue: 0.98, alpha: 1)
  })
let faded = Color.secondary
let rule = Color.primary.opacity(0.10)

struct Job: Identifiable, Decodable {
  let id, goal, model, kind, mode, until, state, result: String
  let answer, traceId, retryOf: String?
  let duplex: Bool?
  let trace: [TraceEvent]?
  let started, ended: Double?
  let remote: OnlineReference?
  let limit, completed: Int
  let created: Double
  var active: Bool { state == "running" || state == "queued" }
  var label: String {
    if state == "review" {
      if result.hasPrefix("API ") || result.hasPrefix("online-") || ["stopped-or-failed","no-screen","timeout"].contains(result) {
        return "执行失败"
      }
      if ["target-missing","unstable","blocked","need-access","desktop-busy","locked","step-limit","repeat-blocked"].contains(result) {
        return "未完成"
      }
    }
    return [
      "running": "执行中", "queued": "等待中", "done": "已完成", "review": "待核对",
      "cancelled": "已取消", "interrupted": "已中断",
    ][state] ?? state
  }
  var detail: String {
    let failures = [
      "unstable":"目标区域持续变化，请等画面稳定后重试",
      "target-missing":"未能唯一定位目标",
      "locked":"屏幕已锁定",
      "desktop-busy":"有其他任务正在操作桌面",
      "online-config":"在线配置已变化，请重新选择模型",
      "online-timeout":"在线请求超时，请稍后重试",
      "online-network":"无法连接在线服务，请检查网络和接口地址",
      "online-format":"模型未返回有效动作，请检查模型的指令格式",
      "online-action":"模型动作超出当前模式允许的范围",
      "online-response":"接口返回格式不兼容，请检查模型和接口",
      "online-failed":"在线任务出错，未获得具体原因",
      "API 400":"请求被拒，请检查模型 ID 和图片支持",
      "API 401":"密钥验证失败，请检查 API Key",
      "API 403":"当前账号无权调用该模型",
      "API 404":"未找到接口或模型，请检查地址和模型 ID",
      "API 429":"请求受限，请检查额度或稍后重试"
    ]
    if let detail = failures[result] { return result.hasPrefix("API ") ? result + " · " + detail : detail }
    if result.hasPrefix("API ") { return result }
    return [
      "marked": "已标注", "matched": "已匹配回执", "model-reports-done": "模型报告完成",
      "need-access": "请检查辅助功能和屏幕录制",
      "repeat-blocked": "拦截重复操作",
      "timeout": "已超时", "step-limit": "达到步数上限", "blocked": "模型停止", "no-screen": "无法读取屏幕",
      "restarted": "上次会话未完成", "unverified": "未找到回执", "interrupted": "请核对现场",
      "stopped-or-failed": "执行中止",
    ][result] ?? ""
  }
}
struct ModelChoice: Identifiable, Decodable {
  let id, name, size: String
  let vision: Bool?
  let recommended: Bool?
  let bench, repo, path, backend: String?
  let weightsOnly, visionOnly: Bool?
  let engine, engineVersion: String?
  let ready: Bool
}
struct Snapshot: Decodable {
  var models: [ModelChoice] = []
  var model = ""
  var selected: ModelChoice? { models.first { $0.id == model } }
  var jobs: [Job] = []
  var held = false
  var ready = false
  var preparing = false
  var blocked = false
  var error = ""
}

struct TraceEvent: Decodable, Identifiable {
  let seq, step: Int
  let title, phase, detail: String
  let at: Double
  let end: Double?
  var id: Int { seq }
  var tint: Color {
    switch phase {
    case "act", "start": return .cyan
    case "plan": return Color(red: 0.74, green: 0.65, blue: 1)
    case "verify", "done": return lime
    case "repair", "interrupted", "review": return .orange
    default: return faded
    }
  }
}
