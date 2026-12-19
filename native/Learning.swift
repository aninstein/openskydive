import AppKit

// A lesson is ephemeral. Never post the teacher's clicks back to the desktop.
// Seal the revision on the main actor before the first controller action.
@MainActor final class Teaching {
    var notes: [JSON] = []
    var speaking = false
    var monitor: Any?
    let glow = EdgeGlow()
    let caption = NSTextField(labelWithString: "")
    var topic = ""
    var revision = 0

    func add(_ value: JSON) {
        revision += 1
        notes.append(value)
        notes = Array(notes.suffix(8))
    }

    func click(_ point: CGPoint, in bounds: CGRect) {
        guard bounds.contains(point) else { return }
        add(["click": [Int(1000*(point.x-bounds.minX)/bounds.width),
                       Int(1000*(point.y-bounds.minY)/bounds.height)]])
    }

    func close() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        caption.removeFromSuperview()
        glow.stop()
    }
}
