import SwiftUI

// The current queue projection is local to the assistant. History, model
// output, and external worker activity are never used to reconstruct a plan.
struct TaskPlan: Decodable, Equatable {
    struct Step: Decodable, Equatable {
        let goal, controller, state: String
        let detail: String?
        let ms: Int?
        let notes: Int?
        let checkpoints:[TaskEffect]?
        var method:String {
            ["quick":"快捷操作","vision":"视觉操作","read":"读取","guide":"指引","game":"实时控制",
             "host":"宿主协作","message":"消息操作","form":"表单","transfer":"跨屏填写","lesson":"教学",
             "search":"搜索"][controller] ?? "未分配"
        }
        var label:String {
            ["done":"已完成","running":"执行中","incomplete":"需核对","cancelled":"已取消",
             "skipped":"未执行","waiting":"等待中"][state] ?? "未知"
        }
    }
    let id, source, original:String
    let steps:[Step]
    let rules:Int?
    var name:String {
        ["calculator":"输入并核对结果","form":"逐项填写并复查","message":"逐步核对联系人和正文","routing":"理解指令","candidates":"候选步骤 · 尚未通过校验","single":"整句交给一个执行器",
         "inApp":"先打开应用，再处理应用内指令","planner":"本机规划","host":"宿主指定","sequence":"按顺序打开应用"][source] ?? "本轮指令"
    }
    let canApprove:Bool?
    let approvalGoal:String?
    var current:(title:String,goal:String)? {
        guard let i=steps.lastIndex(where:{$0.state=="running"}) else {return nil}
        return ("第 \(i+1)/\(steps.count) 步",steps[i].goal)
    }
    var completed:Int {steps.filter{$0.state=="done"}.count}
}

enum TaskDetails {
    static var enabled:Bool {
        get {sharedDefaults.bool(forKey:"float.showTaskDetails")}
        set {sharedDefaults.set(newValue,forKey:"float.showTaskDetails")}
    }
}

struct TaskPresentation:Equatable {
    let plan:TaskPlan
    let goal,label,reason:String
    let showList:Bool
    var visible:Bool {showList || plan.canApprove==true}
}

struct InlineTaskDetails: View {
    let value:TaskPresentation
    let width:CGFloat
    let approve:()->Void

    var body:some View {
        let plan=value.plan
        VStack(alignment:.leading,spacing:10) {
            if plan.canApprove==true {
                Text("等待你允许本次操作").font(.headline)
                if plan.approvalGoal != nil {Text("宿主返回的计划与原指令一致，尚未执行。").font(.callout)}
                Text(verbatim:plan.approvalGoal ?? value.goal).fixedSize(horizontal:false,vertical:true)
                Button("允许本次操作",action:approve).buttonStyle(.borderedProminent)
            } else if value.showList {
                HStack {
                    Image(systemName:"list.number").foregroundStyle(Color.accentColor)
                    Text("本轮任务").font(.headline)
                    if !plan.steps.isEmpty {
                        Text("\(plan.completed) / \(plan.steps.count)").monospacedDigit().foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text(value.label).fontWeight(.medium)
                }
                Divider()
                VStack(alignment:.leading,spacing:10) {
                    Text(verbatim:value.goal).font(.system(size:14,weight:.medium))
                    HStack {
                        Text(plan.name)
                        if let count=plan.rules {Text("规划参考记忆 \(count) 条")}
                    }.font(.callout).foregroundStyle(.secondary)
                    ForEach(plan.steps.indices,id:\.self) { i in
                        let step=plan.steps[i]
                        let color:Color=step.state=="done" ? .green : step.state=="running" ? .accentColor : step.state=="incomplete" ? .orange : .secondary
                        Divider()
                        HStack(alignment:.top,spacing:10) {
                            Text("\(i+1)").fontWeight(.semibold).foregroundStyle(color)
                                .frame(width:23,height:23).background(color.opacity(0.13),in:Circle())
                            VStack(alignment:.leading,spacing:5) {
                                HStack(alignment:.firstTextBaseline) {
                                    Text(verbatim:step.goal).fixedSize(horizontal:false,vertical:true)
                                    Spacer(minLength:6)
                                    Text(step.label).foregroundStyle(color).fixedSize()
                                }
                                HStack {
                                    Text(step.method)
                                    if let notes=step.notes {Text("参考记忆 \(notes) 条")}
                                    if let ms=step.ms {Text("\(ms) ms").monospacedDigit()}
                                }.font(.caption).foregroundStyle(.secondary)
                                if let records=step.checkpoints {
                                    ForEach(records,id:\.id) { TaskEffectRow(effect:$0) }
                                }
                                if let detail=step.detail, step.state != "done" {
                                    Text(detail).font(.callout).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                    if !value.reason.isEmpty {
                        Text(value.reason).font(.callout).foregroundStyle(.orange)
                    }
                }
            }
        }.frame(width:width,alignment:.leading).fixedSize(horizontal:false,vertical:true)
    }
}

struct TaskEffect:Decodable,Equatable {
    let id:Int
    let node,windowID,displayID,ms:Int?
    let label,state:String
    let bundle:String?
    var status:String {
        ["verified":"已核验","dispatched":"已派发","unverified":"未核验","dispatch":"已派发","unknown":"待核对","none":"未派发","manual":"旧记录，来源未核实","observed":"仅观察到结果",
         "partial":"部分输入","waiting":"等待核对","cancelled":"已取消"][state] ?? state
    }
    var surface:String {
        [bundle,displayID.map{"屏幕 \($0)"},windowID.map{"窗口 \($0)"}].compactMap{$0}.joined(separator:" · ")
    }
}

struct TaskEffectRow:View {
    let effect:TaskEffect
    var body:some View {
        VStack(alignment:.leading,spacing:3) {
            HStack {
                Text(effect.label)
                Spacer()
                Text(effect.status).foregroundStyle(effect.state=="verified" ? Color.green : .secondary)
                if let ms=effect.ms {Text("\(ms) ms").monospacedDigit()}
            }
            if !effect.surface.isEmpty {Text(effect.surface).foregroundStyle(.secondary).textSelection(.enabled)}
        }.font(.caption)
    }
}
