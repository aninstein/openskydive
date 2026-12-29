import AppKit
import Carbon.HIToolbox

let eventTag: Int64 = 0x5350414345
// Physical shortcuts follow the macOS ANSI layout. Text uses Unicode events.
let keys: [String: CGKeyCode] = [
    "a": CGKeyCode(kVK_ANSI_A), "b": CGKeyCode(kVK_ANSI_B), "c": CGKeyCode(kVK_ANSI_C),
    "d": CGKeyCode(kVK_ANSI_D), "e": CGKeyCode(kVK_ANSI_E), "f": CGKeyCode(kVK_ANSI_F),
    "g": CGKeyCode(kVK_ANSI_G), "h": CGKeyCode(kVK_ANSI_H), "i": CGKeyCode(kVK_ANSI_I),
    "j": CGKeyCode(kVK_ANSI_J), "k": CGKeyCode(kVK_ANSI_K), "l": CGKeyCode(kVK_ANSI_L),
    "m": CGKeyCode(kVK_ANSI_M), "n": CGKeyCode(kVK_ANSI_N), "o": CGKeyCode(kVK_ANSI_O),
    "p": CGKeyCode(kVK_ANSI_P), "q": CGKeyCode(kVK_ANSI_Q), "r": CGKeyCode(kVK_ANSI_R),
    "s": CGKeyCode(kVK_ANSI_S), "t": CGKeyCode(kVK_ANSI_T), "u": CGKeyCode(kVK_ANSI_U),
    "v": CGKeyCode(kVK_ANSI_V), "w": CGKeyCode(kVK_ANSI_W), "x": CGKeyCode(kVK_ANSI_X),
    "y": CGKeyCode(kVK_ANSI_Y), "z": CGKeyCode(kVK_ANSI_Z), "0": CGKeyCode(kVK_ANSI_0),
    "1": CGKeyCode(kVK_ANSI_1), "2": CGKeyCode(kVK_ANSI_2), "3": CGKeyCode(kVK_ANSI_3),
    "4": CGKeyCode(kVK_ANSI_4), "5": CGKeyCode(kVK_ANSI_5), "6": CGKeyCode(kVK_ANSI_6),
    "7": CGKeyCode(kVK_ANSI_7), "8": CGKeyCode(kVK_ANSI_8), "9": CGKeyCode(kVK_ANSI_9),
    "=": CGKeyCode(kVK_ANSI_Equal), "-": CGKeyCode(kVK_ANSI_Minus), "[": CGKeyCode(kVK_ANSI_LeftBracket),
    "]": CGKeyCode(kVK_ANSI_RightBracket), "'": CGKeyCode(kVK_ANSI_Quote), ";": CGKeyCode(kVK_ANSI_Semicolon),
    "\\": CGKeyCode(kVK_ANSI_Backslash), ",": CGKeyCode(kVK_ANSI_Comma), "/": CGKeyCode(kVK_ANSI_Slash),
    ".": CGKeyCode(kVK_ANSI_Period), "`": CGKeyCode(kVK_ANSI_Grave), "enter": CGKeyCode(kVK_Return),
    "tab": CGKeyCode(kVK_Tab), "space": CGKeyCode(kVK_Space), "backspace": CGKeyCode(kVK_Delete),
    "delete": CGKeyCode(kVK_ForwardDelete), "esc": CGKeyCode(kVK_Escape), "home": CGKeyCode(kVK_Home),
    "end": CGKeyCode(kVK_End), "pageup": CGKeyCode(kVK_PageUp), "pagedown": CGKeyCode(kVK_PageDown),
    "left": CGKeyCode(kVK_LeftArrow), "right": CGKeyCode(kVK_RightArrow), "down": CGKeyCode(kVK_DownArrow),
    "up": CGKeyCode(kVK_UpArrow),
]

struct Action: Decodable {
    let kind: String
    let x, y, toX, toY, dx, dy, ms: Int?
    let text, key: String?
    let tool: MarkTool?
    let modifiers: [String]?
    let repeats: Int?
    let command: String?
    struct Chord:Decodable { let key:String; let modifiers:[String] }
    let then:Chord?

    var summary: String {
        switch kind {
        case "open": return "打开应用 " + (text ?? "")
        case "type": return "正在输入"
        case "key": return "正在按键"
        case "scroll": return "滚动 \(dy ?? 0)"
        case "wait": return "等待 \(ms ?? 0) ms"
        case "drag": return "拖动 (\(x ?? 0),\(y ?? 0)) → (\(toX ?? 0),\(toY ?? 0))"
        default: return "\(kind) (\(x ?? 0),\(y ?? 0)) \(text ?? "")"
        }
    }

    func position(_ display: Display) throws -> CGPoint { try display.global(x ?? -1, y ?? -1) }

    func validate(_ display: Display, control: Bool) throws {
        guard control || ["mark", "wait"].contains(kind) else { throw Failure("仅指引模式禁止输入") }
        let mods = modifiers ?? []
        guard mods.allSatisfy({modifierKeys[$0] != nil}), Set(mods).count == mods.count,
              mods.isEmpty || ["key","click","doubleClick","rightClick","drag"].contains(kind),
              repeats == nil || (kind=="key" && key=="tab" && mods.contains("cmd") && (1...8).contains(repeats!)),
              command == nil || (kind=="key" && then == nil && repeats == nil)
        else {throw Failure("无效的组合手势")}
        if let then {
            guard kind=="key", repeats == nil, !mods.isEmpty, !then.modifiers.isEmpty,
                  keys[then.key] != nil, Set(then.modifiers).count==then.modifiers.count,
                  then.modifiers.allSatisfy({modifierKeys[$0] != nil}),
                  !["q","enter","delete","backspace","tab"].contains(then.key),
                  key != "tab" else {throw Failure("无效的连续按键")}
        }
        switch kind {
        case "move","click","doubleClick","rightClick","mark","scroll","drag":
            _ = try position(display)
            if kind == "drag" { _ = try display.global(toX ?? -1, toY ?? -1) }
            if kind == "scroll", (dx == nil && dy == nil) || !(-2000...2000).contains(dx ?? 0) || !(-2000...2000).contains(dy ?? 0) { throw Failure("滚动距离不合法") }
        case "open":
            guard let text, text.range(of: #"^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$"#, options: .regularExpression) != nil
            else { throw Failure("请用应用 Bundle ID 指定目标") }
        case "type":
            guard let text, !text.isEmpty, text.utf16.count <= 2000,
                  !text.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) && $0 != "\n" })
            else { throw Failure("请提供 1–2000 个 UTF-16 单元的普通文本") }
        case "key":
            guard let key, keys[key] != nil, (modifiers ?? []).allSatisfy({ ["cmd","shift","ctrl","alt"].contains($0) })
            else { throw Failure("未知按键或修饰键") }
        case "wait":
            guard (0...2000).contains(ms ?? -1) else { throw Failure("等待应为 0–2000 毫秒") }
        default: throw Failure("未知动作")
        }
    }
}

private let modifierKeys:[String:(CGKeyCode,CGEventFlags)] = [
    "cmd": (55,.maskCommand), "shift": (56,.maskShift), "ctrl": (59,.maskControl), "alt": (58,.maskAlternate)
]
@MainActor private func gesture(_ mods:[String],key:String?,button:String?,repeats:Int=1,
                                display:Display,bar:Controls,avoid:[CGRect],
                                verify:() throws -> Void, pointer:() async throws -> Void) async throws {
    let generation=bar.generation
    let deadline=ProcessInfo.processInfo.systemUptime+3
    let feedback=bar.keyFeedback
    let show = !mods.isEmpty || ["tab","esc","enter","up","down","left","right"].contains(key ?? "")
    func check() throws {
        try Task.checkCancellation()
        guard !bar.paused, !bar.hidden, bar.feedback==nil, generation==bar.generation,
              ProcessInfo.processInfo.systemUptime < deadline else {throw Failure("组合操作已中断")}
        try InputDispatch.owner?.check()
        try verify()
    }
    try check()
    guard InputDispatch.count == 0, NSEvent.pressedMouseButtons == 0,
          CGEventSource.flagsState(.hidSystemState).intersection([.maskCommand,.maskControl,.maskAlternate,.maskShift]).isEmpty
    else {throw Failure("用户正在操作键鼠，请重新观察")}
    var complete=false
    defer {
        InputDispatch.cleanup()
        if !complete {feedback.clear()}
        else if show {feedback.finish()}
    }
    if show {
        var label=key ?? button ?? ""
        if let key,let code=keys[key],key.count==1,
           let actual=NavigationKey.characterCodes().first(where:{$0.value==Int(code)})?.key {label=actual}
        feedback.begin(mods + [label],display:display,avoid:avoid+[bar.panel.frame])
    }
    else { feedback.clear() }
    try check()
    for (i,mod) in mods.enumerated() {
        let (code,flag)=modifierKeys[mod]!
        try InputDispatch.push(code,modifier:flag)
        feedback.set(i,true)
        try await Task.sleep(for:.milliseconds(32))
        try check()
    }
    if let key {
        for n in 0..<repeats {
            if n>0 {try await Task.sleep(for:.milliseconds(100));try check()}
            try InputDispatch.push(keys[key]!)
            feedback.set(mods.count,true)
            if show {try await Task.sleep(for:.milliseconds(65))}
            try InputDispatch.release()
            feedback.set(mods.count,false)
        }
    } else {try await pointer()}
    while InputDispatch.count > 0 {
        try InputDispatch.release()
        feedback.set(InputDispatch.count,false)
        if InputDispatch.count > 0 {try await Task.sleep(for:.milliseconds(20))}
    }
    complete=true
}

@MainActor
func perform(_ action: Action, _ display: Display, _ bar: Controls, target: ObservedControl?, motorPath:[CGPoint]? = nil, verify: () throws -> Void, pressControl: () throws -> Bool, beforePress: () throws -> Void) async throws {
    try await bar.check()
    try verify()
    if !["wait","mark"].contains(action.kind) { try InputDispatch.owner?.check(initial:true) }
    defer { InputDispatch.cleanup() }
    let phase:TaskPhase
    switch action.kind {
    case "click","rightClick","doubleClick": phase = .click
    case "drag": phase = .drag
    case "scroll": phase = .scroll
    case "move": phase = .track
    case "type","key": phase = .input
    case "open": phase = .open
    case "mark": phase = .mark
    default: phase = .execute
    }
    bar.activityLink?.update(phase)
    bar.show(action.summary)
    let delay = bar.delay
    let size=target.map {CGSize(width:$0.snapshot.frame[2],height:$0.snapshot.frame[3])} ?? CGSize(width:68,height:32)
    // Keep the lesson cue through its actual click, then clear it before
    // observing the next page. Never use the overlay as a hit target.
    let preview=bar.demoPoint
    defer { if preview != nil {bar.clearAnnotation()} }
    if preview == nil { bar.clearAnnotation() }
    switch action.kind {
    case "open":
        let bundle = action.text!
        let name=AppNavigation.installed(bundle)?.deletingPathExtension().lastPathComponent ?? ""
        let result=try await AppNavigation.launch(bundle,name:name,panel:bar)
        guard result["status"] as? String=="opened" else {throw Failure("未验证目标应用窗口")}
    case "wait":
        var left=action.ms!
        while left>0 {
            let chunk=min(left,50)
            try await Task.sleep(for:.milliseconds(chunk))
            try await bar.check()
            left-=chunk
        }
    case "key":
        let avoid=target.flatMap {elementRect($0.node)}.map { r in
            [CGRect(x:r.minX,y:CGDisplayBounds(CGMainDisplayID()).height-r.maxY,width:r.width,height:r.height)]
        } ?? []
        try await gesture(action.modifiers ?? [],key:action.key,button:nil,repeats:action.repeats ?? 1,
                          display:display,bar:bar,avoid:avoid,verify:verify,pointer:{})
        if let then=action.then {
            try await Task.sleep(for:.milliseconds(80))
            try await gesture(then.modifiers,key:then.key,button:nil,display:display,bar:bar,avoid:avoid,verify:verify,pointer:{})
        }
    case "type":
        // Never use the user's clipboard. Keep surrogate pairs within one event.
        var units = [UniChar]()
        for scalar in action.text!.unicodeScalars {
            // Browsers can drop long unicode payloads delivered in one key event.
            if units.count + scalar.utf16.count > 6 {
                try keyboard(0, units: units)
                units.removeAll()
                try await Task.sleep(for: .milliseconds(56))
                try await bar.check()
                try verify()
            }
            units.append(contentsOf: scalar.utf16)
        }
        if !units.isEmpty { try keyboard(0, units: units) }
    default:
        let p = try action.position(display)
        if action.kind == "mark" {
            bar.moveAside(p)
            let tool=action.tool ?? .highlight
            let text=action.text?.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
            bar.pointer.hide()
            bar.illustrate(p,tool:tool,size:size,label:text.isEmpty ? "目标位置" : text,seconds:4)
            if tool == .pointer || tool == .highlight { _=bar.pointer.fly(to:p,hold:3.4) }
            return
        }
        bar.moveAside(p)
        guard !bar.covers(p) else { throw Failure("目标被控制条遮挡，请拖开控制条后重新观察") }
        // An ordinary action uses only the agent cursor. Coaching owns
        // its annotation and has already flown to the demonstrated point.
        if preview != p && motorPath == nil {
            let duration=bar.pointer.fly(to:p,speed:delay<60 ? 0.5 : delay>160 ? 1.35 : 1,hold:0.5)
            if duration>0 {try await Task.sleep(for:.seconds(duration))}
        }
        try await bar.check()
        try verify()
        try beforePress()
        if action.kind=="click", (action.modifiers ?? []).isEmpty, try pressControl() {
            bar.pointer.press()
            try await Task.sleep(for:.milliseconds(delay))
            return
        }
        // Hover, dragging, scrolling and pixel-only targets still need a
        // physical pointer. Only move it once the virtual cursor arrives.
        let mods=action.modifiers ?? []
        let generation=bar.generation
        let deadline=InputOwnership.now+3
        func checkDeadline() throws {
            try Task.checkCancellation()
            guard InputOwnership.now < deadline else {throw Failure("手势超时，请核对现场")}
        }
        func physical() async throws {
            try checkDeadline()
            if let path = motorPath {
                // Use the model's trajectory directly, without a second cursor animation.
                for point in path {
                    try checkDeadline()
                    guard !bar.paused, generation==bar.generation,bar.feedback==nil,
                          !bar.covers(point) else {throw Failure("轨迹已变化")}
                    try InputDispatch.owner?.check()
                    try InputDispatch.mouse(.mouseMoved,point)
                    try await Task.sleep(for:.milliseconds(22))
                }
            } else {
                try InputDispatch.mouse(.mouseMoved,p)
                try await Task.sleep(for:.milliseconds(45))
            }
            guard !bar.paused, generation==bar.generation,bar.feedback==nil else {throw Failure("手势已中止")}
            try verify()
            try beforePress()
            try checkDeadline()
            switch action.kind {
            case "move": break
            case "scroll":
                try InputDispatch.single(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                             wheel1: Int32(-(action.dy ?? 0)), wheel2: Int32(-(action.dx ?? 0)), wheel3: 0))
            case "drag":
                let end = try display.global(action.toX!, action.toY!)
                guard !bar.covers(end) else { throw Failure("拖动终点被控制条遮挡") }
                bar.pointer.press()
                bar.keyFeedback.set(mods.count,true)
                try InputDispatch.mouse(.leftMouseDown,p)
                bar.pointer.beginDrag(at:p)
                defer {
                    if InputDispatch.pressed {try? InputDispatch.release(cancelled:true)}
                    bar.keyFeedback.set(mods.count,false)
                    bar.pointer.endDrag()
                }
                for i in 1...24 {
                    try await Task.sleep(for: .milliseconds(8 + delay / 24))
                    if bar.paused || bar.feedback != nil || generation != bar.generation { throw Failure("拖动中断") }
                    try verify()
                    try checkDeadline()
                    let t = CGFloat(i) / 24
                    let next = CGPoint(x: p.x+(end.x-p.x)*t, y: p.y+(end.y-p.y)*t)
                    try InputDispatch.mouse(.leftMouseDragged,next)
                    bar.pointer.drag(to:next)
                }
                try InputDispatch.release()
            default:
                let right = action.kind == "rightClick"
                for n in 1...(action.kind == "doubleClick" ? 2 : 1) {
                    try checkDeadline()
                    bar.pointer.press()
                    if !mods.isEmpty {bar.keyFeedback.set(mods.count,true)}
                    try InputDispatch.mouse(right ? .rightMouseDown : .leftMouseDown,p,right:right,count:n)
                    if !mods.isEmpty {try? await Task.sleep(for:.milliseconds(60))}
                    try InputDispatch.release()
                    if !mods.isEmpty {bar.keyFeedback.set(mods.count,false)}
                    if n==1 && action.kind=="doubleClick" {
                        try await Task.sleep(for:.milliseconds(45))
                        try Task.checkCancellation()
                        guard !bar.paused, generation==bar.generation else {throw Failure("手势已中止")}
                        try verify()
                        try beforePress()
                    }
                }
            }
        }
        if mods.isEmpty {bar.keyFeedback.clear();try await physical()}
        else {
            let avoid=CGRect(x:p.x-48,y:CGDisplayBounds(CGMainDisplayID()).height-p.y-48,width:96,height:96)
            try await gesture(mods,key:nil,button:action.kind=="rightClick" ? "右键" : "左键",
                              display:display,bar:bar,avoid:[avoid],verify:verify,pointer:physical)
        }
    }
    try await Task.sleep(for: .milliseconds(delay))
}
