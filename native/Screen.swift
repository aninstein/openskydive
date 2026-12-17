import AppKit
import ScreenCaptureKit
import Vision

typealias JSON = [String: Any]
struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

struct Display {
    let id: CGDirectDisplayID
    let bounds: CGRect
    let width: Int
    let height: Int

    init(_ id: CGDirectDisplayID) {
        self.id = id
        let r = CGDisplayBounds(id)
        bounds = r
        let scale = min(1, 1600 / max(r.width, r.height))
        width = Int((r.width * scale).rounded())
        height = Int((r.height * scale).rounded())
    }

    // Model pixels have a top-left origin. Quartz uses global points, AppKit bottom-left points.
    func global(_ x: Int, _ y: Int) throws -> CGPoint {
        guard (0..<width).contains(x), (0..<height).contains(y) else { throw Failure("坐标超出快照范围") }
        return CGPoint(x: bounds.minX + CGFloat(x) * bounds.width / CGFloat(width),
                       y: bounds.minY + CGFloat(y) * bounds.height / CGFloat(height))
    }

    func pixel(_ p: CGPoint) -> [Int] {
        [Int((p.x - bounds.minX) * CGFloat(width) / bounds.width),
         Int((p.y - bounds.minY) * CGFloat(height) / bounds.height)]
    }

    func capture() async throws -> CGImage {
        let all = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = all.displays.first(where: { $0.displayID == id }) else { throw Failure("屏幕已断开") }
        let own = all.windows.filter { $0.owningApplication?.processID == getpid() }
        let filter = SCContentFilter(display: display, excludingWindows: own)
        let config = SCStreamConfiguration()
        config.width = width
        config.height = height
        config.showsCursor = false
        return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
    }

    func recognize(_ image: CGImage) throws -> [JSON] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).prefix(120).compactMap { item in
            guard let candidate = item.topCandidates(1).first else { return nil }
            let box = item.boundingBox
            return ["text": String(candidate.string.prefix(140)),
                    "at": [Int(box.midX * CGFloat(width)), Int((1-box.midY) * CGFloat(height))]]
        }
    }
}

func attribute(_ node: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(node, name as CFString, &value)
    return value
}

func axElement(_ node: AXUIElement, _ name: String) -> AXUIElement? {
    guard let v = attribute(node, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
    return (v as! AXUIElement)
}

func focusedWindow(_ pid: pid_t) -> AXUIElement? {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.15)
    return axElement(app, kAXFocusedWindowAttribute)
}

func secureInput(_ pid: pid_t) -> Bool {
    let app = AXUIElementCreateApplication(pid)
    guard let focus = axElement(app, kAXFocusedUIElementAttribute) else { return false }
    return attribute(focus, kAXSubroleAttribute) as? String == "AXSecureTextField"
}

func controls(_ window: AXUIElement, _ display: Display) -> [JSON] {
    // Bound traversal even when an app exposes its entire document or a cyclic AX tree.
    let deadline = ProcessInfo.processInfo.systemUptime + 0.65
    var result = [JSON]()
    var queue = [window]
    var index = 0
    while index < queue.count && result.count < 100 && ProcessInfo.processInfo.systemUptime < deadline {
        let node = queue[index]
        index += 1
        AXUIElementSetMessagingTimeout(node, 0.08)
        let role = attribute(node, kAXRoleAttribute) as? String ?? ""
        if role == "AXTextField" && attribute(node, kAXSubroleAttribute) as? String == "AXSecureTextField" { continue }
        if queue.count < 500, let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] {
            queue += children.prefix(500 - queue.count)
        }
        if ["AXGroup","AXWindow","AXScrollArea","AXLayoutArea","AXSplitGroup"].contains(role) { continue }
        let label = (attribute(node, kAXTitleAttribute) as? String)
            ?? (attribute(node, kAXDescriptionAttribute) as? String)
            ?? (role == "AXStaticText" ? attribute(node, kAXValueAttribute) as? String : nil)
        guard let label, !label.isEmpty,
              let pos = attribute(node, kAXPositionAttribute), CFGetTypeID(pos) == AXValueGetTypeID(),
              let size = attribute(node, kAXSizeAttribute), CFGetTypeID(size) == AXValueGetTypeID() else { continue }
        var point = CGPoint.zero
        var dimensions = CGSize.zero
        guard AXValueGetValue(pos as! AXValue, .cgPoint, &point),
              AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
              dimensions.width > 0, dimensions.height > 0 else { continue }
        let center = CGPoint(x: point.x + dimensions.width/2, y: point.y + dimensions.height/2)
        if display.bounds.contains(center) {
            result.append(["role": role, "text": String(label.prefix(100)), "at": display.pixel(center)])
        }
    }
    return result
}
