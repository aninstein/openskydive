import AppKit

// Relative times only. Posting an up event does not prove the OS delivered it.
// One instance per act RPC, including any cleanup in defer blocks.
final class CommandTiming {
    @TaskLocal static var current: CommandTiming?
    private let now: () -> TimeInterval
    private let start: TimeInterval
    private var firstPost: Int?
    private var lastUp: Int?
    private var observeStart: Int?
    private var held = false
    private var hadHold = false
    var releaseConflict = false
    var posted: Bool { firstPost != nil }

    init(now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.now = now
        start = now()
    }

    private var elapsed: Int { max(0, Int(((now() - start) * 1000).rounded())) }

    func dispatched(_ type: CGEventType? = nil, holding: Bool = false) {
        held = holding
        hadHold = hadHold || holding
        if firstPost == nil { firstPost = elapsed }
        switch type {
        case .keyUp, .leftMouseUp, .rightMouseUp, .otherMouseUp: lastUp = elapsed; hadHold = true
        default: break
        }
    }

    func observing() { observeStart = elapsed }

    func receipt(completed:Int, expected:Int, stale:Bool, interrupted:Bool) -> JSON {
        let partial = posted && completed < expected
        var result:JSON = ["dispatch":posted ? (partial ? "partial" : "complete") : "none",
            "release":releaseConflict || held ? "unknown" : hadHold ? "posted" : "none"]
        if partial { result["partialInput"] = true }
        if stale { result["stale"] = true }
        if interrupted { result["takeover"] = true }
        return result
    }

    var fields: JSON {
        var result: JSON = ["nativeMs": elapsed]
        result["firstPostMs"] = firstPost
        result["lastUpMs"] = lastUp
        result["observeStartMs"] = observeStart
        return result
    }
}

enum SessionCapabilities {
    static func offer(control: Bool, online: Bool, guarded:Bool = false) -> JSON {
        let enabled = control && !online
        let gestures: JSON = [
            "version": 1, "phasedReceipt": guarded,
            "kinds": enabled ? ["click", "doubleClick", "rightClick", "drag"] : [],
            "modifiers": enabled ? ["cmd", "ctrl", "alt", "shift"] : [],
            "targets": enabled ? ["label", "point"] : []
        ]
        var result:JSON = ["interruptWhileBusy": false, "gestures": gestures, "commandTiming": 1]
        if guarded { result["controlRevision"] = 1 }
        return result
    }
}
