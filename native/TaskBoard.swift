import SwiftUI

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

private enum Lane: Int, CaseIterable {
  case queued, running, review, done
  var name: String { ["待执行", "执行中", "待处理", "已完成"][rawValue] }
  var color: Color { [faded, Color.cyan, Color.orange, lime][rawValue] }
}

extension Job {
  fileprivate var lane: Lane {
    switch state {
    case "queued": return .queued
    case "running": return .running
    case "done": return .done
    default: return .review
    }
  }
  fileprivate var modeName: String { mode == "read" ? "只读" : mode == "control" ? "操作" : "指引" }
  fileprivate var root: String { traceId ?? id }
}

private func duration(_ ms: Double) -> String {
  let time = max(0, ms)
  if time < 1000 { return "\(Int(time)) ms" }
  if time < 60000 { return String(format: "%.1f 秒", time / 1000) }
  return "\(Int(time)/60000) 分 \(Int(time)/1000%60) 秒"
}
private func clockTime(_ at: Double) -> String {
  Date(timeIntervalSince1970: at / 1000).formatted(
    .dateTime.hour(.twoDigits(amPM: .omitted)).minute().second())
}

struct TaskBoard: View {
  @ObservedObject var model: AssistantModel
  @State private var selected: String?
  private var jobs: [Job] {
    model.data.jobs.filter { job in
      model.query.isEmpty
        || [
          job.goal, job.id, job.root, job.remote?.model ?? job.model, job.trace?.last?.detail ?? "",
        ]
        .contains { $0.localizedCaseInsensitiveContains(model.query) }
    }
  }
  var body: some View {
    VStack(spacing: 14) {
      HStack {
        Text(model.data.held ? "队列已暂停" : "任务看板").font(.system(size: 16, weight: .medium))
        Text("\(jobs.count)").foregroundStyle(faded)
        Spacer()
        Image(systemName: "magnifyingglass").foregroundStyle(faded)
        TextField("搜索任务或链路 ID", text: $model.query).textFieldStyle(.plain).frame(width: 140)
      }
      if !model.deferred.isEmpty { DeferredTasks(items: model.deferred) }
      HStack(alignment: .top, spacing: 10) {
        ForEach(Lane.allCases, id: \.rawValue) { lane in
          let column = jobs.filter { $0.lane == lane }.sorted {
            lane == .queued ? $0.created < $1.created : $0.created > $1.created
          }
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 7) {
              Circle().fill(lane.color).frame(width: 8, height: 8)
              Text(lane.name).fontWeight(.medium)
              Text("\(column.count)").foregroundStyle(faded).monospacedDigit()
            }.padding(.horizontal, 5)
            ScrollView {
              if column.isEmpty {
                Text("暂无任务").font(.caption).foregroundStyle(faded)
                  .frame(maxWidth: .infinity).padding(.vertical, 20)
                  .overlay(
                    RoundedRectangle(cornerRadius: 10).strokeBorder(
                      rule, style: StrokeStyle(lineWidth: 1, dash: [4])))
              }
              LazyVStack(spacing: 8) { ForEach(column) { job in card(job) } }
            }
          }.padding(.vertical, 13).padding(.horizontal, 8).frame(maxWidth: .infinity)
            .background(.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 12))
        }
      }
      Text("点击卡片查看执行链路和重试记录。停止不会撤销已经执行的操作。")
        .foregroundStyle(faded).font(.caption).frame(maxWidth: .infinity, alignment: .leading)
    }.sheet(isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } })) {
      TraceSheet(model: model, selected: $selected)
    }
  }
  func card(_ job: Job) -> some View {
    Button {
      selected = job.id
    } label: {
      VStack(alignment: .leading, spacing: 10) {
        HStack {
          Text("#" + job.id.prefix(6)).monospaced()
          Spacer()
          Text(job.retryOf == nil ? job.modeName : "重试")
        }.font(.caption).foregroundStyle(faded)
        Text(job.goal).font(.system(size: 14, weight: .medium)).lineLimit(3).multilineTextAlignment(
          .leading)
        if job.state == "running" {
          ProgressView(value: Double(job.completed), total: Double(job.limit)).tint(.cyan)
        }
        Text(job.active ? job.trace?.last?.title ?? job.label : job.label + " · \(job.completed) 步")
          .foregroundStyle(job.lane.color).lineLimit(1)
        HStack {
          Text(clockTime(job.created))
          Spacer()
          if job.active {
            TimelineView(.periodic(from: .now, by: 1)) { tick in
              Text(duration(tick.date.timeIntervalSince1970 * 1000 - job.created))
            }
          } else if let end = job.ended {
            Text(duration(end - job.created))
          }
        }.font(.caption).monospacedDigit().foregroundStyle(faded).lineLimit(1)
      }.padding(11).frame(maxWidth: .infinity, alignment: .leading).background(
        rail, in: RoundedRectangle(cornerRadius: 10)
      )
      .overlay(
        RoundedRectangle(cornerRadius: 10).strokeBorder(
          job.state == "running" ? Color.cyan.opacity(0.5) : rule)
      )
      .contentShape(Rectangle())
    }.buttonStyle(.plain).help("查看执行链路").accessibilityLabel("查看链路 " + job.goal)
  }
}

private struct TraceSheet: View {
  @ObservedObject var model: AssistantModel
  @Binding var selected: String?
  @State private var steps = Set<Int>()
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if let job = model.data.jobs.first(where: { $0.id == selected }) {
        HStack {
          Text("执行链路").font(.title2)
          Text(job.label).foregroundStyle(job.lane.color)
          Spacer()
          Button("复制链路 ID") {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(job.root, forType: .string)
          }
          Button("关闭") { selected = nil }.keyboardShortcut(.cancelAction)
        }
        Text(job.goal).font(.system(size: 16, weight: .medium)).lineLimit(2).help(job.goal)
        HStack {
          Text("#" + job.root.prefix(8)).monospaced()
          Text(job.execution?.account ?? job.remote?.model ?? job.model)
          Text(job.modeName)
          Text("\(job.completed) 步")
          Spacer()
          let attempts = model.data.jobs.filter { $0.root == job.root }
          if attempts.count > 1 {
            Picker("执行记录", selection: $selected) {
              ForEach(attempts) { item in
                Text("#" + item.id.prefix(6) + " · " + item.label).tag(Optional(item.id))
              }
            }.frame(width: 230)
          }
        }.foregroundStyle(faded)
        Divider()
        TimelineView(.periodic(from: .now, by: 1)) { tick in
          let now = job.ended ?? (job.active ? tick.date.timeIntervalSince1970 * 1000 : job.created)
          VStack(alignment: .leading, spacing: 12) {
            HStack {
              Text("起始时间").frame(width: 78, alignment: .leading)
              Text("阶段和结果")
              Spacer()
              if job.active || job.ended != nil { Text("总耗时  " + duration(now - job.created)) }
            }.foregroundStyle(faded)
            ScrollViewReader { proxy in
              ScrollView {
                LazyVStack(spacing: 0) {
                  ForEach(job.trace ?? []) { event in
                    HStack {
                      if model.agentAvailable && event.phase == "act" {
                        Toggle(
                          "",
                          isOn: Binding(
                            get: { steps.contains(event.seq) },
                            set: { v in
                              if v { steps.insert(event.seq) } else { steps.remove(event.seq) }
                            })
                        ).labelsHidden().help("沉淀所选步骤")
                      }
                      eventRow(event, job: job, now: now)
                    }.id(event.id)
                  }
                }
                if job.trace == nil { Text("旧版记录没有逐步链路。" + job.detail).foregroundStyle(faded) }
              }.onChange(of: job.trace?.count, initial: job.active) {
                if let id = job.trace?.last?.seq { proxy.scrollTo(id, anchor: .bottom) }
              }
            }
          }
        }
        if let e = job.execution {
          Text(
            [e.name, e.engine ?? "", e.skill ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
          ).foregroundStyle(faded)
        }
        if let id = job.instance {
          Text("实例 " + id + (job.released == true ? " · 已回收" : " · 请核对回收状态")).textSelection(
            .enabled)
        }
        if let answer = job.answer {
          ScrollView { Text(answer).textSelection(.enabled) }.frame(maxHeight: 126)
        }
        HStack {
          Text(job.trace?.last?.detail ?? job.detail).foregroundStyle(job.lane.color).lineLimit(2)
          Spacer()
          if job.active {
            Button("取消任务", role: .destructive) { model.emit("cancel", id: job.id) }
          } else {
            Button("移除记录") {
              selected = nil
              model.emit("remove", id: job.id)
            }
            if model.agentAvailable && job.duplex != true {
              Button("沉淀技能") {
                selected = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                  reply(["op": "skillDraft", "id": job.id, "range": Array(steps)])
                }
              }
              Button("保存经验") {
                selected = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                  model.note = Note(
                    text: job.goal + " · " + (job.trace?.last?.detail ?? job.detail),
                    scope: model.scope, kind: "经验", source: job.id)
                }
              }
            }
            if job.execution == nil && job.duplex != true {
              Button("重新执行") {
                selected = nil
                model.emit("retry", id: job.id)
                if !model.data.held && model.running == nil { model.hide() }
              }
            } else if job.execution != nil {
              Button((job.failedHosts ?? []).isEmpty ? "重新授权" : "重试失败目标") {
                selected = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                  model.sites.rerun(job)
                  if model.sites.selected == nil { model.section = "env" }
                }
              }
            }
          }
        }
      }
    }.padding(24).frame(width: 740, height: 550).background(page).foregroundStyle(.primary)
  }

  func eventRow(_ event: TraceEvent, job: Job, now: Double) -> some View {
    let total = max(1, now - job.created)
    let taken = max(0, (event.end ?? now) - event.at)
    return HStack(spacing: 10) {
      Text(clockTime(event.at)).monospacedDigit().foregroundStyle(faded).frame(
        width: 74, alignment: .leading)
      ZStack {
        Rectangle().fill(rule).frame(width: 1)
        Circle().fill(event.tint).frame(width: 8, height: 8)
      }.frame(width: 12)
      VStack(alignment: .leading, spacing: 3) {
        Text((event.step > 0 ? "第 \(event.step) 步 · " : "") + event.title).fontWeight(.medium)
        Text(event.detail).font(.caption).foregroundStyle(faded).lineLimit(2)
      }.frame(maxWidth: .infinity, alignment: .leading)
      GeometryReader { geo in
        let w = geo.size.width
        Capsule().fill(rule)
        Capsule().fill(event.tint).frame(width: max(3, w * taken / total))
          .offset(x: min(w - 3, max(0, w * (event.at - job.created) / total)))
      }.frame(width: 145, height: 6)
      Text(event.end == nil ? "进行中" : duration(taken)).monospacedDigit().frame(
        width: 80, alignment: .trailing
      )
      .foregroundStyle(event.end == nil ? lime : faded)
    }.frame(height: 54)
  }
}
