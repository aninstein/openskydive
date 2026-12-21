import AppKit
import ScreenCaptureKit
import Vision

struct Display {
    let id: CGDirectDisplayID
    let bounds: CGRect
    let width: Int
    let height: Int

    init(_ id: CGDirectDisplayID, region:CGRect?=nil, density:CGFloat?=nil) {
        self.id = id
        let r = region ?? CGDisplayBounds(id)
        bounds = r
        let scale = density ?? min(1, 1600 / max(1,r.width,r.height))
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

    func captureSource() async throws -> (SCContentFilter, SCStreamConfiguration) {
        let all = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = all.displays.first(where: { $0.displayID == id }) else { throw Failure("屏幕已断开") }
        // EdgeGlow belongs to the assistant process. Exclude it from the helper's
        // capture even if a new overlay is created after the stream has started.
        let hostID = sharedBundle
        let own = all.applications.filter { $0.processID == getpid() || $0.bundleIdentifier == hostID }
        let hostContent = all.windows.filter {
            $0.owningApplication?.bundleIdentifier == hostID && $0.owningApplication?.processID != getpid()
                && $0.title != "OpenSkydive · 关闭画板"
                && $0.windowLayer != Int(CGWindowLevelForKey(.overlayWindow))
        }
        let filter = SCContentFilter(display: display, excludingApplications: own, exceptingWindows: hostContent)
        let config = SCStreamConfiguration()
        let full=CGDisplayBounds(id)
        guard full.contains(bounds), width>0,height>0 else {throw Failure("截图区域已失效")}
        if bounds != full {config.sourceRect=bounds.offsetBy(dx:-full.minX,dy:-full.minY)}
        config.width = width
        config.height = height
        config.showsCursor = false
        return (filter,config)
    }

    func capture() async throws -> CGImage {
        let (filter,config) = try await captureSource()
        return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
    }

    func recognize(_ image: CGImage, detailed: Bool = false) throws -> [JSON] {
        try Self.readText(image, detailed:detailed)
    }

    static func readText(_ image: CGImage, detailed: Bool) throws -> [JSON] {
        let width=image.width, height=image.height
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: image).perform([request])
        // A dense sidebar can exhaust the ordinary preview before the active
        // conversation or editor. Detailed frames stay in the local planner.
        return (request.results ?? []).prefix(detailed ? 512 : 120).compactMap { item in
            guard let candidate = item.topCandidates(1).first else { return nil }
            let box = item.boundingBox
            var result: JSON = ["text": String(candidate.string.prefix(140)),
                    "at": [Int(box.midX * CGFloat(width)), Int((1-box.midY) * CGFloat(height))]]
            if detailed {
                result["box"] = [Int(box.minX * CGFloat(width)), Int((1-box.maxY) * CGFloat(height)),
                                 Int(box.width * CGFloat(width)), Int(box.height * CGFloat(height))]
            }
            return result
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
    return ElementContext.isSecure(role: attribute(focus,kAXRoleAttribute) as? String ?? "",
                                   subrole: attribute(focus,kAXSubroleAttribute) as? String ?? "")
}

// AX handles stay in the helper, never in a prompt or task trace.
struct ObservedControl {
    let node: AXUIElement
    let snapshot: ElementSnapshot
    let at: [Int]
    let box:[Int]
    var layer: String? = nil
    var json: JSON {
        var row: JSON = ["role":snapshot.role,"text":String(snapshot.name.prefix(100)),"at":at,"box":box]
        if let layer { row["layer"] = layer }
        return row
    }

    func stillValid() -> Bool {
        let now = controlSnapshot(node, pid:snapshot.pid)
        return now?.enabled == true && ElementCheck.changed(snapshot, now) == nil
    }
}

private func controlSnapshot(_ node: AXUIElement, pid: pid_t, role knownRole: String? = nil) -> ElementSnapshot? {
    guard let role = knownRole ?? attribute(node,kAXRoleAttribute) as? String else { return nil }
    let label = [kAXTitleAttribute,kAXDescriptionAttribute].lazy.compactMap { attribute(node,$0) as? String }.first { !$0.isEmpty }
        ?? (role == "AXStaticText" ? attribute(node, kAXValueAttribute) as? String : nil)
        ?? (["AXTextField","AXTextArea","AXComboBox"].contains(role) ? (attribute(node,kAXPlaceholderValueAttribute) as? String ?? "输入框") : nil)
    guard let label, !label.isEmpty,
          let pos = attribute(node, kAXPositionAttribute), CFGetTypeID(pos) == AXValueGetTypeID(),
          let size = attribute(node, kAXSizeAttribute), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    var dimensions = CGSize.zero
    guard AXValueGetValue(pos as! AXValue, .cgPoint, &point),
          AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
          dimensions.width > 0, dimensions.height > 0 else { return nil }
    return ElementSnapshot(role:role, name:label, frame:[point.x,point.y,dimensions.width,dimensions.height],
                           enabled:attribute(node,kAXEnabledAttribute) as? Bool ?? true,pid:pid)
}

func controls(_ window: AXUIElement, _ display: Display) -> [JSON] {
    observedControls(window,display).map(\.json)
}

// Electron often exposes both a named control and its child label. Only suppress
// the matching text under that actual control, never a sibling or a nearby label.
extension ElementSnapshot {
    var ownsLabel: Bool {
        ["AXRadioButton","AXButton","AXCheckBox","AXLink","AXMenuItem","AXTab","AXSwitch","AXHeading"].contains(role)
    }

    func repeatsLabel(of owner: ElementSnapshot?) -> Bool {
        guard role == "AXStaticText", let owner, owner.ownsLabel, pid == owner.pid,
              name == owner.name, let center, owner.frame.count == 4 else { return false }
        let f = owner.frame
        return CGRect(x:f[0], y:f[1], width:f[2], height:f[3]).contains(CGPoint(x:center.x,y:center.y))
    }
}

func observedControls(_ window: AXUIElement, _ display: Display, localLayers: Bool = false) -> [ObservedControl] {
    var pid: pid_t = 0
    guard AXUIElementGetPid(window,&pid) == .success else { return [] }
    // Bound traversal even when an app exposes its entire document or a cyclic AX tree.
    let deadline = ProcessInfo.processInfo.systemUptime + 0.65
    var result = [ObservedControl]()
    var queue: [(AXUIElement, ElementSnapshot?, String?)] = [(window,nil,nil)]
    var index = 0
    while index < queue.count && result.count < 100 && ProcessInfo.processInfo.systemUptime < deadline {
        let (node,ancestor,inherited) = queue[index]
        index += 1
        AXUIElementSetMessagingTimeout(node, 0.08)
        if let r=elementRect(node), !r.intersects(display.bounds) {continue}
        let role = attribute(node, kAXRoleAttribute) as? String ?? ""
        let subrole = attribute(node,kAXSubroleAttribute) as? String ?? ""
        if ElementContext.isSecure(role:role,subrole:subrole) { continue }
        let layer = localLayers ? (ElementContext.layer(role:role,subrole:subrole) ?? inherited) : nil
        let container = ["AXGroup","AXWindow","AXScrollArea","AXLayoutArea","AXSplitGroup"].contains(role)
        var owner = container ? ancestor : nil
        if !container, let snapshot = controlSnapshot(node,pid:pid,role:role), let center = snapshot.center,
           !snapshot.repeatsLabel(of:ancestor) {
            let point = CGPoint(x:center.x,y:center.y)
            if display.bounds.contains(point) {
                let r=snapshot.frame
                let box=display.box(CGRect(x:r[0],y:r[1],width:r[2],height:r[3]))
                result.append(ObservedControl(node:node,snapshot:snapshot,at:display.pixel(point),box:box,layer:layer))
                if snapshot.ownsLabel { owner = snapshot }
            }
        }
        if queue.count < 500, let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] {
            let rows = children.prefix(500 - queue.count).map { ($0,owner,layer) }
            if layer != nil { queue.insert(contentsOf:rows,at:index) }
            else { queue += rows }
        }
    }
    return result
}

// Limit web tasks to the live document. Toolbar fields, tab titles and bookmarks
// are not page controls. URLs and field values never enter the model prompt.
struct WebObservation {
    let controls: [ObservedControl]
    let page: JSON
}

private func webAddress(_ node:AXUIElement) -> URL? {
    let raw = attribute(node,kAXURLAttribute)
    guard let url = (raw as? URL) ?? (raw as? String).flatMap({ URL(string:$0) }),
          ["http","https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil,
          url.user == nil, url.password == nil else {return nil}
    return url
}

func webObservation(_ window:AXUIElement, _ display:Display, _ expected:String?, _ focus:AXUIElement?) -> WebObservation? {
    let deadline = ProcessInfo.processInfo.systemUptime + 0.5
    var queue = [window], i = 0
    while i < queue.count && ProcessInfo.processInfo.systemUptime < deadline {
        let node = queue[i]
        i += 1
        AXUIElementSetMessagingTimeout(node,0.08)
        if attribute(node,kAXRoleAttribute) as? String == "AXWebArea", let url = webAddress(node) {
            let candidates = observedControls(node, display)
            let controls = candidates.filter { $0.snapshot.role != "AXWebArea" && $0.snapshot.enabled }
            let items:[JSON] = controls.map { item in
                var row = item.json
                if ["AXTextField","AXTextArea","AXComboBox"].contains(item.snapshot.role) {
                    let value = attribute(item.node,kAXValueAttribute) as? String
                    row["empty"] = value == ""
                    row["focused"] = focus.map { CFEqual($0,item.node) } ?? false
                    if let expected { row["matches"] = value == expected }
                }
                if item.snapshot.role == "AXLink", let target = webAddress(item.node) {
                    row["destination"] = String(target.absoluteString.hashValue)
                    row["host"] = target.host
                }
                return row
            }
            return WebObservation(controls:controls,page:[
                "host":url.host ?? "", "id":String(url.absoluteString.hashValue),
                "title":String((attribute(node,kAXTitleAttribute) as? String ?? "").prefix(180)),
                "items":items
            ])
        }
        if queue.count < 450, let children = attribute(node,kAXChildrenAttribute) as? [AXUIElement] {
            queue += children.prefix(450-queue.count)
        }
    }
    return nil
}

// Resolve “this game” from the foreground browser only. Never transfer a login,
// fragment or query into a temporary profile. Do not inspect page controls.
@MainActor func currentPublicPage() throws -> String {
    guard let app = NSWorkspace.shared.frontmostApplication,
          ["com.google.Chrome", "com.apple.Safari"].contains(app.bundleIdentifier ?? ""),
          let window = focusedWindow(app.processIdentifier) else { throw Failure("请切到游戏所在的浏览器窗口") }
    var queue = [window], i = 0
    let deadline = ProcessInfo.processInfo.systemUptime + 0.8
    while i < queue.count && ProcessInfo.processInfo.systemUptime < deadline {
        let node = queue[i]
        i += 1
        AXUIElementSetMessagingTimeout(node, 0.08)
        if attribute(node,kAXRoleAttribute) as? String == "AXWebArea" {
            guard let url = webAddress(node), url.query == nil, url.fragment == nil,
                  url.scheme == "https", url.absoluteString.count <= 512 else { break }
            return url.absoluteString
        }
        if queue.count < 450, let children = attribute(node,kAXChildrenAttribute) as? [AXUIElement] {
            queue += children.prefix(450-queue.count)
        }
    }
    throw Failure("请提供公开游戏网址")
}
