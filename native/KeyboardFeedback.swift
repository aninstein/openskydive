import AppKit

// This panel receives only the helper's outbound gestures. Never tap keystrokes.
@MainActor final class KeyboardFeedback {
    static let preference = "float.showKeys"
    private let panel = NSPanel(contentRect:.zero,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    private var hideTask:Task<Void,Never>?
    private var caps = [NSTextField]()
    private var positions = [CGFloat]()
    init() {
        panel.isOpaque=false
        panel.backgroundColor = .clear
        panel.hasShadow=false
        panel.ignoresMouseEvents=true
        panel.hidesOnDeactivate=false
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
    }
    func clear() {
        hideTask?.cancel()
        panel.orderOut(nil)
        caps.forEach{$0.removeFromSuperview()}
        caps.removeAll()
        positions.removeAll()
    }
    func begin(_ names:[String],display:Display,avoid:[CGRect]) {
        clear()
        guard sharedDefaults.object(forKey:Self.preference) as? Bool != false,
              let screen=DisplayLayout.current().tile(display.id) else{return}
        let symbols=["cmd":"⌘","shift":"⇧","ctrl":"⌃","alt":"⌥","left":"←","right":"→","up":"↑","down":"↓","tab":"Tab","esc":"Esc","enter":"↩","space":"Space"]
        var x:CGFloat=5
        for key in names {
            let cap=NSTextField(labelWithString:symbols[key] ?? key.uppercased())
            cap.alignment = .center
            cap.font = .systemFont(ofSize:21,weight:.semibold)
            cap.sizeToFit()
            cap.frame=CGRect(x:x,y:11,width:max(47,cap.frame.width+20),height:36)
            cap.wantsLayer=true
            cap.layer?.cornerRadius=9
            cap.layer?.shadowOpacity=0.32
            cap.layer?.shadowRadius=2
            panel.contentView?.addSubview(cap)
            caps.append(cap)
            positions.append(cap.frame.minY)
            set(caps.count-1,false)
            x=cap.frame.maxX+8
        }
        let r=screen.appKit
        let frames=[r.minY+84,r.maxY-128,r.midY].map { CGRect(x:r.midX-x/2,y:$0,width:x,height:55) }
        guard let frame=frames.first(where:{ box in r.contains(box) && !avoid.contains(where:{box.intersects($0)}) }) else {return}
        panel.setFrame(frame,display:true)
        panel.orderFrontRegardless()
    }
    func set(_ index:Int,_ pressed:Bool) {
        guard caps.indices.contains(index) else{return}
        let cap=caps[index]
        let move=pressed && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        cap.frame.origin.y=positions[index]-(move ? 3 : 0)
        cap.layer?.backgroundColor=(pressed ? NSColor.systemMint : .white).cgColor
        cap.textColor = .black
        cap.layer?.shadowOffset=CGSize(width:0,height:pressed ? -1 : -4)
    }
    func finish() {
        hideTask?.cancel()
        hideTask=Task { [weak self] in
            do {try await Task.sleep(for:.milliseconds(600))} catch {return}
            self?.clear()
        }
    }
}
