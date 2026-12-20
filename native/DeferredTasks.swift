import SwiftUI

struct DeferredUpdate: Decodable {
  let deferred: [DeferredTask]
}
struct DeferredTask: Decodable, Identifiable {
  let taskId, state, goal, reason, resumeMode: String
  let generation, probes: Int
  let deadline: Double
  let nextCheckAt: Double?
  let canCheck: Bool
  var id: String { taskId }
  var label: String {
    ["analyzing":"正在分析", "blocked":"等待依赖", "waiting": "等待条件", "checking": "正在核实", "ready": "等待宿主",
     "leased": "正在恢复", "paused": "已暂停", "waiting_human": "待确认",
     "timed_out": "已超时", "succeeded": "已完成", "delivered": "已交回会话",
     "failed": "失败", "cancelled": "已取消"][state] ?? state
  }
}

struct DeferredTasks: View {
  let items: [DeferredTask]
  private func control(_ title: String, _ command: String, _ job: DeferredTask) -> some View {
    Button(title) {
      reply(["op":"background", "command":command, "spec":["taskId":job.taskId, "expectedGeneration":job.generation]])
    }
  }
  var body: some View {
    DisclosureGroup("后台任务 · \(items.count)") {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 10) {
          ForEach(items) { job in
            HStack {
              VStack(alignment: .leading, spacing: 3) {
                Text(job.label + " · " + (job.goal.isEmpty ? job.taskId : job.goal))
                  .lineLimit(1).help(job.goal)
                HStack {
                  Text("已查询 \(job.probes) 次")
                  if let time = job.nextCheckAt, time < job.deadline {
                    Text("下次检查 " + Date(timeIntervalSince1970: time/1000).formatted())
                  }
                  Text("截止 " + Date(timeIntervalSince1970: job.deadline/1000).formatted())
                }.font(.caption).foregroundStyle(.secondary)
              }
              Spacer()
              if job.nextCheckAt != nil {
                if job.canCheck { control("立即检查","check",job) }
                if job.state == "paused" { control("继续","resume",job) }
                if ["waiting","checking","ready"].contains(job.state) { control("暂停","pause",job) }
                control("取消等待","cancel",job)
              }
            }.help(job.reason)
          }
        }
      }.frame(maxHeight:130)
    }
  }
}
