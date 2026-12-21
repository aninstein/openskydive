import AppKit
guard (CGSessionCopyCurrentDictionary() as? [String:Any])?["CGSSessionScreenIsLocked"] as? Bool != true else {
    print("Screen locked")
    exit(2)
}
let app=NSApplication.shared
app.setActivationPolicy(.regular)
final class DragSample:NSButton {
    var held=false
    var steps=0
    override func mouseDown(with event:NSEvent) {
        held=event.modifierFlags.contains(.shift)
        steps=0
    }
    override func mouseDragged(with event:NSEvent) {
        held = held && event.modifierFlags.contains(.shift)
        steps+=1
    }
    override func mouseUp(with event:NSEvent) {
        print("drag",held && event.modifierFlags.contains(.shift) && steps>0)
        fflush(stdout)
    }
}
final class Test:NSObject {
 var windows=[NSWindow]()
 var result=NSTextField(labelWithString:"等待快捷键")
 var search=NSSearchField(frame:NSRect(x:400,y:215,width:235,height:32))
 @objc func project(_ sender:NSMenuItem) {
    result.stringValue="在文件中查找"
    search.isHidden=false
    windows.first?.makeFirstResponder(search)
    print("project opened");fflush(stdout)
 }
 @objc func chord(_ sender:NSMenuItem) {
    print("chord",sender.keyEquivalent);fflush(stdout)
 }
 @objc func settings(_ sender:NSButton) {
    result.stringValue="偏好设置"
    sender.frame.origin.x += 35
    print("settings opened");fflush(stdout)
 }
 @objc func downloads(_ sender:NSMenuItem) {
    result.stringValue="下载内容"
    print("key downloads");fflush(stdout)
 }
 @objc func selectItem(_ sender:NSButton) {
    let modified=NSApp.currentEvent?.modifierFlags.contains(.shift)==true
    print("modified",modified);fflush(stdout)
    result.stringValue="等待快捷键"
    if sender.tag==1, let item=app.mainMenu?.items.last?.submenu?.items.first {item.keyEquivalent="u"}
 }
 var edits=[Int:NSTextField]()
 @objc func clicked(_ sender:NSButton) {
    print("clicked",sender.tag);fflush(stdout)
    sender.title="已保存"
 }
 func create() {
  let menu=NSMenu()
  let main=menu.addItem(withTitle:"Fixture",action:nil,keyEquivalent:"")
  main.submenu=NSMenu(title:"Fixture")
  let view=menu.addItem(withTitle:"View",action:nil,keyEquivalent:"")
  let list=NSMenu(title:"View")
  let item=list.addItem(withTitle:"Downloads",action:#selector(downloads(_:)),keyEquivalent:"j")
  item.keyEquivalentModifierMask=[.command,.shift]
  item.target=self
  let find=list.addItem(withTitle:"Find in Files…",action:#selector(project(_:)),keyEquivalent:"p")
  find.keyEquivalentModifierMask=[.command,.option]
  find.target=self
  for key in ["k","f"] {
    let stroke=list.addItem(withTitle:"Fixture "+key,action:#selector(chord(_:)),keyEquivalent:key)
    stroke.keyEquivalentModifierMask=[.command]
    stroke.target=self
  }
  view.submenu=list
  app.mainMenu=menu
  for (index,s) in NSScreen.screens.sorted(by:{($0.frame.midX,-$0.frame.midY)<($1.frame.midX,-$1.frame.midY)}).enumerated() {
    let r=s.visibleFrame
    guard r.width>=680,r.height>=500 else { exit(3) }
    let w=NSWindow(contentRect:NSRect(x:r.midX-340,y:r.midY-230,width:680,height:460),styleMask:[.titled,.closable],backing:.buffered,defer:false,screen:nil)
    w.title="OpenSkydive · 验证窗口"
    let n=index+1
    let title=NSTextField(labelWithString:"屏幕 \(n)   ·   多屏操作测试")
    title.font = .systemFont(ofSize:24,weight:.bold)
    title.frame=NSRect(x:55,y:345,width:570,height:50)
    w.contentView!.addSubview(title)
    let a=NSTextField(labelWithString:"订单号：OSD-\(n)42")
    a.font = .systemFont(ofSize:18)
    a.frame=NSRect(x:55,y:270,width:500,height:42)
    w.contentView!.addSubview(a)
    let field=NSTextField(frame:NSRect(x:55,y:165,width:400,height:40))
    field.placeholderString="订单号"
    field.setAccessibilityLabel("订单号")
    field.font = .systemFont(ofSize:20)
    w.contentView!.addSubview(field)
    edits[n]=field
    let button=NSButton(title:"保存",target:self,action:#selector(clicked(_:)))
    button.frame=NSRect(x:50,y:78,width:128,height:50)
    button.tag=n
    w.contentView!.addSubview(button)
    w.makeKeyAndOrderFront(nil)
    w.setFrameOrigin(NSPoint(x:r.midX-340,y:r.midY-230))
    if n==1 {
        if ProcessInfo.processInfo.environment["NAVIGATION_TEST"] != nil {
            let settings=NSButton(title:"设置",target:self,action:#selector(settings(_:)))
            settings.frame=NSRect(x:390,y:20,width:130,height:40)
            w.contentView!.addSubview(settings)
        }
        let drag=DragSample(frame:NSRect(x:55,y:18,width:310,height:42))
        drag.title="拖动样本"
        w.contentView!.addSubview(drag)
        result.frame=NSRect(x:55,y:220,width:350,height:32)
        w.contentView!.addSubview(result)
        search.isHidden=true
        w.contentView!.addSubview(search)
        let select=NSButton(title:"选择样本",target:self,action:#selector(selectItem(_:)))
        let reset=NSButton(title:"重置样本",target:self,action:#selector(selectItem(_:)))
        reset.frame=NSRect(x:400,y:78,width:150,height:50)
        w.contentView!.addSubview(reset)
        select.tag=1
        select.frame=NSRect(x:230,y:78,width:150,height:50)
        w.contentView!.addSubview(select)
        w.makeFirstResponder(field)
    }
    windows.append(w)
    print("fixture",n,w.windowNumber);fflush(stdout)
  }
  if ProcessInfo.processInfo.environment["NAVIGATION_TEST"] != nil { windows.first?.makeKeyAndOrderFront(nil) }
  app.activate(ignoringOtherApps:true)
  print("ready",windows.count);fflush(stdout)
 }
}
let test=Test()
test.create()
Timer.scheduledTimer(withTimeInterval:0.5,repeats:true) { _ in
 if test.search.stringValue=="sampleFunction" {
    print("search received");fflush(stdout)
 }
 for (i,e) in test.edits where !e.stringValue.isEmpty {
    print("filled",i,e.stringValue=="OSD-142" ? "matched":"unexpected");fflush(stdout)
 }
}
app.run()
