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
    var interrupted=false
    override func mouseDown(with event:NSEvent) {
        held=event.modifierFlags.contains(.shift)
        steps=0
    }
    override func mouseDragged(with event:NSEvent) {
        held = held && event.modifierFlags.contains(.shift)
        steps+=1
        if steps == 2, interrupted || ProcessInfo.processInfo.environment["INTERRUPT_TEST"] != nil { print("stop-ready"); fflush(stdout) }
        if steps == 2, !interrupted, ProcessInfo.processInfo.environment["TAKEOVER_TEST"] == "1",
           NSApp.isActive, let point=event.cgEvent?.location {
            // Simulate another input source, without moving away from our drop area.
            interrupted=true
            CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:point,
                    mouseButton:.left)?.post(tap:.cgSessionEventTap)
            print("external move")
            fflush(stdout)
        }
    }
    override func mouseUp(with event:NSEvent) {
        print("steps",steps)
        print("drag",held && event.modifierFlags.contains(.shift) && steps>0)
        if !interrupted, steps<24, ProcessInfo.processInfo.environment["INTERRUPT_TEST"]=="physical",
           NSApp.isActive, let point=event.cgEvent?.location {
            interrupted=true
            CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:point,
                    mouseButton:.left)?.post(tap:.cgSessionEventTap)
            print("physical during pause")
        }
        fflush(stdout)
    }
}
// Only address the named teaching surface of the unique repository helper.
func pressLesson(_ label:String, pid:pid_t) {
    let binary=URL(fileURLWithPath:"bin/compat/OpenSkydive.app/Contents/MacOS/OpenSkydive").standardizedFileURL.path
    var path=[CChar](repeating:0,count:4096)
    guard pid>0,proc_pidpath(pid,&path,4096)>0,String(cString:path)==binary else {return}
    let ax=AXUIElementCreateApplication(pid)
    func value(_ item:AXUIElement,_ attribute:String) -> AnyObject? {
        var result:CFTypeRef?
        AXUIElementCopyAttributeValue(item,attribute as CFString,&result)
        return result
    }
    var nodes=value(ax,kAXWindowsAttribute) as? [AXUIElement] ?? []
    var hits=[AXUIElement]()
    var i=0
    while i<nodes.count && i<200 {
        let node=nodes[i]
        if value(node,kAXRoleAttribute) as? String=="AXButton",
           value(node,kAXDescriptionAttribute) as? String==label || value(node,kAXHelpAttribute) as? String==label {
            hits.append(node)
        }
        nodes += value(node,kAXChildrenAttribute) as? [AXUIElement] ?? []
        i+=1
    }
    guard hits.count==1 else {print("missing lesson button",hits.count,i);fflush(stdout);return}
    let result=AXUIElementPerformAction(hits[0],kAXPressAction as CFString)
    print("pressed",label,result.rawValue);fflush(stdout)
    guard result == .success, label=="输入教学说明" else {return}
    for _ in 0..<20 {
        Thread.sleep(forTimeInterval:0.05)
        guard let focus=value(ax,kAXFocusedUIElementAttribute) else {continue}
        let editor=focus as! AXUIElement
        guard value(editor,kAXRoleAttribute) as? String=="AXTextArea",
              value(editor,kAXDescriptionAttribute) as? String=="输入指令",
              value(editor,kAXValueAttribute) as? String=="" else {continue}
        guard AXUIElementSetAttributeValue(editor,kAXValueAttribute as CFString,"只选择样本" as CFString) == .success else {return}
        for down in [true,false] {
            CGEvent(keyboardEventSource:nil,virtualKey:36,keyDown:down)?.postToPid(pid)
        }
        return
    }
    print("missing lesson focus");fflush(stdout)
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
    if ProcessInfo.processInfo.environment["PAGE_TEST"]=="1" {
        windows.first?.representedURL=URL(fileURLWithPath:"/tmp/openskydive-fixture-second.txt")
    }
    result.stringValue="下载内容"
    print("key downloads");fflush(stdout)
 }
 @objc func selectItem(_ sender:NSButton) {
    let modified=NSApp.currentEvent?.modifierFlags.contains(.shift)==true
    print("modified",modified);fflush(stdout)
    if ProcessInfo.processInfo.environment["TEACH_TEST"]=="1" {
        result.stringValue=modified ? "样本已选择":"缺少修饰键"
        return
    }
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
    if ProcessInfo.processInfo.environment["PAGE_TEST"]=="1" || ProcessInfo.processInfo.environment["MEDIA_TEST"]=="1" {
        w.representedURL=URL(fileURLWithPath:"/tmp/openskydive-fixture-first.txt")
    }
    let n=index+1
    let title=NSTextField(labelWithString:"屏幕 \(n)   ·   多屏操作测试")
    title.font = .systemFont(ofSize:24,weight:.bold)
    title.frame=NSRect(x:55,y:345,width:570,height:50)
    w.contentView!.addSubview(title)
    let a=NSTextField(labelWithString:"订单号：OSD-\(n)42")
    a.font = .systemFont(ofSize:18)
    a.frame=NSRect(x:55,y:270,width:500,height:42)
    w.contentView!.addSubview(a)
    if ProcessInfo.processInfo.environment["COMMAND_HUMAN"]=="1",
       let path=ProcessInfo.processInfo.environment["FIXTURE_SIGNAL"] {
        title.frame=NSRect(x:20,y:355,width:640,height:58)
        title.alignment = .center
        title.font = .systemFont(ofSize:26,weight:.bold)
        a.frame=NSRect(x:12,y:278,width:656,height:62)
        a.font = .systemFont(ofSize:24,weight:.medium)
        a.alignment = .center
        title.stringValue="语音控制测试 · 正在准备"
        a.stringValue=n==1 ? "等待焦点时可点击本窗标题栏，绿色提示后再说" : "等待第一屏测试窗获得焦点，绿色提示后再说"
        Timer.scheduledTimer(withTimeInterval:0.04,repeats:true) { _ in
            guard let text=try? String(contentsOfFile:path,encoding:.utf8) else {return}
            let lines=text.components(separatedBy:"\n")
            guard lines.count==2,lines[0] != title.stringValue else {return}
            title.stringValue=lines[0]
            title.textColor=lines[0].contains("开始说") ? .systemGreen : .labelColor
            a.stringValue=lines[1]
        }
    }
    if n==1 && ProcessInfo.processInfo.environment["MEDIA_TEST"]=="1" {
        let sample=NSView(frame:NSRect(x:510,y:265,width:120,height:60))
        sample.wantsLayer=true
        w.contentView!.addSubview(sample)
        Timer.scheduledTimer(withTimeInterval:0.11,repeats:true) { _ in
            sample.layer?.backgroundColor=NSColor(calibratedHue:CGFloat(ProcessInfo.processInfo.systemUptime.truncatingRemainder(dividingBy:1)),saturation:1,brightness:0.85,alpha:1).cgColor
        }
    }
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
        if ProcessInfo.processInfo.environment["TEACH_TEST"]=="1" || ProcessInfo.processInfo.environment["HANDOFF_TEST"]=="1",let path=ProcessInfo.processInfo.environment["FIXTURE_SIGNAL"] {
            Timer.scheduledTimer(withTimeInterval:0.08,repeats:true) { _ in
                guard let command=try? String(contentsOfFile:path,encoding:.utf8),!command.isEmpty,
                      NSApp.isActive,w.isKeyWindow else {return}
                try? FileManager.default.removeItem(atPath:path)
                let parts=command.split(separator:" ")
                let lessonButtons=["teach":"手把手教 AI","done":"教完了 · 保留人工控制","explain":"输入教学说明"]
                if parts.count==2,let label=lessonButtons[String(parts[0])],let pid=Int32(parts[1]) {
                    DispatchQueue.global().async { pressLesson(label,pid:pid) }
                    return
                }
                if command=="keyboard" {
                    // Left arrow only, while the fixture owns keyboard focus.
                    guard w.makeFirstResponder(field) else {return}
                    for down in [true,false] {
                        CGEvent(keyboardEventSource:nil,virtualKey:123,keyDown:down)?.post(tap:.cgSessionEventTap)
                    }
                    print("physical keyboard");fflush(stdout)
                    return
                }
                if command=="pointer" {
                    let p=w.convertPoint(toScreen:NSPoint(x:button.frame.midX,y:button.frame.midY))
                    let point=CGPoint(x:p.x,y:NSScreen.screens[0].frame.height-p.y)
                    for n in 0..<4 {
                        let move=CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:point,mouseButton:.left)
                        move?.setIntegerValueField(.mouseEventDeltaX,value:Int64(n+9))
                        move?.post(tap:.cgSessionEventTap)
                    }
                    print("physical pointer");fflush(stdout)
                    return
                }
                if command=="next" {
                    self.result.stringValue="等待快捷键"
                    select.frame.origin.x+=12
                    w.makeFirstResponder(field)
                    print("next");fflush(stdout)
                    return
                }
                if command=="shortcut" {
                    for down in [true,false] {
                        let event=CGEvent(keyboardEventSource:nil,virtualKey:38,keyDown:down)
                        event?.flags=[.maskCommand,.maskShift]
                        event?.post(tap:.cgSessionEventTap)
                    }
                    return
                }
                let p=w.convertPoint(toScreen:NSPoint(x:select.frame.midX,y:select.frame.midY))
                guard NSWindow.windowNumber(at:p,belowWindowWithWindowNumber:0)==w.windowNumber else {return}
                let point=CGPoint(x:p.x,y:NSScreen.screens[0].frame.height-p.y)
                for type:CGEventType in [.leftMouseDown,.leftMouseUp] {
                    guard let event=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:point,mouseButton:.left) else {return}
                    event.setIntegerValueField(.mouseEventClickState,value:1)
                    event.flags=command=="mismatch" && type == .leftMouseUp ? []:[.maskShift]
                    event.post(tap:.cgSessionEventTap)
                }
            }
        }
    }
    windows.append(w)
    print("fixture",n,w.windowNumber);fflush(stdout)
  }
  if ["NAVIGATION_TEST","KEY_TEST_BINARY","SESSION_TEST","MEDIA_TEST"].contains(where:{ProcessInfo.processInfo.environment[$0] != nil}) {
    windows.first?.makeKeyAndOrderFront(nil)
  }
  app.activate(ignoringOtherApps:true)
  if ProcessInfo.processInfo.environment["COMMAND_SPEECH_BINARY"] != nil {
    // Never raise the fixture over another app while waiting for focus.
    let delayed=ProcessInfo.processInfo.environment["DELAY_FOCUS_TEST"]=="1" && windows.count>1
    let started=ProcessInfo.processInfo.systemUptime
    Timer.scheduledTimer(withTimeInterval:0.1,repeats:true) { timer in
      guard NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid() else {return}
      if delayed && ProcessInfo.processInfo.systemUptime-started<6 {
        if !self.windows[1].isKeyWindow {self.windows[1].makeKeyAndOrderFront(nil)}
        return
      }
      guard self.windows[0].isKeyWindow else {
        self.windows[0].makeKeyAndOrderFront(nil)
        return
      }
      if delayed {print("restored fixture focus")}
      timer.invalidate()
      print("ready",self.windows.count);fflush(stdout)
    }
  } else {print("ready",windows.count);fflush(stdout)}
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
