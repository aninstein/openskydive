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
  let answer, traceId, retryOf, composer, recovering: String?
  let effects:[TaskEffect]?
  let sourceAgent,continuationOf:String?
  let duplex: Bool?
  let trace: [TraceEvent]?
  let started, ended: Double?
  let remote: OnlineReference?
  let limit, completed: Int
  let created: Double
  var active: Bool { state == "running" || state == "queued" }
  var label: String {
    if state == "running", recovering != nil {return "重新分析中"}
    if state == "review" {
      if result.hasPrefix("text-") || result.hasPrefix("local-model-") || result.hasPrefix("API ") || result.hasPrefix("online-") || ["stopped-or-failed","no-screen","timeout"].contains(result) {
        return "执行失败"
      }
      if ["needs-control","handoff-ready","needs-clarification"].contains(result) {return "需要确认"}
      return "需核对"
    }
    return [
      "running": "执行中", "queued": "等待中", "done": "已完成", "review": "需核对",
      "cancelled": "已取消", "interrupted": "已中断",
    ][state] ?? state
  }
  var detail: String {
    if state == "running", let recovering {return recovering}
    let failures = [
      "send-unknown":"无法确认是否已发，未重发",
      "draft-verified":"已核对草稿，未发送",
      "draft-mismatch":"草稿内容或焦点不符",
      "recipient-unverified":"未能核对当前会话身份",
      "ambiguous-recipient":"同名联系人，请先选择目标",
      "handoff-pending":"等待宿主返回分析",
      "handoff-restricted":"有外发限制，未交给宿主",
      "changed-plan":"已跳过取消项，其余步骤已核验",
      "handoff-unbound":"宿主尚未连接，未发送",
      "handoff-ready":"宿主已返回建议，等待核对",
      "local-model-format":"模型未返回可用的操作，请补充目标或切换模型",
      "local-model-error":"推理失败，请检查模型是否可用",
      "text-unavailable":"请选择支持问答的在线 Live 模型",
      "text-failed":"模型未返回完整回答，请缩短问题或切换模型",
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
      "marked": "已标注", "matched": "已匹配回执", "model-reports-done": "只有模型判断，未取得完成回执",
      "need-access": "请检查辅助功能和屏幕录制",
      "repeat-blocked": "拦截重复操作",
      "timeout": "已超时", "step-limit": "达到步数上限", "blocked": "未获得可执行动作", "no-screen": "无法读取屏幕",
      "restarted": "上次会话已退出", "unverified": "未找到回执", "interrupted": "执行已中断",
      "stopped-or-failed": "桌面任务停止或规划失败，请检查任务记录和模型",
    ][result] ?? (state == "review" ? trace?.last?.detail ?? "未获得完成回执" : "")
  }
}
struct ModelChoice: Identifiable, Decodable {
  let id, name, size: String
  let vision: Bool?
  let bench, repo, path, backend: String?
  let weightsOnly, visionOnly, recommended: Bool?
  let engine, engineVersion: String?
  let ready: Bool
}
struct Snapshot: Decodable {
  var models: [ModelChoice] = []
  var model = ""
  var selected: ModelChoice? { models.first { $0.id == model } }
  var jobs: [Job] = []
  var taskPlan: TaskPlan?
  var held = false
  var ready = false
  var preparing = false
  var blocked = false
  var error = ""
}

struct TraceEvent: Decodable, Identifiable {
  struct Timing: Decodable {
    let firstPostMs, lastUpMs, observeStartMs, nativeMs: Int?
  }
  let actor, decision, commandID, dispatch, release, outcome: String?
  let timing: Timing?
  let receipt: TaskEffect?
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
