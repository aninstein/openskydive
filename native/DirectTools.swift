import AppKit
import Carbon.HIToolbox

// Only a complete address supplied by the user or a fixed search-provider
// URL reaches this path. No simulated typing into an unknown focused field.
@MainActor func openWebPage(_ value:String, browser:String, panel:Controls) async throws -> JSON {
    let failed:JSON = ["status":"open-failed","completed":0]
    guard let target=URL(string:value), ["https","http"].contains(target.scheme),
          target.host?.isEmpty == false, target.user == nil, target.password == nil,
          value.utf8.count<=8192 else { return failed }
    // Opening a URL through the system cannot guarantee a particular window.
    if let route=panel.route,route.layout.tiles.count>1 && (route.locked || route.explicit) {
        return ["status":"display-restricted","completed":0]
    }
    let space=NSWorkspace.shared
    let known=["chrome":"com.google.Chrome","safari":"com.apple.Safari",
               "firefox":"org.mozilla.firefox","edge":"com.microsoft.edgemac"]
    let url=browser=="default" ? space.urlForApplication(toOpen:target) :
        known[browser].flatMap { space.urlForApplication(withBundleIdentifier:$0) }
    guard let url else { return ["status":"app-missing","completed":0] }
    try await panel.check()
    panel.show("正在访问 " + (target.host ?? ""))
    let config=NSWorkspace.OpenConfiguration()
    config.activates=true
    guard let app=try? await space.open([target],withApplicationAt:url,configuration:config) else { return failed }
    let submitted:JSON=["status":"web-submitted","completed":1]
    guard AXIsProcessTrusted() else { return submitted }
    for _ in 0..<16 {
        try await Task.sleep(for:.milliseconds(140))
        try await panel.check()
        if app.isActive, let win=focusedWindow(app.processIdentifier),
           let document=attribute(win,kAXDocumentAttribute) as? String,
           let current=URL(string:document), current.host==target.host, current.scheme==target.scheme,
           current.port==target.port, current.path==target.path, current.query==target.query,
           current.fragment==target.fragment {
            return ["status":"navigated","completed":1]
        }
    }
    return submitted
}

struct SimpleArithmetic {
    let expression, answer:String
    init?(_ text:String) {
        guard let match=text.wholeMatch(of:#/(\d{1,12}(?:\.\d{1,12})?)([+*/-])(\d{1,12}(?:\.\d{1,12})?)(?:([+-])(\d{1,12}(?:\.\d{1,12})?))?/#),
              let left=Decimal(string:String(match.1),locale:Locale(identifier:"en_US_POSIX")),
              let right=Decimal(string:String(match.3),locale:Locale(identifier:"en_US_POSIX")) else { return nil }
        var result:Decimal
        switch match.2 {
        case "+": result=left+right
        case "-": result=left-right
        case "*": result=left*right
        case "/" where right != 0: result=left/right
        default: return nil
        }
        if let op=match.4, let value=match.5 {
            guard let n=Decimal(string:String(value),locale:Locale(identifier:"en_US_POSIX")) else { return nil }
            result = op == "+" ? result+n : result-n
        }
        expression=text
        answer=NSDecimalNumber(decimal:result).stringValue
    }
}

// Numeric keypad events go to the verified Calculator process only. Repeated
// digits are intentional, without relaxing duplicate checks for other tools.
@MainActor func calculateInApp(_ text:String, panel:Controls) async throws -> JSON {
    guard let math=SimpleArithmetic(text) else { return ["status":"blocked","completed":0] }
    let result=try await Routine.application.run(panel,name:"计算器")
    guard result["status"] as? String=="opened" else {return result}
    let value=text+" = "+math.answer
    let fallback:JSON=["status":"calc-local","completed":1,"answer":value+"（本机计算，未核对计算器显示）"]
    guard AXIsProcessTrusted(), let app=NSWorkspace.shared.frontmostApplication,
          app.bundleIdentifier=="com.apple.calculator" else { return fallback }
    let pid=app.processIdentifier
    try await Task.sleep(for:.milliseconds(250))
    guard let win=focusedWindow(pid) else {return fallback}
    let codes:[Character:Int]=["0":kVK_ANSI_Keypad0,"1":kVK_ANSI_Keypad1,"2":kVK_ANSI_Keypad2,
        "3":kVK_ANSI_Keypad3,"4":kVK_ANSI_Keypad4,"5":kVK_ANSI_Keypad5,"6":kVK_ANSI_Keypad6,
        "7":kVK_ANSI_Keypad7,"8":kVK_ANSI_Keypad8,"9":kVK_ANSI_Keypad9,".":kVK_ANSI_KeypadDecimal,
        "*":kVK_ANSI_KeypadMultiply,"/":kVK_ANSI_KeypadDivide,"+":kVK_ANSI_KeypadPlus,
        "-":kVK_ANSI_KeypadMinus,"=":kVK_ANSI_KeypadEnter,"C":kVK_Escape]
    for key in "C"+text+"=" {
        try await panel.check()
        guard panel.route?.current() != false,app.isActive, !app.isTerminated, let current=focusedWindow(pid), CFEqual(win,current),
              !secureInput(pid), let code=codes[key] else { return fallback }
        for down in [true,false] {
            let event=CGEvent(keyboardEventSource:nil,virtualKey:CGKeyCode(code),keyDown:down)
            if key != "C" {event?.flags = .maskNumericPad}
            event?.setIntegerValueField(.eventSourceUserData,value:eventTag)
            event?.postToPid(pid)
        }
        try await Task.sleep(for:.milliseconds(65))
    }
    try await Task.sleep(for:.milliseconds(250))
    try await panel.check()
    guard app.isActive else {return fallback}
    guard let current=focusedWindow(pid), CFEqual(win,current) else { return fallback }
    guard let r=elementRect(win),let tile=DisplayLayout.current().owner(r) else {return fallback}
    let visible=observedControls(win,Display(tile.id))
    for control in visible where ["AXStaticText","AXTextField"].contains(control.snapshot.role) {
        // Calculator labels the display as an edit field. Only its AXValue is numeric.
        if let label=attribute(control.node,kAXValueAttribute) as? String,
           label.replacingOccurrences(of:",",with:"").replacingOccurrences(of:"−",with:"-")==math.answer {
            return ["status":"calculated","completed":1,"answer":value]
        }
    }
    return fallback
}
