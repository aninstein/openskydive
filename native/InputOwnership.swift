import AppKit

// One foreground helper holds desktop.lock. Its tap is listen-only and runs
// independently of AX calls, drawing and model RPCs on the main thread.
struct InputFence {
    private var arbiter = InputArbiter()
    private(set) var revision = 1
    private(set) var surrendered = false
    private(set) var failed = false
    private(set) var quietUntil = 0.0
    private(set) var holding = false
    var passive = false
    // A physical handoff expires only after the *last* event, including
    // mouse/key up events while the old revision is already invalid.
    private var lastPhysical = -Double.infinity
    func settled(at time:Double)->Bool { time-lastPhysical >= 1.2 }
    // A host interrupt may overlap a physical yield, but never claims a
    // manual pause. Motion delays handback without discarding the request.
    private(set) var hostPaused = false
    mutating func pauseForHost(physical:Bool) {
        if !surrendered || physical { hostPaused = true }
        revoke()
    }
    func hostWaiting(at time:Double) -> Bool {
        hostPaused && !failed && !passive && !settled(at:time)
    }
    private var escapeDown = false
    private var pointer: CGPoint?

    mutating func revoke(failed: Bool = false) {
        if !surrendered { revision += 1 }
        surrendered = true
        self.failed = self.failed || failed
    }

    mutating func resume(clear: Bool) -> Bool {
        guard surrendered, !failed, clear, !holding else { return false }
        revision += 1
        surrendered = false
        hostPaused = false
        pointer = nil
        quietUntil = 0
        arbiter.apply(.standard)
        return true
    }

    mutating func posted(holding: Bool, at point: CGPoint?) {
        self.holding = holding
        if let point { pointer = point }
    }

    mutating func observe(_ event: ObservedInput, repeatKey: Bool = false, delta: Double = 0) -> InputArbiter.Decision {
        guard !event.isOurs else { return .ignore }
        lastPhysical = event.time
        if event.keyCode == 53 {
            if event.kind == .keyUp { escapeDown = false }
            if event.kind == .keyDown {
                guard !repeatKey, !escapeDown else { return .ignore }
                escapeDown = true
            }
        }
        let busy = !surrendered && !passive
        var decision = arbiter.observe(event,agentBusy:busy)
        if busy && event.kind == .mouseMove {
            quietUntil = event.time + 0.25
            var distance = delta
            if let x=event.x, let y=event.y, let p=pointer {
                distance = max(distance, hypot(x-p.x,y-p.y))
            }
            if holding || distance >= 6 { decision = .interrupt }
        }
        if decision != .ignore { revoke() }
        return decision
    }

    func permits(_ rev:Int?, now:Double) -> Bool {
        !surrendered && !passive && !failed && (rev == nil || rev == revision) && now >= quietUntil
    }
}

final class InputOwnership: @unchecked Sendable {
    // Bound at RPC entry, not when a suspended continuation wakes up.
    @TaskLocal static var commandRevision: Int?
    private let lock = NSLock()
    private var fence = InputFence()
    func pauseForHost(physical:Bool) {
        lock.withLock { fence.pauseForHost(physical:physical) }
    }
    var waitingForInput:Bool {
        lock.withLock { healthy() && fence.hostPaused && !fence.failed && !fence.passive &&
            (fence.hostWaiting(at:Self.now) || !clear()) }
    }
    private var tap: CFMachPort?
    private let interrupt: @MainActor (Bool) -> Void
    private var down = Set<UInt16>()
    private var buttons = Set<Int>()
    private let modifiers: CGEventFlags = [.maskShift,.maskControl,.maskCommand,.maskAlternate]
    static var now:Double { ProcessInfo.processInfo.systemUptime }

    init(interrupt: @escaping @MainActor (Bool) -> Void) {
        self.interrupt = interrupt
    }

    var revision: Int { lock.withLock { fence.revision } }
    var surrendered: Bool { lock.withLock { fence.surrendered } }
    func revoke() { lock.withLock { fence.revoke() } }
    func passive(_ value:Bool) { lock.withLock { fence.passive = value } }

    private func healthy() -> Bool {
        guard let tap else {return false}
        return CFMachPortIsValid(tap) && CGEvent.tapIsEnabled(tap:tap)
    }

    private func physicalHold() -> Bool {
        !down.isEmpty || !buttons.isEmpty ||
        !CGEventSource.flagsState(.hidSystemState).intersection(modifiers).isEmpty ||
        (0...4).contains { CGEventSource.buttonState(.hidSystemState,button:CGMouseButton(rawValue:UInt32($0))!) }
    }

    private func clear() -> Bool {
        !physicalHold() && !(0..<128).contains { CGEventSource.keyState(.hidSystemState,key:CGKeyCode($0)) }
    }

    var canTeach: Bool {
        lock.withLock { fence.surrendered && !fence.failed && !fence.holding && healthy() && clear() }
    }

    var inMotion:Bool { lock.withLock { !fence.surrendered && Self.now<fence.quietUntil } }

    func resumeAfterPhysicalInput() -> Bool {
        lock.withLock {
            guard !fence.hostPaused, !fence.passive, fence.settled(at:Self.now) else {return false}
            return fence.resume(clear:healthy() && clear())
        }
    }

    func resume(fromHost:Bool = false) -> Bool {
        lock.withLock {
            guard !fromHost || (fence.hostPaused && !fence.passive && fence.settled(at:Self.now)) else {return false}
            return fence.resume(clear:healthy() && clear())
        }
    }

    func check(initial:Bool = false) throws {
        try Task.checkCancellation()
        try lock.withLock {
            guard healthy(), !fence.failed else {throw Failure("接管监听已失效，请停止任务")}
            guard fence.permits(Self.commandRevision,now:Self.now) else {
                throw Failure(fence.surrendered ? "用户已接管，请重新观察" :
                    fence.passive ? "请先结束示范或确认" : "鼠标移动或控制版本变化，请重新观察")
            }
            guard !physicalHold(), !initial || clear() else {throw Failure("请先松开正在按住的键鼠")}
        }
    }

    // Serialize *only* the final nonblocking post with the input tap.
    // Cleanup bypasses revocation, but never releases a physical hold.
    func dispatch(releasing:Bool, key:UInt16?, button:Int?, holding:Bool, point:CGPoint?,
                  post:() -> Void) throws {
        try lock.withLock {
            if releasing {
                if let key, down.contains(key) || CGEventSource.keyState(.hidSystemState,key:key) {
                    fence.revoke(failed:true)
                    throw Failure("按键归属冲突，请松开并核对键盘状态")
                }
                if let button, buttons.contains(button) || CGEventSource.buttonState(.hidSystemState,button:CGMouseButton(rawValue:UInt32(button))!) {
                    fence.revoke(failed:true)
                    throw Failure("鼠标归属冲突，请松开并核对鼠标状态")
                }
            } else {
                try Task.checkCancellation()
                guard healthy(), fence.permits(Self.commandRevision,now:Self.now), !physicalHold()
                else {throw Failure("控制权已变化，请重新观察")}
            }
            post()
            fence.posted(holding:holding,at:point)
        }
    }

    private func handle(_ type:CGEventType, _ e:CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            lock.withLock { fence.revoke(failed:true) }
            Task { @MainActor in self.interrupt(true) }
            return
        }
        // A foreign process can use the same public tag. It cannot gain control.
        if e.getIntegerValueField(.eventSourceUserData) == eventTag &&
           e.getIntegerValueField(.eventSourceUnixProcessID) == Int64(getpid()) { return }
        let kind:ObservedInput.Kind
        switch type {
        case .keyDown: kind = .keyDown
        case .keyUp: kind = .keyUp
        case .flagsChanged: kind = .flagsChanged
        case .leftMouseDown,.rightMouseDown,.otherMouseDown: kind = .mouseDown
        case .leftMouseUp,.rightMouseUp,.otherMouseUp: kind = .mouseUp
        case .leftMouseDragged,.rightMouseDragged,.otherMouseDragged: kind = .mouseDrag
        case .mouseMoved: kind = .mouseMove
        case .scrollWheel: kind = .scroll
        default: return
        }
        let key = UInt16(truncatingIfNeeded:e.getIntegerValueField(.keyboardEventKeycode))
        let button = Int(e.getIntegerValueField(.mouseEventButtonNumber))
        let flags = e.flags.intersection(modifiers)
        let event = ObservedInput(kind:kind,keyCode:key == 53 ? key : nil,time:Self.now,
                                  x:e.location.x,y:e.location.y,flags:flags.rawValue)
        let decision = lock.withLock {
            // Retain only current holds. No text, history or persisted key codes.
            switch kind {
            case .mouseDown: buttons.insert(button)
            case .mouseUp: buttons.remove(button)
            case .keyDown: down.insert(key)
            case .keyUp: down.remove(key)
            case .flagsChanged:
                if CGEventSource.keyState(.hidSystemState,key:key) {down.insert(key)}
                else {down.remove(key)}
            default: break
            }
            return fence.observe(event,repeatKey:e.getIntegerValueField(.keyboardEventAutorepeat) != 0,
                delta:hypot(e.getDoubleValueField(.mouseEventDeltaX),e.getDoubleValueField(.mouseEventDeltaY)))
        }
        if decision != .ignore {
            Task { @MainActor in self.interrupt(decision == .killAll) }
        }
    }

    func start(waitForIdle:Bool = false) throws {
        let types:[CGEventType] = [.keyDown,.keyUp,.flagsChanged,.mouseMoved,.scrollWheel,
            .leftMouseDown,.rightMouseDown,.otherMouseDown,.leftMouseUp,.rightMouseUp,.otherMouseUp,
            .leftMouseDragged,.rightMouseDragged,.otherMouseDragged]
        let mask = types.reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
        guard let port = CGEvent.tapCreate(tap:.cgSessionEventTap,place:.headInsertEventTap,options:.listenOnly,
            eventsOfInterest:mask,callback:{ _, type, event, context in
                if let context { Unmanaged<InputOwnership>.fromOpaque(context).takeUnretainedValue().handle(type,event) }
                return Unmanaged.passUnretained(event)
            },userInfo:Unmanaged.passUnretained(self).toOpaque()),
            let source = CFMachPortCreateRunLoopSource(nil,port,0) else {
            throw Failure("无法监听人工接管，请检查辅助功能与输入监控权限")
        }
        tap = port
        let ready = DispatchSemaphore(value:0)
        Thread.detachNewThread { [self] in
            let loop = CFRunLoopGetCurrent()
            CFRunLoopAddSource(loop,source,.commonModes)
            CGEvent.tapEnable(tap:port,enable:true)
            ready.signal()
            while CFMachPortIsValid(port) { CFRunLoopRunInMode(.defaultMode,0.5,false) }
            withExtendedLifetime(self) {}
        }
        guard ready.wait(timeout:.now()+1) == .success else { stop(); throw Failure("接管监听未就绪") }
        // A user may already be typing when a fresh observation starts.
        // Keep the tap installed so key-up and the quiet interval are seen.
        if waitForIdle, lock.withLock({
            guard healthy(), !fence.failed, !fence.passive else {return false}
            if fence.surrendered || !clear() || Self.now < fence.quietUntil {
                fence.revoke()
                return true
            }
            return false
        }) {return}
        do { try check(initial:true) } catch { stop(); throw error }
    }

    func stop() {
        revoke()
        if let tap { CFMachPortInvalidate(tap) }
    }
}
