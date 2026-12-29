// Approximate Labs OpenSkydive 2f2d22d, SkydiveCore/Executor.swift and
// ActionProtocol.swift. Apache-2.0, see src/official_motor/LICENSE and NOTICE.
// Adapted for cooperative main-actor timing, ownership checks and JSON chunks.
import Foundation

public let mouseButtons: Set<String> = ["LMB", "RMB", "MMB"]
public let motorModifierKeys: Set<String> = ["ctrl", "ctrlright", "alt", "altright", "shift", "shiftright"]

public enum ChunkMode: String, Sendable, Decodable {
    case moveOrKey = "move_or_key"
    case clickAlign = "click_align"
    case dragStart = "drag_start"
    case dragContinue = "drag_continue"
    case dragEnd = "drag_end"

    /// A short word for people.
    public var label: String {
        switch self {
        case .moveOrKey: return "move"
        case .clickAlign: return "click"
        case .dragStart: return "press"
        case .dragContinue: return "hold"
        case .dragEnd: return "release"
        }
    }
}

/// Per-slice execution plan for one chunk, in screen units.
public struct ChunkPlan: Equatable, Sendable, Decodable {
    public var dx: [Int]
    public var dy: [Int]
    public var wheel: [Int]
    public var keys: [Set<String>]
    public var pressBefore: [Bool]
    public var mode: ChunkMode
}



/// What a platform has to provide so chunks can be played on it.
/// Coordinates are in the platform's input units with (0, 0) at the top-left.
@MainActor public protocol InputDevice: AnyObject {
    func check() throws
    func screenSize() -> (width: Int, height: Int)
    func cursorPosition() -> (x: Int, y: Int)
    func moveTo(x: Int, y: Int)
    func button(_ name: String, down: Bool)
    func key(_ name: String, down: Bool)
    /// Positive scrolls up.
    func scroll(clicks: Int)
}

/// Plays action chunks on an input device and tracks what is physically held.
///
/// Keys and buttons stay held across chunk boundaries when consecutive chunks
/// keep them down (that is how drags work), so call `releaseAll()` whenever the
/// control loop stops for any reason.
///
/// Safe to hand between threads: what it remembers is behind a lock, and the
/// loop only ever plays one chunk at a time.
@MainActor public final class ChunkExecutor: @unchecked Sendable {
    public let device: InputDevice
    public var sliceSeconds: Double
    public var allowKeyboard: Bool
    public var dryRun: Bool

    private var held = Set<String>()
    private let lock = NSLock()
    private var aborted = false
    private var expected: (x: Int, y: Int)?
    /// Where the pointer should be after our own last move.
    public var expectedCursor: (x: Int, y: Int)? {
        lock.lock(); defer { lock.unlock() }
        return expected
    }

    private func setExpected(_ point: (x: Int, y: Int)) {
        lock.lock(); expected = point; lock.unlock()
    }

    public init(device: InputDevice, sliceSeconds: Double = 0.022, allowKeyboard: Bool = true, dryRun: Bool = false) {
        self.device = device
        self.sliceSeconds = sliceSeconds
        self.allowKeyboard = allowKeyboard
        self.dryRun = dryRun
    }

    public var heldKeys: Set<String> { lock.lock(); defer { lock.unlock() }; return held }
    public var mouseHeld: Bool { !heldKeys.isDisjoint(with: mouseButtons) }

    public func resetExpectedCursor() {
        setExpected(device.cursorPosition())
    }

    /// Ask a running `execute` to stop at the next slice boundary.
    public func abort() { lock.lock(); aborted = true; lock.unlock() }
    public func clearAbort() { lock.lock(); aborted = false; lock.unlock() }
    private var isAborted: Bool { lock.lock(); defer { lock.unlock() }; return aborted }

    private func emit(_ name: String, down: Bool) {
        guard !dryRun else { return }
        if mouseButtons.contains(name) {
            device.button(name, down: down)
        } else {
            device.key(name, down: down)
        }
    }

    private func pressOrder(_ keys: Set<String>) -> [String] {
        keys.sorted { (motorModifierKeys.contains($0) ? 0 : 1, $0) < (motorModifierKeys.contains($1) ? 0 : 1, $1) }
    }

    private func releaseOrder(_ keys: Set<String>) -> [String] {
        keys.sorted { (motorModifierKeys.contains($0) ? 1 : 0, $0) < (motorModifierKeys.contains($1) ? 1 : 0, $1) }
    }

    /// Play one chunk. Returns false if it was aborted part-way.
    @discardableResult
    public func execute(_ plan: ChunkPlan) async throws -> Bool {
        let screen = device.screenSize()
        let keySets = plan.keys.map { allowKeyboard ? $0 : $0.intersection(mouseButtons) }
        for (i, keys) in keySets.enumerated() {
            try Task.checkCancellation()
            try device.check()
            if isAborted { releaseAll(); return false }
            let started = Date()

            // A character key still held from the previous chunk that is not
            // held through the start of this one is a new keystroke.
            var repress = Set<String>()
            if i == 0 {
                for k in heldKeys.intersection(keys) where !mouseButtons.contains(k) && !motorModifierKeys.contains(k) {
                    var lead = 0
                    for ks in keySets { if ks.contains(k) { lead += 1 } else { break } }
                    if lead < 3 { repress.insert(k) }
                }
            }

            let current = heldKeys
            for k in releaseOrder(current.subtracting(keys).union(repress)) {
                emit(k, down: false)
                setHeld(k, false)
            }
            var toPress = pressOrder(keys.subtracting(heldKeys).union(repress))

            if plan.pressBefore[i] {
                for k in toPress { emit(k, down: true); setHeld(k, true) }
                toPress = []
            }

            let dx = plan.dx[i], dy = plan.dy[i]
            if dx != 0 || dy != 0 {
                let from = dryRun ? (expectedCursor ?? device.cursorPosition()) : device.cursorPosition()
                let nx = min(max(from.x + dx, 0), screen.width - 1)
                let ny = min(max(from.y + dy, 0), screen.height - 1)
                if !dryRun { device.moveTo(x: nx, y: ny) }
                setExpected((nx, ny))
            }

            for k in toPress { emit(k, down: true); setHeld(k, true) }

            if plan.wheel[i] != 0 && !dryRun { device.scroll(clicks: plan.wheel[i]) }

            let remaining = sliceSeconds - Date().timeIntervalSince(started)
            if remaining > 0 { try await Task.sleep(for: .seconds(remaining)) }
        }
        try device.check()
        if isAborted { releaseAll(); return false }
        return true
    }

    private func setHeld(_ key: String, _ down: Bool) {
        lock.lock()
        if down { held.insert(key) } else { held.remove(key) }
        lock.unlock()
    }

    /// Release every key and button this executor is holding.
    public func releaseAll() {
        for k in releaseOrder(heldKeys) {
            emit(k, down: false)
            setHeld(k, false)
        }
    }
}
