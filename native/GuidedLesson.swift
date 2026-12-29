import AppKit

// These observations live only in the helper. No field values, images or
// unrestricted keystrokes cross the teaching channel.
struct LessonFrame {
    struct Item: Equatable {
        let role, text: String
        let rect: CGRect
        var field:Bool {["AXTextField","AXTextArea","AXSearchField","AXComboBox"].contains(role)}
    }
    let items: [Item]
    let keyboard: JSON
    var atDeclaration=false
    let time = ProcessInfo.processInfo.systemUptime

    func hit(_ point:CGPoint) -> Item? {
        let hits = items.filter { $0.rect.contains(point) }
        guard hits.count == 1, let hit=hits.first else {return nil}
        if hit.field {return hit}
        guard !hit.text.isEmpty,
              items.filter({$0.text == hit.text}).count == 1 else {return nil}
        return hit
    }
    func evidence(after prior:LessonFrame) -> String? {
        if prior.items.contains(where:{$0.role=="AXMethodCall"}) {
            return items==prior.items && !prior.atDeclaration && atDeclaration ? MethodLesson.receipt:nil
        }
        let added=items.filter { row in
            !row.text.isEmpty && !prior.items.contains(where:{$0.text==row.text})
        }
        return added.count == 1 ? added.first?.text:nil
    }
}

struct LessonPress {
    let target: LessonFrame.Item
    let right: Bool
    let flags: [String]
    let start: CGPoint
    let count: Int
    func finish(_ hit:LessonFrame.Item?, right:Bool, flags:[String], end:CGPoint) -> String? {
        guard target==hit, right==self.right, flags==self.flags,
              hypot(start.x-end.x,start.y-end.y)<5, count==1 || (!right && count==2) else {return nil}
        return right ? "rightClick" : count==2 ? "doubleClick":"click"
    }
}

@MainActor final class GuidedLesson {
    typealias Read = () -> LessonFrame
    private let read: Read
    private let check: () throws -> Void
    private weak var panel: Controls?
    private weak var lesson: Teaching?
    private let origin = InputOwnership.now
    private var timer: Task<Void,Never>?
    private var voice:StreamingVoice?
    private var preparing:Task<Void,Never>?
    var listening:Bool {voice != nil}

    func listen() throws {
        guard !isPaused,!listening,!busy,let lesson else {throw Failure("请先结束当前示范动作")}
        try check()
        let stream=StreamingVoice()
        // Allow the on-device analyzer to revise partial words between clauses.
        stream.endpointDelay=1.5
        // Rebuild local vocabulary for each turn. Never use typed values,
        // screen prose, or a previous page's labels as recognition hints.
        stream.context = { [weak self] in
            guard let self,!self.isPaused else {return []}
            return self.read().items.filter {
                $0.role=="AXButton" && (2...24).contains($0.text.count)
            }.prefix(24).map(\.text)
        }
        voice=stream
        lesson.topic="正在准备本机听写"
        // Each arm has its own identity. Discard results arriving after mute,
        // takeover or a new recording even when the same lesson was resumed.
        stream.onset = { [weak self,weak stream] in
            guard let self,let stream,self.voice===stream else {return}
            self.lesson?.speaking=true
            self.publish()
        }
        stream.emptyTurn = { [weak self,weak stream] in
            guard let self,let stream,self.voice===stream else {return}
            self.lesson?.speaking=false
            self.publish()
        }
        stream.words = { [weak self,weak stream] value,final in
            guard final,let self,let stream,self.voice===stream else {return}
            self.lesson?.speaking=false
            let text=value.trimmingCharacters(in:.whitespacesAndNewlines)
            if ["停止","取消","停一下","暂停","别动"].contains(text.trimmingCharacters(in:.punctuationCharacters)) {
                self.panel?.pauseGuided()
                return
            }
            do {try self.explain(text)} catch {self.panel?.pauseGuided()}
        }
        stream.failed = { [weak self,weak stream] in
            guard let self,let stream,self.voice===stream else {return}
            self.panel?.pauseGuided()
            self.lesson?.topic="听写不可用 · 教学已暂停"
            self.panel?.resize()
        }
        preparing=Task { [weak self] in
            do {
                try await stream.prepare()
                guard let self,self.voice===stream,!Task.isCancelled else {return}
                try self.check()
                try stream.start()
                self.preparing=nil
                self.panel?.setRecording(true)
                self.lesson?.topic="正在听讲解 · 点麦克风结束听写"
                self.publish()
            } catch {stream.failed()}
        }
        publish()
    }
    func unlisten(notify:Bool=true) {
        guard let stream=voice else {return}
        voice=nil
        preparing?.cancel()
        preparing=nil
        stream.stop()
        lesson?.speaking=false
        panel?.setRecording(false)
        if notify {
            lesson?.topic="听写已关闭 · 仍在学操作"
            publish()
        }
    }
    private var before: LessonFrame?
    private var press: LessonPress?
    private var pending: JSON?
    private var previous: LessonFrame?
    private var released = 0.0
    private var started = 0.0
    private var isPaused = true
    private var revision = 0
    private var generation = 0
    private var notes = [JSON]()
    let id = UUID().uuidString

    init(panel:Controls, lesson:Teaching, check:@escaping () throws -> Void, read:@escaping Read) {
        self.panel=panel
        self.lesson=lesson
        self.read=read
        self.check=check
    }
    private func ms(_ t:Double) -> Int {Int(1000*(t-origin))}
    var busy:Bool {press != nil || pending != nil || lesson?.speaking == true || lesson?.keyMonitor != nil}
    func matches(_ req:Request) -> Bool {req.instanceID==id && req.step==revision}
    func publish(_ phase:String?=nil) {
        revision+=1
        lesson?.revision=notes.count
        reply(["event":"lesson","lesson":["id":id,"revision":revision,"phase":phase ?? (isPaused ? "paused":"recording"),
            "busy":busy,"steps":notes,"listening":listening && preparing==nil,"preparing":preparing != nil] as JSON])
        panel?.resize()
    }
    func close() {
        unlisten(notify:false)
        generation+=1
        timer?.cancel()
        timer=nil
        if let monitor=lesson?.monitor {NSEvent.removeMonitor(monitor)}
        lesson?.monitor=nil
        lesson?.stopKeys()
        press=nil
        pending=nil
        before=nil
        previous=nil
        isPaused=true
    }
    func pause() {
        close()
        lesson?.topic="教学已暂停 · 可结束或重新示范"
        publish()
    }
    func resume() throws {
        guard isPaused, notes.count<8, let lesson, panel?.ownership?.canTeach==true else {throw Failure("请先结束本段教学或松开键鼠")}
        try check()
        before=read()
        try check()
        let observing=generation
        lesson.monitor=NSEvent.addGlobalMonitorForEvents(matching:[.leftMouseDown,.rightMouseDown,.leftMouseUp,.rightMouseUp,
            .leftMouseDragged,.rightMouseDragged,.flagsChanged,.scrollWheel]) { [weak self] e in
            MainActor.assumeIsolated { if self?.generation==observing {self?.input(e)} }
        }
        guard lesson.monitor != nil else {throw Failure("无法监听示范")}
        isPaused=false
        lesson.topic="正在学 · 仅当前窗口 · 仅本次"
        publish()
        timer=Task { [weak self] in
            while !Task.isCancelled {
                do {try await Task.sleep(for:.milliseconds(220))} catch {return}
                guard let self,!self.isPaused else {return}
                do {
                    try self.check()
                    let marker=self.revision
                    let snapshot=self.read
                    // Keep AX traversal off the input/interrupt loop. A frame
                    // straddling a gesture or a pause is not valid evidence.
                    let frame=await Task.detached {snapshot()}.value
                    guard !Task.isCancelled,self.generation==observing else {return}
                    try self.check()
                    if self.revision==marker {self.sample(frame)}
                } catch {self.panel?.pauseGuided()}
            }
        }
    }
    private func append(_ row:JSON) {
        guard !isPaused, notes.count<8 else {return}
        notes.append(row)
        notes.sort { ($0["atMs"] as? Int ?? 0)<($1["atMs"] as? Int ?? 0) }
        lesson?.topic="已记下第 \(notes.count) 步 · 可继续或结束"
        if notes.count==8 {panel?.pauseGuided()} else {publish()}
    }
    func explain(_ text:String, cue:Bool=false) throws {
        guard !isPaused,!text.isEmpty,text.count<=240,notes.count+(pending != nil || press != nil ? 1:0)<8 else {
            throw Failure("请先结束本段教学")
        }
        try check()
        if ["这步不算","上一步不算"].contains(text.trimmingCharacters(in:.punctuationCharacters)) {
            if pending != nil || press != nil {pending=nil;press=nil;before=nil}
            else if !notes.isEmpty {notes.removeLast()}
            publish()
        } else {append(["kind":cue ? "cue":"note","text":text,"atMs":ms(InputOwnership.now)])}
    }
    func shortcut(_ key:String, _ flags:[String]) {
        guard !isPaused, press==nil, pending==nil, let before, InputOwnership.now-before.time<1, (try? check()) != nil else {panel?.pauseGuided();return}
        let matches=(before.keyboard["bindings"] as? [JSON] ?? []).filter {
            $0["key"] as? String == key && ($0["modifiers"] as? [String])?.sorted()==flags.sorted()
        }
        guard matches.count==1, let command=matches.first?["command"] as? String else {
            append(["kind":"manual","atMs":ms(InputOwnership.now)])
            return
        }
        started=InputOwnership.now
        settle(["kind":"key","command":command,"key":key,"modifiers":flags])
    }
    private func input(_ e:NSEvent) {
        guard !isPaused, let cg=e.cgEvent,cg.getIntegerValueField(.eventSourceUserData) != eventTag else {return}
        guard (try? check()) != nil else {panel?.pauseGuided();return}
        let flags:[(NSEvent.ModifierFlags,String)]=[(.command,"cmd"),(.control,"ctrl"),(.option,"alt"),(.shift,"shift")]
        let mods=flags.compactMap{ e.modifierFlags.contains($0.0) ? $0.1:nil }
        if e.type == .flagsChanged {
            if let press,press.flags != mods {panel?.pauseGuided()}
            return
        }
        if e.type == .scrollWheel {
            guard panel?.guidedBounds?.contains(cg.location)==true else {panel?.pauseGuided();return}
            if press != nil || pending != nil {panel?.pauseGuided();return}
            if notes.last?["kind"] as? String != "scroll" {append(["kind":"scroll","atMs":ms(e.timestamp)])}
            before=nil
            return
        }
        let right=e.type == .rightMouseDown || e.type == .rightMouseUp
        let point=cg.location
        guard panel?.guidedBounds?.contains(point)==true, let before, let hit=before.hit(point) else {panel?.pauseGuided();return}
        if e.type == .leftMouseDown || e.type == .rightMouseDown {
            var node:AXUIElement?
            var pid:pid_t=0
            guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&node) == .success,
                  let node,AXUIElementGetPid(node,&pid) == .success,
                  pid == NSWorkspace.shared.frontmostApplication?.processIdentifier else {panel?.pauseGuided();return}
            let paired=e.clickCount==2 && !right && pending?["kind"] as? String=="click" &&
                pending?["target"] as? String==hit.text && pending?["modifiers"] as? [String]==mods &&
                e.timestamp-released <= NSEvent.doubleClickInterval
            guard press==nil, paired || (pending==nil && e.clickCount==1 && e.timestamp>=before.time && e.timestamp-before.time<1) else {
                panel?.pauseGuided();return
            }
            if !paired {started=e.timestamp}
            pending=nil
            press=LessonPress(target:hit,right:right,flags:mods,start:point,count:e.clickCount)
            publish()
        } else {
            guard e.type == .leftMouseUp || e.type == .rightMouseUp, let press,
                  let kind=press.finish(hit,right:right,flags:mods,end:point) else {panel?.pauseGuided();return}
            self.press=nil
            if hit.field {
                append(["kind":"field","role":hit.role,"parameter":true,"atMs":ms(started)])
                return
            }
            settle(["kind":kind,"target":hit.text,"role":hit.role,"modifiers":mods])
        }
    }
    private func settle(_ action:JSON) {
        pending=action
        released=InputOwnership.now
        previous=nil
        publish()
    }
    private func sample(_ frame:LessonFrame) {
        guard press==nil else {
            if InputOwnership.now-started>10 {panel?.pauseGuided()}
            return
        }
        defer {previous=frame}
        guard var row=pending, let before else {self.before=frame;return}
        let elapsed=frame.time-released
        guard elapsed>=NSEvent.doubleClickInterval, previous?.items==frame.items || elapsed>2 else {return}
        if previous?.items==frame.items,previous?.atDeclaration==frame.atDeclaration,let evidence=frame.evidence(after:before) {row["until"]=evidence}
        if row["until"]==nil && elapsed<1.5 {return}
        row["keyboard"]=before.keyboard
        row["beforeMs"]=ms(before.time)
        row["atMs"]=ms(started)
        row["afterMs"]=ms(frame.time)
        pending=nil
        self.before=frame
        append(row)
    }
}
