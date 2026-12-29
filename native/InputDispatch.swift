import AppKit

// All callers run on the main actor; the tap may revoke permission in parallel.
// Allocate the matching up event before posting any down. Cleanup consumes each
// entry once, even if a pause and a defer both try to release the same gesture.
@MainActor enum InputDispatch {
    static var owner: InputOwnership?
    private static var dryRun: ((CGEvent) -> Void)?

    // Synchronous on the main actor. No suspension or live session is allowed.
    static func withTestSink(_ sink:@escaping (CGEvent) -> Void, run:() throws -> Void) rethrows {
        precondition(owner == nil && holds.isEmpty && dryRun == nil)
        dryRun = sink
        defer { cleanup(); dryRun = nil }
        try run()
    }
    #if OPENSKY_TESTS
    static func withMotorSink(_ sink:@escaping (CGEvent) -> Void, run:() async throws -> Void) async rethrows {
        precondition(owner == nil && holds.isEmpty && dryRun == nil)
        dryRun = sink
        defer { cleanup(); dryRun = nil }
        try await run()
    }
    #endif
    private struct Hold {
        let up: CGEvent
        let key: CGKeyCode?
        let button: Int?
        let flags: CGEventFlags
        let pid: pid_t?
        let timing: CommandTiming?
    }
    private static var holds:[Hold] = []
    static var count:Int { holds.count }
    static var flags:CGEventFlags { holds.last?.flags ?? [] }
    static var pressed:Bool { holds.last?.button != nil }

    private static func send(_ event:CGEvent, pid:pid_t?, key:CGKeyCode? = nil, button:Int? = nil,
                             next:Hold? = nil, release:Hold? = nil) throws {
        event.setIntegerValueField(.eventSourceUserData,value:eventTag)
        let post = {
            if let dryRun { dryRun(event) }
            else if let pid { event.postToPid(pid) }
            // HID-level injection contaminates the physical key state used to
            // detect a competing hold. Post guarded events at session level.
            else { event.post(tap:owner == nil ? .cghidEventTap : .cgSessionEventTap) }
        }
        if let owner {
            try owner.dispatch(releasing:release != nil,key:key,button:button,
                holding:next != nil || !holds.isEmpty,
                point:button != nil || event.type == .mouseMoved || event.type == .leftMouseDragged ? event.location : nil,
                post:post)
        } else { post() }
        if let next { holds.append(next) }
        let timing = release?.timing ?? CommandTiming.current
        timing?.dispatched(release?.key != nil ? .keyUp : event.type, holding:!holds.isEmpty)
    }

    // Six-slice input can release keys in a different order than they went
    // down. Keep each preallocated release in the normal emergency ledger.
    static func motorUp(key:CGKeyCode?=nil, button:Int?=nil, flags:CGEventFlags, point:CGPoint?=nil) throws {
        guard let index=holds.lastIndex(where:{$0.key==key && $0.button==button}) else {throw Failure("按键已释放")}
        let hold=holds.remove(at:index)
        if let point {hold.up.location=point}
        hold.up.flags=flags
        do {try send(hold.up,pid:nil,key:key,button:button,release:hold)}
        catch {CommandTiming.current?.releaseConflict=true;throw error}
    }

    static func motorKey(_ code:CGKeyCode,flags:CGEventFlags) throws {
        guard !holds.contains(where:{$0.key==code}),
              let down=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:true),
              let up=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:false) else {throw Failure("无效按键")}
        down.flags=flags; up.flags=[]
        try send(down,pid:nil,key:code,next:Hold(up:up,key:code,button:nil,flags:flags,pid:nil,timing:nil))
    }

    static func motorDown(button:CGMouseButton,at p:CGPoint,flags:CGEventFlags,count:Int) throws {
        let types:(CGEventType,CGEventType) = button == .left ? (.leftMouseDown,.leftMouseUp) :
            button == .right ? (.rightMouseDown,.rightMouseUp) : (.otherMouseDown,.otherMouseUp)
        guard let down=CGEvent(mouseEventSource:nil,mouseType:types.0,mouseCursorPosition:p,mouseButton:button),
              let up=CGEvent(mouseEventSource:nil,mouseType:types.1,mouseCursorPosition:p,mouseButton:button)
        else {throw Failure("无法生成鼠标事件")}
        for e in [down,up] { e.flags=flags; e.setIntegerValueField(.mouseEventClickState,value:Int64(count)) }
        let id=Int(button.rawValue)
        try send(down,pid:nil,button:id,next:Hold(up:up,key:nil,button:id,flags:flags,pid:nil,timing:nil))
    }

    static func single(_ event:CGEvent?) throws {
        guard let event else {throw Failure("无法生成鼠标事件")}
        try send(event,pid:nil)
    }

    static func push(_ code:CGKeyCode, modifier:CGEventFlags = [], units:[UniChar] = [],
                     pid:pid_t? = nil, transient:CGEventFlags = []) throws {
        guard let down=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:true),
              let up=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:false) else {
            throw Failure("无法生成按键")
        }
        down.flags=flags.union(modifier).union(transient)
        up.flags=flags.union(transient)
        if !units.isEmpty {
            down.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units)
            up.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units)
        }
        let next=Hold(up:up,key:code,button:nil,flags:flags.union(modifier),pid:pid,timing:CommandTiming.current)
        try send(down,pid:pid,key:code,next:next)
    }

    static func mouse(_ type:CGEventType, _ p:CGPoint, right:Bool=false, count:Int=1) throws {
        func make(_ kind:CGEventType) throws -> CGEvent {
            guard let event=CGEvent(mouseEventSource:nil,mouseType:kind,mouseCursorPosition:p,
                                    mouseButton:right ? .right : .left) else { throw Failure("无法生成鼠标事件") }
            event.flags=flags
            event.setIntegerValueField(.mouseEventClickState,value:Int64(count))
            return event
        }
        if type == .leftMouseDown || type == .rightMouseDown {
            guard !pressed else {throw Failure("已有鼠标按键未释放")}
            let next=Hold(up:try make(right ? .rightMouseUp : .leftMouseUp),key:nil,button:right ? 1:0,
                          flags:flags,pid:nil,timing:CommandTiming.current)
            try send(make(type),pid:nil,button:next.button,next:next)
        } else {
            if type == .leftMouseDragged && !pressed {throw Failure("拖动已中断")}
            try send(make(type),pid:nil)
            if type == .leftMouseDragged {holds.last?.up.location=p}
        }
    }

    static func release(cancelled:Bool=false) throws {
        guard let hold=holds.popLast() else { return }
        if dryRun == nil, hold.button != nil, cancelled || owner?.surrendered == true,
           let p=CGEvent(source:nil)?.location {hold.up.location=p}
        do {
            try send(hold.up,pid:hold.pid,key:hold.key,button:hold.button,release:hold)
        } catch {
            hold.timing?.releaseConflict = true
            throw error
        }
    }

    static func cleanup() {
        while !holds.isEmpty { try? release(cancelled:true) }
    }

    static func stop() {
        owner?.revoke()
        cleanup()
        owner?.stop()
        owner=nil
    }
}

@MainActor func terminateHelper() -> Never {
    InputDispatch.stop()
    exit(0)
}

@MainActor func keyboard(_ code:CGKeyCode, flags:CGEventFlags = [], units:[UniChar] = [], pid:pid_t? = nil) throws {
    try InputDispatch.push(code,units:units,pid:pid,transient:flags)
    try InputDispatch.release()
}
