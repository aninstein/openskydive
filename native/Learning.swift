import AppKit

// A lesson is ephemeral. Never post the teacher's clicks back to the desktop.
// Seal the revision on the main actor before the first controller action.
@MainActor final class Teaching {
    var notes: [JSON] = []
    private let epoch=ProcessInfo.processInfo.systemUptime
    private var sampling:Task<Void,Never>?
    private var stream:LiveScreen?
    private var changes:[JSON]=[]
    private(set) var capturing=false
    private(set) var resident=false
    var finishing=false
    var resumeMic=false
    private func ms(_ time:Double)->Int {max(0,Int((time-epoch)*1000))}
    var timeline:[JSON]{(notes+changes).sorted{($0["at"] as? Int ?? 0)<($1["at"] as? Int ?? 0)}}
    func narrate(_ text:String,interval:ClosedRange<Double>?) {
        let now=ProcessInfo.processInfo.systemUptime
        add(["voice":String(text.prefix(240)),"at":ms(interval?.lowerBound ?? now),"end":ms(interval?.upperBound ?? now)])
    }
    // The recording stays in the per-app frame stream. Keep change times,
    // not a second archive of the user's screen.
    func startCapture(owner:NSRunningApplication,display:CGDirectDisplayID,update:@escaping ()->Void){
        resident=true
        stopCapture()
        let feed=LiveScreen(Display(display,density:0.5))
        stream=feed
        let pid=owner.processIdentifier
        sampling=Task { [weak self] in
            do {
                try await feed.start(hz:5,onlyPID:pid)
                guard !Task.isCancelled else {feed.stop();return}
                self?.capturing=true
                update()
                var last:UInt32?
                while !Task.isCancelled {
                    try await Task.sleep(for:.milliseconds(170))
                    guard let self, !owner.isTerminated else {throw Failure("应用已关闭")}
                    guard NSWorkspace.shared.frontmostApplication==owner, !secureInput(pid),
                          let frame=try feed.current() else {last=nil;continue}
                    if frame.revision != last {
                        let time=ProcessInfo.processInfo.systemUptime-max(0,feed.now()-frame.captured)
                        if last != nil {
                            self.changes.append(["scene":true,"at":self.ms(time)])
                            if self.changes.count>1200 {self.changes.removeFirst(200)}
                        }
                        last=frame.revision
                    }
                }
            } catch {
                if !Task.isCancelled {
                    self?.capturing=false
                    self?.topic="录屏不可用，请检查屏幕录制权限或目标应用"
                    feed.stop()
                    update()
                }
            }
        }
    }
    func stopCapture(){
        sampling?.cancel()
        sampling=nil
        stream?.stop()
        stream=nil
        capturing=false
    }
    var speaking = false
    var monitor: Any?
    var keyMonitor: Any?
    var keyChanged: (() -> Void)?
    private var keyRevision=0
    private var keyTimeout:Task<Void,Never>?
    func stopKeys() {
        keyRevision+=1
        if let monitor=keyMonitor {NSEvent.removeMonitor(monitor);keyMonitor=nil;keyChanged?()}
        keyTimeout?.cancel()
        keyTimeout=nil
    }
    func watchKeys(_ receive:@escaping (NSEvent)->Void) {
        stopKeys()
        let watching=keyRevision
        keyMonitor=NSEvent.addGlobalMonitorForEvents(matching:.keyDown) { [weak self] event in
            MainActor.assumeIsolated {
                guard let self,self.keyRevision==watching,self.keyMonitor != nil else{return}
                self.stopKeys()
                receive(event)
            }
        }
        keyChanged?()
        keyTimeout=Task { [weak self] in
            do {try await Task.sleep(for:.seconds(10))} catch {return}
            self?.stopKeys()
        }
    }
    let glow = EdgeGlow()
    let caption = NSTextField(labelWithString: "")
    var topic = ""
    var revision = 0

    func add(_ value: JSON) {
        revision += 1
        var entry=value
        if resident && entry["at"] == nil {entry["at"]=ms(ProcessInfo.processInfo.systemUptime)}
        notes.append(entry)
        if !resident {notes = Array(notes.suffix(8))}
    }

    func click(_ point: CGPoint, in bounds: CGRect, hit:AXUIElement?=nil) {
        guard bounds.contains(point) else { return }
        var event:JSON=["click": [Int(1000*(point.x-bounds.minX)/bounds.width),
                       Int(1000*(point.y-bounds.minY)/bounds.height)]]
        if resident,let hit,let role=attribute(hit,kAXRoleAttribute) as? String {
            event["role"]=role
            if ["AXButton","AXMenuItem","AXCheckBox","AXPopUpButton"].contains(role),
               let name=(attribute(hit,kAXTitleAttribute) ?? attribute(hit,kAXDescriptionAttribute)) as? String,
               !name.isEmpty,name.count<=32 {event["control"]=name}
        }
        add(event)
    }

    func close() {
        stopCapture()
        stopKeys()
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        caption.removeFromSuperview()
        glow.stop()
    }
}
