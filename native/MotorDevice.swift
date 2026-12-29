// Mac input adapter for the upstream ChunkExecutor. ANSI map and modifier
// mapping adapted from Approximate Labs 2f2d22d, EventInjector.swift.
// This target uses its existing ownership tap, display transform and cursor.
import AppKit

@MainActor final class MotorDevice: InputDevice {
    let display: Display
    weak var panel: Controls?
    var position: (x:Int,y:Int)
    var failure: Error?
    var flags: CGEventFlags = []
    var pressed: CGMouseButton?
    var previous: (String,CGPoint,TimeInterval,Int)?
    var targetPID:pid_t?
    var validate: (() throws -> Void)?
    init(_ display: Display, panel: Controls?, origin:[Int]) {
        self.display=display; self.panel=panel; position=(origin[0],origin[1])
    }
    func screenSize() -> (width:Int,height:Int) { (display.width,display.height) }
    func cursorPosition() -> (x:Int,y:Int) { position }
    func check() throws {
        if let failure { throw failure }
        try validate?()
        try InputDispatch.owner?.check()
    }
    func attempt(releasing:Bool=false,_ send:() throws -> Void) {
        do {
            try check()
            if !releasing,let targetPID,NSWorkspace.shared.frontmostApplication?.processIdentifier != targetPID {
                throw Failure("前台应用已变化")
            }
            try send()
        } catch { failure=error }
    }
    func moveTo(x:Int,y:Int) {
        attempt {
            let p=try display.global(x,y)
            let type:CGEventType = pressed == nil ? .mouseMoved : pressed == .left ? .leftMouseDragged :
                pressed == .right ? .rightMouseDragged : .otherMouseDragged
            guard let e=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:p,mouseButton:pressed ?? .left)
                else { throw Failure("无法生成指针事件") }
            e.flags=flags
            try InputDispatch.single(e)
            position=(x,y)
            panel?.pointer.track(to:p)
        }
    }
    func button(_ name:String,down:Bool) {
        attempt(releasing:!down) {
            let b:CGMouseButton = name=="LMB" ? .left : name=="RMB" ? .right : .center
            let p=try display.global(position.x,position.y)
            if !down {
                try InputDispatch.motorUp(button:Int(b.rawValue),flags:flags,point:p)
                pressed=nil; panel?.pointer.endDrag()
                return
            }
            guard pressed==nil else {throw Failure("同时按下多个鼠标键")}
            let t=ProcessInfo.processInfo.systemUptime
            var count=1
            if let (last,at,time,n)=previous,last==name,t-time<=0.5,abs(p.x-at.x)<=4,abs(p.y-at.y)<=4 {count=min(3,n+1)}
            previous=(name,p,t,count)
            panel?.moveAside(p)
            try InputDispatch.motorDown(button:b,at:p,flags:flags,count:count)
            pressed=b
            panel?.pointer.track(to:p); panel?.pointer.press(); panel?.pointer.beginDrag(at:p)
        }
    }
    static func mapped(_ name:String)->String { name=="ctrl" || name=="ctrlright" ? "cmd" : name }
    static func validatePlan(_ plan:ChunkPlan) throws {
        guard [plan.keys.count,plan.dx.count,plan.dy.count,plan.wheel.count,plan.pressBefore.count].allSatisfy({$0==6}),
              (plan.dx+plan.dy).allSatisfy({(-100000...100000).contains($0)}),
              plan.wheel.allSatisfy({(-120...120).contains($0)}),
              plan.keys.allSatisfy({keys in keys.count<=12 && keys.intersection(mouseButtons).count<=1 &&
                  keys.allSatisfy({ mouseButtons.contains($0) || keyCodes[mapped($0)] != nil })})
        else {throw Failure("无效的六段鼠键动作")}
    }
    func key(_ name:String,down:Bool) {
        attempt(releasing:!down) {
            let key=Self.mapped(name)
            guard let code=Self.keyCodes[key] else {throw Failure("未知按键")}
            let mod=Self.modifierFlags[key] ?? []
            if down {
                flags.formUnion(mod)
                try InputDispatch.motorKey(code,flags:flags)
                panel?.keyFeedback.begin([key],display:display,avoid:[])
                panel?.keyFeedback.set(0,true)
            } else {
                flags.subtract(mod)
                try InputDispatch.motorUp(key:code,flags:flags)
                panel?.keyFeedback.finish()
            }
        }
    }
    func scroll(clicks:Int) {
        attempt {
            let e=CGEvent(scrollWheelEvent2Source:nil,units:.line,wheelCount:1,wheel1:Int32(clicks*3),wheel2:0,wheel3:0)
            e?.flags=flags; try InputDispatch.single(e)
        }
    }

    private static let modifierFlags: [String: CGEventFlags] = [
        "shift": .maskShift, "shiftright": .maskShift,
        "ctrl": .maskControl, "ctrlright": .maskControl,
        "alt": .maskAlternate, "altright": .maskAlternate,
        "cmd": .maskCommand,
    ]

    // ANSI US virtual key codes.
    private static let keyCodes: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
        "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
        "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43,
        "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50,
        "backspace": 51, "esc": 53, "cmd": 55, "shift": 56, "capslock": 57, "alt": 58,
        "ctrl": 59, "shiftright": 60, "altright": 61, "ctrlright": 62,
        "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100, "f9": 101, "f11": 103,
        "printscreen": 105, "f10": 109, "f12": 111, "insert": 114, "home": 115,
        "pageup": 116, "delete": 117, "f4": 118, "end": 119, "f2": 120, "pagedown": 121,
        "f1": 122, "left": 123, "right": 124, "down": 125, "up": 126,
    ]
}
