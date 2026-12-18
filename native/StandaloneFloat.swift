import AppKit

/// A CLI/MCP service may be started by a different agent with no assistant pipe.
/// Only visibility crosses this channel. Never accept tasks, approval or resume here.
@MainActor
enum StandaloneFloat {
    private static let prefix = (Bundle.main.bundleIdentifier ?? "io.github.aninstein.openskydive") + ".float."
    static let request = Notification.Name(prefix + "request")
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
            UserDefaults.standard.set(!visible,forKey:"float.closed")
            StandaloneFloat.post(StandaloneFloat.state,visible ? "visible" : "hidden")
        }
        if UserDefaults.standard.bool(forKey:"float.closed") { closeFloat() }
        else { display() }
    }

    @objc private func floatRequest(_ event:Notification) {
        switch event.object as? String {
        case "show": display()
        case "hide": if !hidden { closeFloat() }
        case "query": StandaloneFloat.post(StandaloneFloat.state,hidden ? "hidden" : "visible")
        default: break
        }
    }
}
