import AppKit

// Non-activating, click-through overlay. Geometry is in AppKit points and
// flips at the screen edges, independently of Retina or model resolution.
@MainActor extension Controls {
    func coach(_ point:CGPoint, input:Bool, size:CGSize, label:String, demo:Bool, owner:pid_t, valid:() -> Bool) async throws -> String {
        moveAside(point)
        illustrate(point,tool:input ? .arrow : .ring,size:size,label:label)
        var previewed=false
        _=pointer.fly(to:point,hold:demo ? 2 : 4)
        show(label)
        let start=ProcessInfo.processInfo.systemUptime
        var typed=0.0, clicked=false, moved=false
        let button=NSButton(title:"下一步",target:self,action:#selector(advanceLesson))
        let row=primary.superview as? NSStackView
        row?.insertArrangedSubview(button,at:1)
        button.isHidden=demo
        lessonNext=false
        coaching=true
        let monitor=NSEvent.addGlobalMonitorForEvents(matching:[.keyDown,.leftMouseDown,.scrollWheel]) { [weak self] event in
            guard self?.paused==false, let cg=event.cgEvent, cg.getIntegerValueField(.eventSourceUserData) != eventTag else {return}
            if event.type == .scrollWheel { moved=true; return }
            if event.type == .keyDown && input {typed=ProcessInfo.processInfo.systemUptime}
            if event.type == .leftMouseDown {
                let within=abs(cg.location.x-point.x)<max(40,size.width/2+6) && abs(cg.location.y-point.y)<max(26,size.height/2+6)
                clicked=within && !input
                if !within && !input {moved=true}
            }
        }
        defer {
            coaching=false
            if let monitor { NSEvent.removeMonitor(monitor) }
            button.removeFromSuperview()
            if !previewed {clearAnnotation()}
            if !clicked && !previewed {pointer.hide()}
        }
        while true {
            try await Task.sleep(for:.milliseconds(75))
            try await check()
            let now=ProcessInfo.processInfo.systemUptime
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier==owner,!secureInput(owner) else {return "changed"}
            if lessonNext {return "next"}
            if moved {return "changed"}
            if clicked {pointer.press(); return "acted"}
            if typed>0 && now-typed>1.15 {return "acted"}
            if demo && !valid() {return "changed"}
            if demo && now-start>1.6 {
                demoPoint=point
                previewed=true
                return "demo"
            }
            if now-start>120 {return "timeout"}
        }
    }
    @objc func advanceLesson(){lessonNext=true}
}
