import AppKit

// Workers report only a fixed phase and counters. Never send goals, pixels,
// recognized labels, URLs or approval responses to the display channel.
enum TaskPhase: String, Codable {
    case input, open, mark, warmup, cleanup, teaching
    case model, plan, browser, analyze, instructions, learn, locate, recognize, execute, track
    case click, drag, hold, scroll, review, listen, read, process, wait, pause, access, speak, prepare
    var label: String {
        switch self {
        case .cleanup: return "正在结束任务…"
        case .warmup: return "正在加载模型并打开浏览器…"
        case .input: return "正在输入…"
        case .open: return "正在打开应用…"
        case .mark: return "正在标注画面…"
        case .model: return "正在连接 Live 模型…"
        case .plan: return "正在规划操作步骤…"
        case .browser: return "正在打开浏览器…"
        case .analyze: return "正在分析当前画面…"
        case .instructions: return "正在读取页面说明…"
        case .teaching: return "AI 正在学习"
        case .learn: return "正在学习操作规则…"
        case .locate: return "正在定位操作区域…"
        case .recognize: return "正在识别目标…"
        case .execute: return "正在执行任务…"
        case .track: return "正在跟踪目标…"
        case .click: return "点击目标"
        case .drag: return "沿轨迹拖动"
        case .hold: return "长按目标"
        case .scroll: return "滚动画面"
        case .review: return "正在核对结果…"
        case .listen: return "正在听取系统音频"
        case .read: return "正在读取网页"
        case .process: return "本地程序运行中"
        case .wait: return "等待补充信息"
        case .pause: return "已暂停"
        case .access: return "等待系统授权"
        case .speak: return "正在朗读…"
        case .prepare: return "正在准备任务…"
        }
    }
    var waiting: Bool { [.pause,.wait,.access].contains(self) }
}

private struct TaskSignal: Codable {
    let pid: Int32
    let ticket: UUID
    let entry: String
    let phase: TaskPhase
    let count: Int
    let passive: Bool
    let avoid: Bool
    let screen: String?
    let canPause: Bool
    let canTeach: Bool?
}

private let activityName = sharedBundle + ".activity.v1." + String(getuid())
private func teachName(_ ticket:UUID) -> Notification.Name {
    Notification.Name(activityName + ".teach." + ticket.uuidString)
}
private func pauseName(_ ticket:UUID) -> Notification.Name {
    Notification.Name(activityName + ".pause." + ticket.uuidString)
}
private func stopName(_ ticket: UUID) -> Notification.Name {
    Notification.Name(activityName + ".stop." + ticket.uuidString)
}

// Only the single-instance assistant listens. Each helper owns a separate
// ticket, cleaned up by the kernel process exit event even after a crash.
@MainActor final class TaskActivityHost {
    private static weak var owner: TaskActivityHost?
    private var port: CFMessagePort?
    private weak var controls: Controls?
    private var jobs: [TaskSignal] = []
    private var ending=Set<UUID>()

    func interruptWorkers(){
        // Suppress late phase updates from the same worker until process exit.
        for job in jobs where !job.passive && ending.insert(job.ticket).inserted {
            DistributedNotificationCenter.default().postNotificationName(stopName(job.ticket),
                object:nil,userInfo:nil,deliverImmediately:true)
        }
        render()
    }
    private var monitors: [UUID:DispatchSourceProcess] = [:]

    // A read-only request, separate from the activity messages. Only manual
    // cross-display drops change the epoch. Automatic avoidance never does.
    static func position() -> (UInt32,UInt64)? {
        if let controls=owner?.controls {return controls.manualScreen}
        guard let host=CFMessagePortCreateRemote(nil,activityName as CFString) else {return nil}
        var result:Unmanaged<CFData>?
        guard CFMessagePortSendRequest(host,1,Data() as CFData,0.08,0.16,CFRunLoopMode.defaultMode.rawValue,&result)==kCFMessagePortSuccess,
              let bytes=result?.takeRetainedValue(),let s=String(data:bytes as Data,encoding:.utf8) else{return nil}
        let pair=s.split(separator:"|")
        guard pair.count==2,let id=UInt32(pair[0]),let serial=UInt64(pair[1]) else{return nil}
        return (id,serial)
    }

    func start(_ controls:Controls) {
        guard port == nil else {return}
        self.controls = controls
        Self.owner = self
        port = CFMessagePortCreateLocal(nil,activityName as CFString,{ _,op,data,_ in
            MainActor.assumeIsolated {
                if op==1,let p=TaskActivityHost.owner?.controls?.manualScreen {
                    return Unmanaged.passRetained(Data("\(p.0)|\(p.1)".utf8) as CFData)
                }
                if op==2,let data,CFDataGetLength(data)<=36,
                   let text=String(data:data as Data,encoding:.utf8),let ticket=UUID(uuidString:text),
                   let host=TaskActivityHost.owner,host.jobs.contains(where:{$0.ticket==ticket && !$0.passive}),
                   !host.ending.contains(ticket) {
                    host.controls?.endConversation()
                    return Unmanaged.passRetained(Data() as CFData)
                }
                guard let data, CFDataGetLength(data) <= 512,
                      let request = try? JSONDecoder().decode(TaskSignal.self,from:data as Data),
                      let host = TaskActivityHost.owner, let reply = host.receive(request)
                else {return nil}
                return Unmanaged.passRetained(reply as CFData)
            }
        },nil,nil)
        if let port { CFMessagePortSetDispatchQueue(port, .main) }
    }

    private func receive(_ event:TaskSignal) -> Data? {
        guard let controls, event.pid > 0, event.pid != getpid(), (0...1000000).contains(event.count),
              ["cli","mcp","task"].contains(event.entry) else {return nil}
        let id = event.ticket
        if let index = jobs.firstIndex(where:{$0.ticket == id}) {
            guard jobs[index].pid == event.pid else {return nil}
            jobs[index] = event
        } else {
            guard jobs.count < 32, !event.avoid,
                  let app = NSRunningApplication(processIdentifier:event.pid),
                  let bundle = app.bundleIdentifier, bundle == sharedBundle, !app.isTerminated else {return nil}
            let source = DispatchSource.makeProcessSource(identifier:event.pid,eventMask:.exit,queue:.main)
            source.setEventHandler { [weak self] in
                guard let self else {return}
                self.ending.remove(id)
                self.monitors.removeValue(forKey:id)?.cancel()
                self.jobs.removeAll { $0.ticket == id }
                self.render()
            }
            monitors[id] = source
            jobs.append(event)
            source.resume()
        }
        if event.avoid {
            controls.moveAside(CGPoint(x:controls.panel.frame.midX,
                y:CGDisplayBounds(CGMainDisplayID()).height-controls.panel.frame.midY))
        } else { render() }
        let center = event.phase == .teaching ? "|"+NSStringFromPoint(NSPoint(
            x:controls.panel.frame.minX+controls.logo.frame.midX,y:controls.panel.frame.maxY-controls.logo.frame.midY)) : ""
        return Data("\(getpid())|\(NSStringFromRect(controls.panel.frame))\(center)".utf8)
    }

    private var coveredByTeacher=false
    private func render() {
        if coveredByTeacher {
            coveredByTeacher=false
            if controls?.hidden==false {controls?.panel.orderFrontRegardless()}
        }
        let visible=jobs.filter{!ending.contains($0.ticket)}
        let currentJob=visible.last(where:{!$0.passive}) ?? visible.last
        controls?.workerTeaching(currentJob?.phase == .teaching)
        guard let current = currentJob else {
            controls?.presentActivity(nil)
            return
        }
        if current.phase == .teaching, let controls {
            coveredByTeacher=controls.panel.isVisible
            controls.panel.orderOut(nil)
            return
        }
        let title = current.entry == "mcp" ? "OpenSkydive MCP" :
            current.entry == "cli" ? "OpenSkydive CLI" : "OpenSkydive"
        let count = current.count > 0 ? "  ·  第 \(current.count) 次操作" : ""
        let stop: (() -> Void)? = current.passive ? nil : {
            DistributedNotificationCenter.default().postNotificationName(stopName(current.ticket),
                object:nil,userInfo:nil,deliverImmediately:true)
        }
        let pause: (() -> Void)? = current.canPause && !current.phase.waiting ? {
            DistributedNotificationCenter.default().postNotificationName(pauseName(current.ticket),
                object:nil,userInfo:nil,deliverImmediately:true)
        } : nil
        let teach: (() -> Void)? = current.canTeach == true && (!current.phase.waiting || current.phase == .pause) ? {
            DistributedNotificationCenter.default().postNotificationName(teachName(current.ticket),
                object:nil,userInfo:nil,deliverImmediately:true)
        } : nil
        controls?.presentActivity(current.phase,title:title,note:(current.screen.map{$0+" · "} ?? "")+current.phase.label+count,stop:stop,pause:pause,teach:teach)
    }
}

@MainActor final class TaskActivityLink: NSObject {
    private let port: CFMessagePort
    private let ticket = UUID()
    private let entry: String
    private let passive: Bool
    private var phase: TaskPhase
    private var count = 0
    private var bounds = NSRect.zero
    private(set) var ballCenter:CGPoint?
    var screen:String? { didSet { if screen != oldValue { _ = send() } } }
    private var monitor: DispatchSourceProcess?

    init?(_ initial:TaskPhase, entry:String?, passive:Bool = false) {
        guard let bundle = Bundle.main.bundleIdentifier, bundle == sharedBundle,
              let server = CFMessagePortCreateRemote(nil,activityName as CFString) else {return nil}
        self.port = server
        self.entry = entry == "mcp" ? "mcp" : entry == "cli" ? "cli" : "task"
        self.passive = passive
        self.phase = initial
        super.init()
        if !passive {
            DistributedNotificationCenter.default().addObserver(self,selector:#selector(cancel(_:)),
                name:stopName(ticket),object:nil,suspensionBehavior:.deliverImmediately)
        }
        guard let pid = send(), pid != getpid(),
              NSRunningApplication(processIdentifier:pid)?.bundleIdentifier == sharedBundle else {return nil}
        let source = DispatchSource.makeProcessSource(identifier:pid,eventMask:.exit,queue:.main)
        source.setEventHandler { terminateHelper() }
        source.resume()
        monitor = source
    }

    private var onTeach: (() -> Void)?
    func enableTeaching(_ action:(() -> Void)?) {
        guard (onTeach == nil) != (action == nil) else {return}
        onTeach = action
        let center=DistributedNotificationCenter.default()
        center.removeObserver(self,name:teachName(ticket),object:nil)
        if action != nil {
            center.addObserver(self,selector:#selector(teach(_:)),name:teachName(ticket),
                               object:nil,suspensionBehavior:.deliverImmediately)
        }
        _ = send()
    }
    @objc private func teach(_ event:Notification) {onTeach?()}

    private var onPause: (() -> Void)?
    func enablePause(_ action:@escaping () -> Void) {
        onPause = action
        DistributedNotificationCenter.default().addObserver(self,selector:#selector(pause(_:)),
            name:pauseName(ticket),object:nil,suspensionBehavior:.deliverImmediately)
        _ = send()
    }
    @objc private func pause(_ event:Notification) { onPause?() }
    @objc private func cancel(_ event:Notification) { terminateHelper() }

    func endConversation(){
        guard !passive else {return}
        _ = CFMessagePortSendRequest(port,2,Data(ticket.uuidString.utf8) as CFData,0.1,0.2,CFRunLoopMode.defaultMode.rawValue,nil)
    }

    private func send(avoid:Bool = false) -> Int32? {
        let value = TaskSignal(pid:getpid(),ticket:ticket,entry:entry,phase:phase,count:count,
                               passive:passive,avoid:avoid,screen:screen,canPause:onPause != nil,canTeach:onTeach != nil)
        guard let data = try? JSONEncoder().encode(value) else {return nil}
        var result: Unmanaged<CFData>?
        let status = CFMessagePortSendRequest(port,0,data as CFData,0.1,monitor == nil ? 1 : 0.06,
                                               CFRunLoopMode.defaultMode.rawValue,&result)
        guard status == kCFMessagePortSuccess, let bytes = result?.takeRetainedValue(),
              let text = String(data:bytes as Data,encoding:.utf8) else {return nil}
        let fields = text.split(separator:"|")
        guard (2...3).contains(fields.count), let pid = Int32(fields[0]) else {return nil}
        ballCenter = fields.count==3 ? NSPointFromString(String(fields[2])) : nil
        bounds = NSRectFromString(String(fields[1]))
        return pid
    }

    func update(_ next:TaskPhase, count:Int = 0) {
        guard phase != next || self.count != count else {return}
        phase = next
        self.count = count
        _ = send()
    }

    func covers(_ point:CGPoint) -> Bool {
        bounds.contains(CGPoint(x:point.x,y:CGDisplayBounds(CGMainDisplayID()).height-point.y))
    }
    func avoid(_ point:CGPoint) {
        if covers(point) { _ = send(avoid:true) }
    }
}
