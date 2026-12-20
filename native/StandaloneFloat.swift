import AppKit

/// A CLI/MCP service may be started by a different agent with no assistant pipe.
/// Only visibility and a preference refresh cross this channel. Never accept tasks, approval or resume here.
@MainActor
enum StandaloneFloat {
    private static let prefix = sharedBundle + ".float."
    static let request = Notification.Name(prefix + "request")
    static let glowChanged = Notification.Name(prefix + "glowChanged")
    static let state = Notification.Name(prefix + "state")

    static func post(_ name:Notification.Name, _ value:String) {
        DistributedNotificationCenter.default().postNotificationName(
            name,object:value,userInfo:["pid":ProcessInfo.processInfo.processIdentifier],deliverImmediately:true)
    }
}

extension Controls {
    func serveStandalone() {
        DistributedNotificationCenter.default().addObserver(self,selector:#selector(floatRequest(_:)),
            name:StandaloneFloat.request,object:nil,suspensionBehavior:.deliverImmediately)
        onVisibility = { visible in
            sharedDefaults.set(!visible,forKey:"float.closed")
            StandaloneFloat.post(StandaloneFloat.state,visible ? "visible" : "hidden")
        }
        // A standalone service can outlive the caller. Yield registration when the resident UI joins.
        let shortcut = Shortcut()
        shortcut.show = { [weak self] in
            guard let self else {return}
            if self.hidden { self.display() } else { self.closeFloat() }
        }
        if shortcut.install(shortcut.current) { standaloneShortcut = shortcut }
        if sharedDefaults.bool(forKey:"float.closed") { closeFloat() }
        else { display() }
    }

    @objc private func floatRequest(_ event:Notification) {
        if let pid = event.userInfo?["pid"] as? Int32, pid != getpid(),
           NSRunningApplication(processIdentifier:pid)?.bundleIdentifier == Bundle.main.bundleIdentifier {
            standaloneShortcut = nil
        }
        switch event.object as? String {
        case "show": display()
        case "hide": if !hidden { closeFloat() }
        case "query": StandaloneFloat.post(StandaloneFloat.state,hidden ? "hidden" : "visible")
        default: break
        }
    }
}
