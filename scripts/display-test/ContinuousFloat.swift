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
var panels=[NSPanel]()
var rows=[[NSTextField]]()
func show(_ title:String,_ prompt:String,_ detail:String,green:Bool=false){
    for labels in rows {
        labels[0].stringValue=title
        labels[0].textColor=green ? .systemGreen : .white
        labels[1].stringValue=prompt
        labels[2].stringValue=detail
    }
}
let ns=NSApplication.shared
ns.setActivationPolicy(.accessory)
for screen in NSScreen.screens {
    let rect=screen.visibleFrame
    let w=min(rect.width-32,760)
    let panel=NSPanel(contentRect:NSRect(x:rect.midX-w/2,y:rect.maxY-200,width:w,height:174),
                      styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    panel.ignoresMouseEvents=true
    panel.level = .screenSaver
    panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
    panel.hidesOnDeactivate=false
    panel.isOpaque=false
    panel.backgroundColor = .clear
    let background=NSView(frame:NSRect(x:0,y:0,width:w,height:174))
    background.wantsLayer=true
    background.layer?.cornerRadius=20
    background.layer?.backgroundColor=NSColor(calibratedWhite:0.09,alpha:0.97).cgColor
    var labels=[NSTextField]()
    for (y,size) in [(111,22),(60,30),(14,18)] {
        let label=NSTextField(labelWithString:"")
        label.frame=NSRect(x:12,y:y,width:Int(w)-24,height:42)
        label.alignment = .center
        label.font = .systemFont(ofSize:CGFloat(size),weight:.semibold)
        label.textColor=size==18 ? .lightGray : .white
        label.maximumNumberOfLines=1
        label.lineBreakMode = .byTruncatingMiddle
        background.addSubview(label)
        labels.append(label)
    }
    rows.append(labels)
    panel.contentView=background
    panels.append(panel)
    panel.orderFrontRegardless()
}
func tick(_ time:Double=0.1){RunLoop.current.run(until:Date(timeIntervalSinceNow:time))}
func click(_ s:String)->Bool{
    guard let b=find("AXButton",label:s) else {return false}
    return AXUIElementPerformAction(b,"AXPress" as CFString) == .success
}
func jobs()->[[String:Any]]{
    guard let d=FileManager.default.contents(atPath:CommandLine.arguments[2]), let j=try? JSONSerialization.jsonObject(with:d) as? [[String:Any]] else {return []}
    return j
}
func summary(){
    for j in jobs(){print(j["state"] ?? "-",j["result"] ?? "-",j["completed"] ?? "-")}
}
func wait(_ n:Int=10,line:Int = #line,_ predicate:()->Bool) {
    for _ in 0..<(10*n) {
        if predicate(){return}
        tick()
    }
    _=click("关麦")
    tick(0.3)
    _=click("停止任务")
    show("测试已结束","不用再念了","本次没有验完，正在关闭测试窗口")
    print("Timeout",line);summary()
    tick(1.5)
    exit(3)
}
let stage=CommandLine.arguments[3]
func arm(_ number:Int) {try! String(number).write(toFile:stage,atomically:true,encoding:.utf8)}
let cards=[("打开计算器","com.apple.calculator"),("打开访达","com.apple.finder"),("打开计算器，不对，打开谷歌浏览器","com.google.Chrome"),("打开 iTerm2，然后进入下载目录","com.googlecode.iterm2")]
func live()->Bool {find("AXButton",label:"关麦") != nil}
func ready(){ wait(3){live() && find("AXButton",label:"停止任务") != nil} }
var passed=0
show("正在准备 · 先别说",cards[0].0,"等绿色开始说 · 共四句")
wait{find("AXButton",label:"打开输入栏") != nil || find("AXButton",label:"语音输入") != nil}
if click("打开输入栏"){tick(0.8)}
wait{find("AXButton",label:"语音输入") != nil}
for i in (1...8).reversed(){show("连续开麦 · 准备  \(i)",cards[0].0,"共四句，等绿色再念 · 可以正常使用键鼠");tick(1)}
show("开麦中",cards[0].0,"等绿色再说")
wait(2){click("语音输入")}
wait(10){live() && find("AXStaticText",label:"正在听") != nil}
var attempts=0
outer: for (i,card) in cards.enumerated(){
    for attempt in 0...1 {
        ready()
        let title="第 \(i+1) / 4 句"+(attempt==0 ? "" : " · 再试一次")
        if i>0 || attempt>0 {
            for n in (1...3).reversed(){show(title+" · 准备  \(n)",card.0,"麦克风保持开启，等绿色提示");tick(1)}
        }
        let prev=Set(jobs().compactMap{$0["id"] as? String})
        arm(i)
        attempts+=1
        var audio=false,words=false,wrong=false
        var id:String?
        for _ in 0..<175 {
            if !live(){arm(-1);break outer}
            if let new=jobs().first(where:{!prev.contains($0["id"] as? String ?? "")}){id=new["id"] as? String;break}
            if find("AXStaticText",label:"听到声音") != nil {audio=true}
            if find("AXStaticText",label:"正在识别") != nil {words=true}
            show("开始说  ·  "+title,card.0,words ? "正在识别 · 说完请等一下":(audio ? "声音 ●●●  已收到，请把这句说完":"麦克风已开 · 按平常语速念一句"),green:true)
            tick()
        }
        guard let id else {
            arm(-1)
            print(i+1,"no job",audio,words);fflush(stdout)
            if attempt==1 {break outer}
            continue
        }
        show("已收到 · 暂时不用说",card.0,"正在核对目标和实际执行结果，麦克风保持开启")
        var current:[String:Any]?
        for _ in 0..<220 {
            if i==2 && NSWorkspace.shared.frontmostApplication?.bundleIdentifier==cards[0].1 {wrong=true}
            if let j=jobs().first(where:{$0["id"] as? String==id}),!["running","queued"].contains(j["state"] as? String ?? ""){current=j;break}
            tick()
        }
        arm(-1)
        guard let j=current else {print("timeout");break outer}
        let front=NSWorkspace.shared.frontmostApplication?.bundleIdentifier==card.1
        let ok=j["result"] as? String=="opened" && j["completed"] as? Int==1 && front && !wrong
        print("turn",i+1,"attempt",attempt+1,j["result"] ?? "-",j["completed"] ?? 0,"foreground",front,"wrong",wrong,"mic",live());fflush(stdout)
        if ok {passed+=1}
        show(ok ? "完成 · "+title:"未核准 · "+title,ok ? ["计算器已到前台","访达已到前台","仅打开了谷歌浏览器","新终端已进入下载目录"][i]:"没有通过核对", "麦克风保持开启 · 已通过 \(passed) 项")
        tick(1.4)
        if ok || wrong || j["completed"] as? Int != 0 || j["result"] as? String != "needs-clarification" {break}
    }
}
arm(-1)
if live(){_=click("关麦")}
wait(3){!live() && find("AXButton",label:"停止任务") != nil}
show("已关麦 · 本轮口播结束","已验证 \(passed) / 4 项","正在检查关麦后文字输入，无需操作")
if click("收起"){tick(0.4)}
if click("输入下一条指令"){tick(0.4)}
wait(3){find("AXTextArea",label:"输入指令") != nil}
if click("展开输入"){tick(0.5)}
guard let field=find("AXTextArea",label:"输入指令"),attribute(field,"AXValue") as? String=="",AXUIElementSetAttributeValue(field,"AXValue" as CFString,"你有哪些功能？" as CFString) == .success else {exit(5)}
tick(0.5)
let last=jobs().count
wait(2){click("发送")}
wait(18){jobs().count>last && jobs().contains{$0["result"] as? String=="answered" && $0["goal"] as? String=="你有哪些功能？"} }
print("passed",passed,"attempts",attempts,"typed after mute ok")
wait(3){!live() && click("停止任务")}
wait(3){find("AXButton",label:"停止任务")==nil}
show("本轮已关麦","已通过 \(passed) / 4 项 · 文字输入通过","本轮测试已结束");tick(1.8)
if passed != 4 {exit(9)}
