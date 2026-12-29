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

    func captureSource(onlyPID:pid_t? = nil) async throws -> (SCContentFilter, SCStreamConfiguration) {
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
        let filter:SCContentFilter
        if let onlyPID {
            guard let target=all.applications.first(where:{$0.processID==onlyPID}) else {throw Failure("教学应用已退出")}
            filter=SCContentFilter(display:display,including:[target],exceptingWindows:[])
        } else {
            filter=SCContentFilter(display:display,excludingApplications:own,exceptingWindows:hostContent)
        }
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
    var objectKey:String?
    var parentKey:String?
    var selected:Bool?
    var destination:String?
    var isTab=false
    var json: JSON {
        var row: JSON = ["role":snapshot.role,"text":String(snapshot.name.prefix(100)),"at":at,"box":box]
        if let layer { row["layer"] = layer }
        row["objectKey"]=objectKey; row["parentKey"]=parentKey
        row["selected"]=selected; row["destination"]=destination
        if isTab {row["tab"]=true}
        return row
    }

    func stillValid() -> Bool {
        if let destination, webAddress(node).map({String($0.absoluteString.hashValue)}) != destination {return false}
        if parentKey != nil {
            guard let url=fileLocation(node),
                  String(url.absoluteString.hashValue)==objectKey else {return false}
        }
        if let selected, !isTab, (attribute(node,kAXSelectedAttribute) as? Bool) != selected {return false}
        let now = controlSnapshot(node, pid:snapshot.pid, includeIcons:true)
        return now?.enabled == true && ElementCheck.changed(snapshot, now) == nil
    }
}

// Finder icon view exposes file-reference URLs. Their textual parent is
// always /.file/id=… and cannot identify a folder. Keep paths in process.
private func fileLocation(_ node:AXUIElement) -> URL? {
    guard let url=attribute(node,kAXURLAttribute) as? NSURL, url.isFileURL else {return nil}
    return url.filePathURL
}

private func controlSnapshot(_ node: AXUIElement, pid: pid_t, role knownRole: String? = nil, includeIcons:Bool=false) -> ElementSnapshot? {
    guard let role = knownRole ?? attribute(node,kAXRoleAttribute) as? String else { return nil }
    let icon = includeIcons && ["AXButton","AXMenuButton","AXPopUpButton","AXLink","AXSwitch"].contains(role)
    let title=attribute(node,kAXTitleAttribute) as? String ?? ""
    let description=title.isEmpty ? (attribute(node,kAXDescriptionAttribute) as? String ?? "") : ""
    var label=title.isEmpty ? description : title
    if label.isEmpty {
        if role=="AXStaticText" { label=attribute(node,kAXValueAttribute) as? String ?? "" }
        else if ["AXTextField","AXTextArea","AXComboBox"].contains(role) {
            label=attribute(node,kAXPlaceholderValueAttribute) as? String ?? "输入框"
        } else if icon {
            label=ElementContext.name(title:title,label:description,
                placeholder:attribute(node,kAXPlaceholderValueAttribute) as? String ?? "",
                help:attribute(node,kAXHelpAttribute) as? String ?? "")
        }
    }
    guard !label.isEmpty || icon,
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

func observedControls(_ window: AXUIElement, _ display: Display, localLayers: Bool = false, semantic:Bool=false,
                      document:((PageAnchor)->Void)?=nil, completed:((Bool)->Void)?=nil) -> [ObservedControl] {
    var pid: pid_t = 0
    guard AXUIElementGetPid(window,&pid) == .success else { return [] }
    // Bound traversal even when an app exposes its entire document or a cyclic AX tree.
    let deadline = ProcessInfo.processInfo.systemUptime + 0.65
    var result = [ObservedControl]()
    var clipped=false
    var queue: [(AXUIElement, ElementSnapshot?, String?)] = [(window,nil,nil)]
    var focusedLayer:AXUIElement?
    // Preserve access to the focused document even when a large sidebar
    // consumes the bounded breadth-first scan.
    if semantic, let focus=axElement(AXUIElementCreateApplication(pid),kAXFocusedUIElementAttribute),
       let owner=axElement(focus,kAXWindowAttribute),CFEqual(owner,window),
       attribute(window,kAXSubroleAttribute) as? String=="AXStandardWindow" {
        var current:AXUIElement?=focus
        for _ in 0..<16 {
            guard let node=current else{break}
            let role=attribute(node,kAXRoleAttribute) as? String ?? ""
            if localLayers && focusedLayer==nil &&
               ElementContext.layer(role:role,subrole:attribute(node,kAXSubroleAttribute) as? String ?? "") != nil {
                focusedLayer=node
            }
            if role=="AXWebArea",let r=elementRect(node),r.width>=260,r.height>=240 {
                queue.insert((node,nil,nil),at:0)
                break
            }
            current=axElement(node,kAXParentAttribute)
        }
    }
    // Collect the top and bottom controls of each visible document first
    // (titles and editors). Don't walk through hundreds of history rows.
    // Do not spend the scan budget on background document edges when the
    // focused element's nearest dialog/menu is already known.
    if let focusedLayer { queue.insert((focusedLayer,nil,nil),at:0) }
    else if semantic, localLayers,attribute(window,kAXSubroleAttribute) as? String=="AXStandardWindow",
       let bounds=elementRect(window),bounds.height>350 {
        var edges=[AXUIElement](),scanned=Set<AXUIElement>()
        let until=ProcessInfo.processInfo.systemUptime+0.3
        func scan(_ node:AXUIElement,_ depth:Int) {
            guard depth<48,edges.count<45,ProcessInfo.processInfo.systemUptime<until,scanned.insert(node).inserted else{return}
            if let r=elementRect(node) {
                guard r.intersects(bounds),r.minY<bounds.minY+bounds.height*0.095 ||
                    r.maxY>bounds.maxY-bounds.height*0.20 else{return}
            }
            let role=attribute(node,kAXRoleAttribute) as? String ?? ""
            let sub=attribute(node,kAXSubroleAttribute) as? String ?? ""
            guard !ElementContext.isSecure(role:role,subrole:sub),
                  ElementContext.layer(role:role,subrole:sub)==nil else{return}
            if ["AXTextArea","AXTextField","AXStaticText","AXSearchField"].contains(role) {
                edges.append(node)
                return
            }
            let children=attribute(node,kAXChildrenAttribute) as? [AXUIElement] ?? []
            for child in children.reversed().prefix(32){scan(child,depth+1)}
        }
        scan(window,0)
        queue.insert(contentsOf:edges.map{($0,nil,nil)},at:0)
    }
    var visited=Set<AXUIElement>()
    var index = 0
    while index < queue.count && result.count < 100 && ProcessInfo.processInfo.systemUptime < deadline {
        let (node,ancestor,inherited) = queue[index]
        index += 1
        if !visited.insert(node).inserted {continue}
        AXUIElementSetMessagingTimeout(node, 0.08)
        if let r=elementRect(node), !r.intersects(display.bounds) {clipped=true;continue}
        let role = attribute(node, kAXRoleAttribute) as? String ?? ""
        let subrole = attribute(node,kAXSubroleAttribute) as? String ?? ""
        if ElementContext.isSecure(role:role,subrole:subrole) { continue }
        if role=="AXWebArea", let document, let url=webAddress(node) {
            document(PageAnchor(document:url.absoluteString,title:attribute(node,kAXTitleAttribute) as? String ?? "",root:node))
        }
        let layer = localLayers ? (ElementContext.layer(role:role,subrole:subrole) ?? inherited) : nil
        let container = ["AXGroup","AXWindow","AXScrollArea","AXLayoutArea","AXSplitGroup"].contains(role)
        var owner = container ? ancestor : nil
        if !container, let snapshot = controlSnapshot(node,pid:pid,role:role,includeIcons:semantic), let center = snapshot.center,
           !snapshot.repeatsLabel(of:ancestor) {
            let point = CGPoint(x:center.x,y:center.y)
            let r=snapshot.frame
            let usableIcon=snapshot.enabled && (6...180).contains(r[2]) && (6...180).contains(r[3])
            if display.bounds.contains(point) && (!snapshot.name.isEmpty || usableIcon) {
                let box=display.box(CGRect(x:r[0],y:r[1],width:r[2],height:r[3]))
                var row=ObservedControl(node:node,snapshot:snapshot,at:display.pixel(point),box:box,layer:layer)
                if semantic {
                    row.isTab=role=="AXTab" || subrole=="AXTabButton"
                    if let id=attribute(node,kAXIdentifierAttribute) as? String, !id.isEmpty {
                        row.objectKey=String(id.hashValue)
                    }
                    if row.isTab || ["AXRow","AXCell","AXIcon","AXButton","AXRadioButton","AXCheckBox"].contains(role) {
                        row.selected=attribute(node,kAXSelectedAttribute) as? Bool
                        if row.isTab && row.selected==nil {row.selected=(attribute(node,kAXValueAttribute) as? NSNumber)?.boolValue}
                    }
                    if role=="AXLink" || row.isTab, let url=webAddress(node) {
                        row.destination=String(url.absoluteString.hashValue)
                        row.objectKey=row.destination
                    }
                    if ["AXRow","AXCell","AXIcon","AXImage"].contains(role), let url=fileLocation(node) {
                        row.objectKey=String(url.absoluteString.hashValue)
                        row.parentKey=String(url.deletingLastPathComponent().absoluteString.hashValue)
                        row.selected=attribute(node,kAXSelectedAttribute) as? Bool
                    }
                }
                result.append(row)
                if snapshot.ownsLabel { owner = snapshot }
            }
        }
        if queue.count < 500, let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] {
            let rows = children.prefix(500 - queue.count).map { ($0,owner,layer) }
            if layer != nil { queue.insert(contentsOf:rows,at:index) }
            else { queue += rows }
        }
    }
    completed?(!clipped && index==queue.count && queue.count<500 && result.count<100)
    return result
}

// Small, local-only crop made from the very same frame as the element
// table. Keep nearby labels for context. No second screenshot or new IDs.
func iconRegion(_ nodes:[ObservedControl], _ image:CGImage) -> JSON? {
    let layer=nodes.compactMap(\.layer).first
    let icons=nodes.filter { $0.layer==layer && $0.snapshot.name.isEmpty && $0.snapshot.enabled }
    guard (1...12).contains(icons.count) else {return nil}
    let bounds=CGRect(x:0,y:0,width:image.width,height:image.height)
    var region=CGRect.null
    for item in icons {
        let b=item.box
        guard b.count==4 else{return nil}
        let r=CGRect(x:b[0],y:b[1],width:b[2],height:b[3])
        guard bounds.contains(r) else{return nil}
        region=region.union(r)
    }
    let box=region.insetBy(dx:-36,dy:-28).intersection(bounds).integral
    guard box.width*box.height<min(360000,bounds.width*bounds.height*0.45),
          let crop=image.cropping(to:box),
          let data=NSBitmapImageRep(cgImage:crop).representation(using:.png,properties:[:]) else{return nil}
    return ["box":[Int(box.minX),Int(box.minY),Int(box.width),Int(box.height)],"image":data.base64EncodedString()]
}

// Limit web tasks to the live document. Toolbar fields, tab titles and bookmarks
// are not page controls. URLs and field values never enter the model prompt.
struct WebObservation {
    let anchor:PageAnchor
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

func webObservation(_ window:AXUIElement, _ display:Display, _ expected:String?, _ focus:AXUIElement?, semantic:Bool=false) -> WebObservation? {
    let deadline = ProcessInfo.processInfo.systemUptime + 0.5
    var queue = [window], i = 0
    while i < queue.count && ProcessInfo.processInfo.systemUptime < deadline {
        let node = queue[i]
        i += 1
        AXUIElementSetMessagingTimeout(node,0.08)
        if attribute(node,kAXRoleAttribute) as? String == "AXWebArea", let url = webAddress(node) {
            let candidates = observedControls(node, display,localLayers:semantic,semantic:semantic)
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
            let title=attribute(node,kAXTitleAttribute) as? String ?? ""
            return WebObservation(anchor:PageAnchor(document:url.absoluteString,title:title,root:node),controls:controls,page:[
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

// Cache a single local observation. FrameGate is sampled, so never assume
// that unreported cells are unchanged when reusing OCR for a decision.
struct TextSnapshot {
    let pixels:Data
    let stride:Int
    let width:Int
    let height:Int
    let rows:[JSON]

    static func read(_ image:CGImage, previous:TextSnapshot?,
                     recognize:(CGImage)throws->[JSON]) throws -> (rows:[JSON],cache:TextSnapshot?) {
        let stride=image.bytesPerRow, w=image.width, h=image.height
        guard image.bitsPerPixel==32, stride>=w*4, stride*h<=32*1024*1024,
              let data=image.dataProvider?.data, CFDataGetLength(data)>=stride*h else {
            return (try recognize(image),nil)
        }
        let bytes=data as Data
        func save(_ rows:[JSON]) -> ([JSON],TextSnapshot?) {
            (rows,rows.count<512 ? TextSnapshot(pixels:bytes,stride:stride,width:w,height:h,rows:rows):nil)
        }
        guard let old=previous, old.stride==stride, old.width==w, old.height==h else {
            return save(try recognize(image))
        }
        var first=h, last = -1
        bytes.withUnsafeBytes { a in old.pixels.withUnsafeBytes { b in
            for y in 0..<h where memcmp(a.baseAddress!+y*stride,b.baseAddress!+y*stride,w*4) != 0 {
                first=min(first,y); last=y
            }
        }}
        if last<0 {return (old.rows,old)}
        let lo=max(0,first-48), hi=min(h,last+49)
        guard hi-lo<h/2, let crop=image.cropping(to:CGRect(x:0,y:lo,width:w,height:hi-lo)) else {
            return save(try recognize(image))
        }
        var keep=[JSON]()
        for row in old.rows {
            guard let b=row["box"] as? [Int], b.count==4 else {return save(try recognize(image))}
            let top=b[1], bottom=b[1]+b[3]
            if top>=hi || bottom<=lo {keep.append(row)}
            else if top<lo || bottom>hi {return save(try recognize(image))}
        }
        for var row in try recognize(crop) {
            guard var b=row["box"] as? [Int], b.count==4, var p=row["at"] as? [Int], p.count==2,
                  (lo==0 || b[1]>2), (hi==h || b[1]+b[3]<hi-lo-2) else {return save(try recognize(image))}
            b[1]+=lo; p[1]+=lo
            row["box"]=b; row["at"]=p
            keep.append(row)
        }
        if keep.count>=512 {return save(try recognize(image))}
        return save(keep.sorted { a,b in
            let l=a["at"] as! [Int],r=b["at"] as! [Int]
            return (l[1],l[0]) < (r[1],r[0])
        })
    }
}

// Never reuse an old AX handle. Only reuse the projection after a fresh walk
// has independently checked content, geometry, layer and enabled state.
struct AXProjection {
    let snapshots:[ElementSnapshot]
    let layers:[String?]
    let semantic:[Int]
    let rows:[JSON]
    init(_ nodes:[ObservedControl], previous:AXProjection?) {
        snapshots=nodes.map(\.snapshot)
        layers=nodes.map(\.layer)
        semantic=nodes.map { n in
            var key=Hasher()
            key.combine(n.objectKey);key.combine(n.parentKey);key.combine(n.selected)
            key.combine(n.destination);key.combine(n.isTab)
            return key.finalize()
        }
        if let previous, snapshots==previous.snapshots, layers==previous.layers, semantic==previous.semantic {
            rows=previous.rows
        } else {rows=nodes.map(\.json)}
    }
}

struct CaptureScope:Equatable {
    let pid:pid_t
    let window:CGWindowID
    let display:CGDirectDisplayID
    let region:CGRect
    let width:Int
    let height:Int
    let generation:Int
    let layout:String
}

struct PageAnchor:Equatable {
    // Local comparisons only. Neither paths nor addresses cross the pipe.
    let document:String
    let title:String
    let root:AXUIElement
    static func ==(a:Self,b:Self)->Bool {
        a.document==b.document && a.title==b.title && CFEqual(a.root,b.root)
    }
    func current() -> Bool {
        let value=(attribute(root,kAXRoleAttribute) as? String)=="AXWebArea" ?
            webAddress(root)?.absoluteString : attribute(root,kAXDocumentAttribute) as? String
        return value==document && (attribute(root,kAXTitleAttribute) as? String ?? "")==title
    }
    static func read(_ window:AXUIElement) -> PageAnchor? {
        guard let doc=attribute(window,kAXDocumentAttribute) as? String, !doc.isEmpty else {return nil}
        return PageAnchor(document:doc,title:attribute(window,kAXTitleAttribute) as? String ?? "",root:window)
    }
}

struct ObservationCache {
    private(set) var scope:CaptureScope?
    private(set) var token=UUID().uuidString
    private(set) var pageRev=0, viewRev=0
    private(set) var anchor:PageAnchor?
    private var view:Int?
    var text:TextSnapshot?
    var ax:AXProjection?

    mutating func begin(_ scope:CaptureScope?, _ page:PageAnchor?, replaced:Bool) {
        if scope==nil || self.scope != scope {
            token=UUID().uuidString
            self.scope=scope
            anchor=nil
        }
        if page==nil || page != anchor || replaced {
            pageRev+=1
            anchor=page
            view=nil; text=nil; ax=nil
        }
    }
    mutating func updateView(_ signature:Int) {
        if signature != view {viewRev+=1;view=signature}
    }
}
