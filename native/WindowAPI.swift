import SwiftUI

typealias JSON = [String: Any]
struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

let sharedBundle = "io.github.aninstein.openskydive"
let desktopBundle = sharedBundle + ".desktop"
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
  #if DESKTOP_UI
  struct Execution: Decodable {
    let name, account, action, profile: String
    let engine, skill: String?
  }
  let execution: Execution?
  let instance: String?
  let failedHosts: [String]?
  let released: Bool?
  #endif
  let trace: [TraceEvent]?
  let started, ended: Double?
  let remote: OnlineReference?
  let limit, completed: Int
  let created: Double
  var active: Bool { state == "running" || state == "queued" }
  var label: String {
    [
      "running": "执行中", "queued": "等待中", "done": "已完成", "review": "待核对",
      "cancelled": "已取消", "interrupted": "已中断",
    ][state] ?? state
  }
  var detail: String {
    #if DESKTOP_UI
    if result == "live-ended" { return "实时协作已结束" }
    if result == "voice-unavailable" { return "请检查本机普通话听写和语音权限" }
    #endif
    if result.hasPrefix("API ") { return result }
    if result == "online-failed" { return "检查在线配置或模型回复" }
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
  let bench, repo, path, backend: String?
  let weightsOnly: Bool?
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


// Both targets compile this small contract. Only Foundation and system SwiftUI
// values cross the boundary. No app-local Swift class is cast across modules.
@MainActor @objc(OpenSkydiveWindowExtensionV2)
protocol WindowExtension: AnyObject {
  init(host: @escaping (String, JSON) -> Any?)
  func view(_ slot: String, _ arguments: JSON) -> Any?
  func perform(_ action: String, _ arguments: JSON) -> Any?
  var pages: [[String]] { get }
  var group: String { get }
  var activity: JSON { get }
  func menu(_ menu: NSMenu, _ primary: Bool)
  func receive(_ line: Data)
  func detach()
}
