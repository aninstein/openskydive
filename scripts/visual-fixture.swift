import AppKit

// Only the picture contains the requested item. The list of buttons is shuffled.
// The default test uses only an offscreen view. --practice exposes the same
// buttons in a normal window without generating any input itself.
final class TestView: NSView {
    override var isFlipped:Bool {true}
    let replay = CommandLine.arguments.contains("--replay")
    var values = ["PINE","JADE","LAKE","WIND","MOON","STAR","SNOW","ROSE"]
    var buttons = [NSButton]()
    var matches = [String]()
    var failed = false
    var visibleRound = -1
    var token = UUID().uuidString
    var done:Bool {matches.count==3}

    func layoutStep(){
        for v in subviews {v.removeFromSuperview()}
        buttons=[]
        let heading=NSTextField(labelWithString:done ? "Round complete" : "Round  \(matches.count+1)   /   3")
        heading.font = .boldSystemFont(ofSize:24)
        heading.frame=NSRect(x:48,y:45,width:500,height:40)
        addSubview(heading)
        guard !done else{return}
        let expected=values[matches.count]
        let label=NSTextField(labelWithString:"Select   " + expected)
        label.font = .boldSystemFont(ofSize:44)
        label.frame=NSRect(x:50,y:124,width:580,height:72)
        addSubview(label)
        let choices = replay ? [["STAR","PINE","SNOW"],["JADE","ROSE","SNOW"],["STAR","ROSE","LAKE"]][matches.count] : ([expected]+Array(values.suffix(4).shuffled().prefix(2))).shuffled()
        for (i,title) in choices.enumerated(){
            let button=NSButton(title:title,target:self,action:#selector(choose(_:)))
            button.bezelStyle = .regularSquare
            button.font = .boldSystemFont(ofSize:25)
            button.frame=NSRect(x:42+i*226,y:260,width:196,height:74)
            addSubview(button)
            buttons.append(button)
        }
    }
    @objc func choose(_ sender:NSButton){
        if values[matches.count]==sender.title {matches.append(sender.title)} else {failed=true}
        if window != nil {
            print(sender.title, failed ? "miss" : "hit", matches.count)
            fflush(stdout)
            if failed { buttons.forEach { $0.isEnabled=false }; window?.title = "Incorrect choice"; return }
            DispatchQueue.main.async { self.layoutStep() }
        }
    }
    func observe()->[String:Any]{
        if visibleRound != matches.count {layoutStep();visibleRound=matches.count}
        let rep=bitmapImageRepForCachingDisplay(in:bounds)!
        cacheDisplay(in:bounds,to:rep)
        let jpeg=rep.representation(using:.jpeg,properties:[.compressionFactor:0.90])!
        var labels:[[String:Any]]=buttons.map{["text":$0.title,"role":"AXButton","at":[Int($0.frame.midX),Int($0.frame.midY)]]}
        if replay && matches.count==1 {labels.append(["text":"Round 2","at":[140,60]])}
        if done {labels.append(["text":"Round complete","at":[140,60]])}
        token=UUID().uuidString
        return ["width":720,"height":388,"app":"Practice","frame":token,"controls":labels,"mode":"control","jpeg":jpeg.base64EncodedString()]
    }
}
_ = NSApplication.shared
let view=TestView(frame:NSRect(x:0,y:0,width:720,height:388))
if !view.replay { view.values.shuffle() }
view.wantsLayer=true
view.layer?.backgroundColor=NSColor.white.cgColor
view.appearance=NSAppearance(named:.aqua)
if CommandLine.arguments.contains("--practice") {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    app.finishLaunching()
    let area=NSScreen.screens.first!.visibleFrame
    let window=NSWindow(contentRect:NSWindow.contentRect(forFrameRect:area,styleMask:[.titled,.closable]),
                        styleMask:[.titled,.closable],backing:.buffered,defer:false)
    window.title="OpenSkydive · Practice"
    window.backgroundColor = .white
    window.contentView!.addSubview(view)
    view.setFrameOrigin(NSPoint(x:window.contentView!.bounds.midX-360,y:window.contentView!.bounds.midY-194))
    view.layoutStep()
    _ = NotificationCenter.default.addObserver(forName:NSWindow.willCloseNotification,object:window,queue:.main) { _ in exit(0) }
    window.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps:true)
    app.run()
    exit(0)
}
var relocate = view.replay && CommandLine.arguments.contains("--relocate")
while let line=readLine(){
    let req=try JSONSerialization.jsonObject(with:Data(line.utf8)) as! [String:Any]
    let op=req["op"] as! String
    var reply=[String:Any]()
    if op=="finish"{
        reply=["matches":view.matches,"pass":view.done && !view.failed]
    }else{
        if op=="act"{
            guard (req["frame"] as? String)==view.token,let actions=req["actions"] as? [[String:Any]],
                actions.count==1,let a=actions.first,a["kind"] as? String=="click",
                let x=a["x"] as? Int,let y=a["y"] as? Int,
                let b=view.buttons.first(where:{$0.frame.contains(NSPoint(x:x,y:y))}) else {exit(2)}
            if relocate {
                let first=view.buttons[0], second=view.buttons[1]
                let old=first.frame
                first.frame=second.frame
                second.frame=old
                relocate=false
                reply=view.observe()
                reply["completed"]=0
                reply["interrupted"]="stale_target"
                reply["stale"]=true
            } else {
                b.performClick(nil)
            }
        }
        if reply.isEmpty {
            reply=view.observe()
            if op=="act"{reply["completed"]=1}
        }
        if view.failed{reply["interrupted"]="wrong item"}
    }
    var data=try JSONSerialization.data(withJSONObject:reply)
    data.append(10)
    FileHandle.standardOutput.write(data)
}
