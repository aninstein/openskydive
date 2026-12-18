import AppKit
import Carbon.HIToolbox

let eventTag: Int64 = 0x5350414345
// Physical shortcuts follow the macOS ANSI layout. Text uses Unicode events.
private let keys: [String: CGKeyCode] = [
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
    let x, y, toX, toY, dy, ms: Int?
    let text, key: String?
    let tool: MarkTool?
    let modifiers: [String]?

    var summary: String {
        switch kind {
        case "open": return "打开应用 " + (text ?? "")
        case "type": return "输入「\(text ?? "")」"
        case "key": return ((modifiers ?? []) + [key ?? ""]).joined(separator: "+")
        case "scroll": return "滚动 \(dy ?? 0)"
        case "wait": return "等待 \(ms ?? 0) ms"
        case "drag": return "拖动 (\(x ?? 0),\(y ?? 0)) → (\(toX ?? 0),\(toY ?? 0))"
        default: return "\(kind) (\(x ?? 0),\(y ?? 0)) \(text ?? "")"
        }
    }

    func position(_ display: Display) throws -> CGPoint { try display.global(x ?? -1, y ?? -1) }

    func validate(_ display: Display, control: Bool) throws {
        guard control || ["mark", "wait"].contains(kind) else { throw Failure("仅指引模式禁止输入") }
        switch kind {
        case "move","click","doubleClick","rightClick","mark","scroll","drag":
            _ = try position(display)
            if kind == "drag" { _ = try display.global(toX ?? -1, toY ?? -1) }
            if kind == "scroll", !(-2000...2000).contains(dy ?? 2001) { throw Failure("滚动距离不合法") }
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

private func post(_ event: CGEvent?) {
    event?.setIntegerValueField(.eventSourceUserData, value: eventTag)
    event?.post(tap: .cghidEventTap)
}

private func mouse(_ type: CGEventType, _ point: CGPoint, right: Bool = false, count: Int = 1) {
    let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point,
                        mouseButton: right ? .right : .left)
    event?.setIntegerValueField(.mouseEventClickState, value: Int64(count))
    post(event)
}

private var dragging: CGPoint?
func terminateHelper() -> Never {
    if let point = dragging { mouse(.leftMouseUp, point) }
    exit(0)
}

private func keyboard(_ code: CGKeyCode, flags: CGEventFlags = [], units: [UniChar] = []) {
    for down in [true, false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
        event?.flags = flags
        if !units.isEmpty { event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units) }
        post(event)
    }
}

@MainActor
func perform(_ action: Action, _ display: Display, _ bar: Controls, target: ObservedControl?, verify: () throws -> Void, pressControl: () throws -> Bool, beforePress: () throws -> Void) async throws {
    try await bar.check()
    try verify()
    bar.show(action.summary)
    let delay = bar.delay
    let size=target.map {CGSize(width:$0.snapshot.frame[2],height:$0.snapshot.frame[3])} ?? CGSize(width:68,height:32)
    // Keep the lesson cue through its actual click, then clear it before
    // observing the next page. Never use the overlay as a hit target.
    let preview=bar.demoPoint
    defer { if preview != nil {bar.clearAnnotation()} }
    if preview == nil { bar.clearAnnotation() }
    if action.kind=="type", preview == nil, let target,
       let point=try? display.global(target.at[0],target.at[1]) {
        bar.illustrate(point,tool:.arrow,size:size,label:"在这里输入",seconds:1.1)
    }
    switch action.kind {
    case "open":
        let bundle = action.text!
        let app: NSRunningApplication
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) {
            let config = NSWorkspace.OpenConfiguration()
            config.activates = true
            app = try await NSWorkspace.shared.openApplication(at:url, configuration:config)
        } else {
            // Launch Services can lack an entry for an already running, unregistered app.
            let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
                .filter { !$0.isTerminated && $0.activationPolicy == .regular }
            guard running.count == 1, let target = running.first else { throw Failure("找不到指定应用") }
            app = target
        }
        try await bar.check()
        if !app.isActive {_ = app.activate(options:[.activateAllWindows])}
        for _ in 0..<40 {
            try await bar.check()
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier {break}
            try await Task.sleep(for:.milliseconds(100))
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier else {
            throw Failure("目标应用没有到达前台")
        }
        try await Task.sleep(for:.milliseconds(360))
    case "wait":
        var left=action.ms!
        while left>0 {
            let chunk=min(left,50)
            try await Task.sleep(for:.milliseconds(chunk))
            try await bar.check()
            left-=chunk
        }
    case "key":
        var flags = CGEventFlags()
        for modifier in action.modifiers ?? [] {
            switch modifier {
            case "cmd": flags.insert(.maskCommand)
            case "shift": flags.insert(.maskShift)
            case "ctrl": flags.insert(.maskControl)
            default: flags.insert(.maskAlternate)
            }
        }
        keyboard(keys[action.key!]!, flags: flags)
    case "type":
        // Never use the user's clipboard. Keep surrogate pairs within one event.
        var units = [UniChar]()
        for scalar in action.text!.unicodeScalars {
            // Browsers can drop long unicode payloads delivered in one key event.
            if units.count + scalar.utf16.count > 6 {
                keyboard(0, units: units)
                units.removeAll()
                try await Task.sleep(for: .milliseconds(56))
                try await bar.check()
                try verify()
            }
            units.append(contentsOf: scalar.utf16)
        }
        if !units.isEmpty { keyboard(0, units: units) }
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
        if preview != p && ["click","doubleClick","rightClick"].contains(action.kind) {
            let field=["AXTextField","AXTextArea","AXSearchField","AXComboBox"].contains(target?.snapshot.role ?? "")
            let label=action.kind=="doubleClick" ? "双击这里" : action.kind=="rightClick" ? "右键点击" : field ? "在这里输入" : "点击这里"
            bar.illustrate(p,tool:field ? .arrow : .ring,size:size,label:label,seconds:1.1)
        }
        let duration=bar.pointer.fly(to:p,speed:delay<60 ? 0.5 : delay>160 ? 1.35 : 1)
        try await Task.sleep(for:.seconds(duration))
        try await bar.check()
        try verify()
        try beforePress()
        if action.kind=="click", try pressControl() {
            bar.pointer.press()
            try await Task.sleep(for:.milliseconds(delay))
            return
        }
        // Hover, dragging, scrolling and pixel-only targets still need a
        // physical pointer. Only move it once the virtual cursor arrives.
        mouse(.mouseMoved,p)
        try await Task.sleep(for:.milliseconds(45))
        try await bar.check()
        try verify()
        try beforePress()
        switch action.kind {
        case "move": break
        case "scroll":
            post(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
                         wheel1: Int32(-action.dy!), wheel2: 0, wheel3: 0))
        case "drag":
            let end = try display.global(action.toX!, action.toY!)
            guard !bar.covers(end) else { throw Failure("拖动终点被控制条遮挡") }
            bar.pointer.press()
            dragging = p
            mouse(.leftMouseDown, p)
            defer { mouse(.leftMouseUp, dragging ?? p); dragging = nil }
            for i in 1...24 {
                try await Task.sleep(for: .milliseconds(8 + delay / 24))
                if bar.paused || bar.feedback != nil { throw Failure("拖动中断") }
                try verify()
                let t = CGFloat(i) / 24
                let next = CGPoint(x: p.x+(end.x-p.x)*t, y: p.y+(end.y-p.y)*t)
                bar.pointer.drag(to:next)
                dragging = next
                mouse(.leftMouseDragged, next)
            }
        default:
            let right = action.kind == "rightClick"
            for n in 1...(action.kind == "doubleClick" ? 2 : 1) {
                bar.pointer.press()
                mouse(right ? .rightMouseDown : .leftMouseDown, p, right: right, count: n)
                mouse(right ? .rightMouseUp : .leftMouseUp, p, right: right, count: n)
            }
        }
    }
    try await Task.sleep(for: .milliseconds(delay))
}
