import Foundation

/// What the client remembers about an element when it lists it in an
/// `ax.elements` table, and reads again right before acting on it. Pure
/// value, so the stale check is testable without the Accessibility API.
public struct ElementSnapshot: Equatable, Sendable {
    public var role: String
    /// Title, description, placeholder and identifier: what the element is
    /// called. Its value (typed text, a label's text) is not part of it, so
    /// typing into a field does not make the field stale.
    public var name: String
    /// Frame in Quartz global points: x, y, w, h.
    public var frame: [Double]
    public var enabled: Bool
    public var pid: Int32

    public init(role: String, name: String, frame: [Double], enabled: Bool, pid: Int32) {
        self.role = role
        self.name = name
        self.frame = frame
        self.enabled = enabled
        self.pid = pid
    }

    public var center: (x: Double, y: Double)? {
        guard frame.count == 4 else { return nil }
        return (frame[0] + frame[2] / 2, frame[1] + frame[3] / 2)
    }
}

public enum ElementCheck {
    /// Frames may differ by this much (points) from rounding alone.
    public static let tolerance = 1.0

    /// nil when `now` is still the element the table listed; otherwise why
    /// not (the client reports any of these as `stale_target`).
    public static func changed(_ then: ElementSnapshot, _ now: ElementSnapshot?) -> String? {
        guard let now else { return "element gone" }
        if now.pid != then.pid { return "element in another process" }
        if now.role != then.role { return "role changed" }
        if now.name != then.name { return "label changed" }
        guard now.frame.count == 4, then.frame.count == 4 else { return "frame unknown" }
        for i in 0..<4 where abs(now.frame[i] - then.frame[i]) > tolerance { return "frame changed" }
        return nil
    }
}
