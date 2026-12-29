// Only address a newly spawned, isolated CLI float. No global input events.
import AppKit

guard let pid=Int32(CommandLine.arguments[1]),
      let process=NSRunningApplication(processIdentifier:pid),
      process.bundleIdentifier=="io.github.aninstein.openskydive" else {exit(2)}
let app=AXUIElementCreateApplication(pid)
func attribute(_ node:AXUIElement,_ key:String)->AnyObject? {
    var value:AnyObject?
    AXUIElementCopyAttributeValue(node,key as CFString,&value)
    return value
}
func find(_ role:String, label:String="")->AXUIElement? {
    var hits=[AXUIElement]()
    func walk(_ node:AXUIElement,_ depth:Int){
        guard depth<15 else {return}
        if attribute(node,"AXRole") as? String==role,
           ["AXDescription","AXValue","AXTitle"].contains(where:{key in
               guard let text=attribute(node,key) as? String else {return false}
               return text.contains(label)
           }) {hits.append(node)}
        for child in attribute(node,"AXChildren") as? [AXUIElement] ?? [] {walk(child,depth+1)}
    }
    for window in attribute(app,"AXWindows") as? [AXUIElement] ?? [] {walk(window,0)}
    return hits.count==1 ? hits[0]:nil
}
let usingModel=ProcessInfo.processInfo.environment["FLOAT_MODEL_TEST"]=="1"
func wait(line:Int = #line,_ predicate:()->Bool){
    for _ in 0..<(usingModel ? 350 : 60) {
        if predicate() {return}
        RunLoop.current.run(until:Date(timeIntervalSinceNow:0.1))
    }
    print("Timed out at test line",line)
    exit(3)
}
wait{find("AXButton",label:"打开输入栏") != nil || find("AXButton",label:"展开输入") != nil || find("AXTextArea",label:"输入指令") != nil}
if let ball=find("AXButton",label:"打开输入栏"){
    guard AXUIElementPerformAction(ball,"AXPress" as CFString) == .success else {exit(4)}
    wait{find("AXButton",label:"展开输入") != nil || find("AXButton",label:"发送") != nil}
}
if let expand=find("AXButton",label:"展开输入"){
    guard AXUIElementPerformAction(expand,"AXPress" as CFString) == .success else {exit(4)}
}
wait{find("AXButton",label:"发送") != nil}
var questions=["你会干什么。",usingModel ? "什么是二分查找？" : "你有哪些功能？"]
let previous=NSWorkspace.shared.frontmostApplication
if usingModel && ProcessInfo.processInfo.environment["FLOAT_CONTROL_TEST"]=="1" { questions.append("打开计算器") }
for question in questions {
    if let open=find("AXButton",label:"输入下一条指令"){
        _=AXUIElementPerformAction(open,"AXPress" as CFString)
    }
    if let expand=find("AXButton",label:"展开输入"){
        _=AXUIElementPerformAction(expand,"AXPress" as CFString)
    }
    wait{find("AXTextArea",label:"输入指令") != nil && find("AXButton",label:"发送") != nil}
    print("Checking question",questions.firstIndex(of:question)!)
    let expected=question=="什么是二分查找？" ? "没有连接宿主" : "我是 OpenSkydive"
    guard let field=find("AXTextArea",label:"输入指令"),attribute(field,"AXValue") as? String=="",
          AXUIElementSetAttributeValue(field,"AXValue" as CFString,question as CFString) == .success,
          let send=find("AXButton",label:"发送") else {exit(5)}
    wait{attribute(send,"AXEnabled") as? Bool==true}
    guard AXUIElementPerformAction(send,"AXPress" as CFString) == .success else {exit(6)}
    if question=="打开计算器" {
        wait{
            guard let data=FileManager.default.contents(atPath:CommandLine.arguments[2]),
                  let jobs=try? JSONSerialization.jsonObject(with:data) as? [[String:Any]],
                  let job=jobs.first(where:{$0["goal"] as? String==question}),
                  job["result"] as? String=="opened" else {return false}
            return NSWorkspace.shared.frontmostApplication?.bundleIdentifier=="com.apple.calculator"
        }
        if NSWorkspace.shared.frontmostApplication?.bundleIdentifier=="com.apple.calculator" { previous?.activate() }
        continue
    }
    wait{find("AXStaticText",label:expected) != nil}
    if expected=="我是 OpenSkydive" {
        wait{find("AXButton",label:"收起页面说明") != nil}
        press("收起页面说明")
        wait{find("AXButton",label:"收起页面说明")==nil}
    }
}

// Turn completion (including needs-host) must leave a real, interactive green
// session. Never press the microphone in an unattended accessibility test.
func press(_ label:String){
    wait{find("AXButton",label:label) != nil}
    guard let b=find("AXButton",label:label),AXUIElementPerformAction(b,"AXPress" as CFString) == .success else { exit(7) }
}
wait{find("AXButton",label:"停止任务") != nil}
if let fold=find("AXButton",label:"收起") {_=AXUIElementPerformAction(fold,"AXPress" as CFString)}
wait{find("AXButton",label:"输入下一条指令") != nil}
press("手把手教 AI")
wait{find("AXStaticText",label:"AI 正在学习") != nil}
press("输入教学说明")
wait{find("AXButton",label:"展开输入") != nil && find("AXTextArea",label:"输入指令") != nil}
guard let explanation=find("AXTextArea",label:"输入指令"),frameOfWindow(explanation)?.height==54,
      AXUIElementSetAttributeValue(explanation,"AXValue" as CFString,"打开计算器" as CFString) == .success else {exit(10)}
wait{attribute(explanation,"AXFocused") as? Bool==true}
for down in [true,false] {
    CGEvent(keyboardEventSource:nil,virtualKey:36,keyDown:down)?.postToPid(pid)
}
wait{find("AXStaticText",label:"已收到 1 条教学") != nil && find("AXButton",label:"输入教学说明") != nil}
press("完成示范")
wait{find("AXButton",label:"输入下一条指令") != nil}
func frameOfWindow(_ element:AXUIElement)->CGRect? {
    guard let window=attribute(element,"AXWindow"),
          let point=attribute(window as! AXUIElement,"AXPosition"),
          let size=attribute(window as! AXUIElement,"AXSize") else {return nil}
    var frame=CGRect.zero
    guard AXValueGetValue(point as! AXValue,.cgPoint,&frame.origin),
          AXValueGetValue(size as! AXValue,.cgSize,&frame.size) else {return nil}
    return frame
}
guard let keyboard=find("AXButton",label:"输入下一条指令"),let compact=frameOfWindow(keyboard),
      compact.height==54 else {exit(8)}
press("输入下一条指令")
wait{find("AXTextArea",label:"输入指令") != nil && find("AXButton",label:"展开输入") != nil}
let followUp="你能干什么？"
guard let next=find("AXTextArea",label:"输入指令"),attribute(next,"AXValue") as? String=="",
      frameOfWindow(next)==compact,find("AXButton",label:"发送")==nil,
      AXUIElementSetAttributeValue(next,"AXValue" as CFString,followUp as CFString) == .success else {exit(9)}
press("展开输入")
wait{find("AXButton",label:"发送") != nil && (frameOfWindow(next)?.height ?? 0)>compact.height}
press("收起输入")
wait{find("AXButton",label:"展开输入") != nil && frameOfWindow(next)==compact &&
     attribute(next,"AXValue") as? String==followUp}
press("返回任务状态")
wait{find("AXButton",label:"输入下一条指令") != nil}
press("输入下一条指令")
wait{find("AXTextArea",label:"输入指令") != nil && frameOfWindow(next)==compact &&
     attribute(next,"AXValue") as? String==followUp && attribute(next,"AXFocused") as? Bool==true}
// Only the test process receives Return. Never post to the global keyboard.
for down in [true,false] {
    CGEvent(keyboardEventSource:nil,virtualKey:36,keyDown:down)?.postToPid(pid)
}
wait{find("AXStaticText",label:"我是 OpenSkydive") != nil &&
     find("AXButton",label:"输入下一条指令").flatMap(frameOfWindow)==compact}
print("Verified inline draft, expand, collapse, Return and reply in",compact.size)
press("停止任务")
wait{find("AXButton",label:"停止任务")==nil && find("AXButton",label:"输入下一条指令")==nil}
print("Verified completion, purple lesson, back to green, keyboard and explicit stop")
