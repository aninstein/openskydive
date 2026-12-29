import AppKit

// All public coordinates use the same snapshot pixels as Action. Keep local
// paths and AX objects inside the helper, including when a Dock item is hidden.
func elementRect(_ node:AXUIElement) -> CGRect? {
    guard let pos=attribute(node,kAXPositionAttribute), CFGetTypeID(pos)==AXValueGetTypeID(),
          let size=attribute(node,kAXSizeAttribute), CFGetTypeID(size)==AXValueGetTypeID() else {return nil}
    var p=CGPoint.zero, s=CGSize.zero
    guard AXValueGetValue(pos as! AXValue,.cgPoint,&p), AXValueGetValue(size as! AXValue,.cgSize,&s),
          s.width>0, s.height>0 else {return nil}
    return CGRect(origin:p,size:s)
}

extension Display {
    func box(_ rect:CGRect) -> [Int] {
        let clipped=rect.intersection(bounds)
        guard !clipped.isEmpty, !clipped.isNull else {return []}
        let a=pixel(clipped.origin), b=pixel(CGPoint(x:clipped.maxX,y:clipped.maxY))
        return a+[b[0]-a[0],b[1]-a[1]]
    }
}

private func childrenOf(_ node:AXUIElement) -> [AXUIElement] {
    attribute(node,kAXChildrenAttribute) as? [AXUIElement] ?? []
}

private func hitElement(_ point:CGPoint) -> AXUIElement? {
    var node:AXUIElement?
    AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&node)
    return node
}

struct DockIcon {
    let node:AXUIElement
    let name:String
    let url:URL?
    let rect:CGRect
    var center:CGPoint { CGPoint(x:rect.midX,y:rect.midY) }
    var launcher:Bool { ["Apps.app","Launchpad.app"].contains(url?.lastPathComponent ?? "") }
    var bundle:String? { url.flatMap { Bundle(url:$0)?.bundleIdentifier } }
    func hit() -> Bool {
        guard let actual=hitElement(center),CFEqual(node,actual),
              attribute(actual,kAXTitleAttribute) as? String==name,
              attribute(actual,kAXURLAttribute) as? URL==url else {return false}
        return true
    }

    static func read(on screen:DisplayLayout.Tile?=nil) -> [DockIcon] {
        guard let proc=NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.dock").first else {return []}
        let root=AXUIElementCreateApplication(proc.processIdentifier)
        AXUIElementSetMessagingTimeout(root,0.08)
        return childrenOf(root).flatMap(childrenOf).prefix(100).compactMap { n in
            guard let rect=elementRect(n),
                  screen.map({$0.rect.contains(CGPoint(x:rect.midX,y:rect.midY))}) ?? true,
                  attribute(n,kAXRoleAttribute) as? String=="AXDockItem",
                  let name=attribute(n,kAXTitleAttribute) as? String,!name.isEmpty else {return nil}
            let url=attribute(n,kAXURLAttribute) as? URL
            // Never collect minimized document titles or recent files.
            guard url?.pathExtension=="app" || attribute(n,kAXSubroleAttribute) as? String=="AXTrashDockItem" else{return nil}
            return DockIcon(node:n,name:name,url:url,rect:rect)
        }
    }
}

struct AppGrid {
    let field:AXUIElement
    let results:[(String,AXUIElement)]
    static func read() -> AppGrid? {
        guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.campo").first,
              let win=(attribute(AXUIElementCreateApplication(app.processIdentifier),kAXWindowsAttribute) as? [AXUIElement])?.first
        else {return nil}
        var nodes=[win], index=0, field:AXUIElement?, results=[(String,AXUIElement)]()
        let deadline=ProcessInfo.processInfo.systemUptime+0.25
        while index<nodes.count && ProcessInfo.processInfo.systemUptime<deadline {
            let n=nodes[index]; index+=1
            let role=attribute(n,kAXRoleAttribute) as? String
            if role=="AXTextField" {field=n}
            let children=childrenOf(n)
            if role=="AXCell",let label=children.first(where:{attribute($0,kAXRoleAttribute) as? String=="AXStaticText"}),
               let name=attribute(label,kAXValueAttribute) as? String,
               let icon=children.first(where:{attribute($0,kAXRoleAttribute) as? String=="AXImage"}) {
                results.append((name,icon))
            } else {nodes += children.prefix(280-nodes.count)}
        }
        guard let field,let r=elementRect(field),let hit=hitElement(CGPoint(x:r.midX,y:r.midY)), isSearch(hit) else{return nil}
        return AppGrid(field:field,results:results)
    }
    static func isSearch(_ node:AXUIElement) -> Bool {
        var pid:pid_t=0
        AXUIElementGetPid(node,&pid)
        return NSRunningApplication(processIdentifier:pid)?.bundleIdentifier=="com.apple.campo" &&
            ["AXTextArea","AXTextField"].contains(attribute(node,kAXRoleAttribute) as? String ?? "") &&
            attribute(node,kAXSubroleAttribute) as? String != "AXSecureTextField"
    }
}

func desktopMap(_ display:Display, goal:String, pid:pid_t) -> JSON {
    let all=goal.range(of:"Dock|程序坞|软件栏|应用列表|所有应用|所有窗口|桌面感知|app list|all windows",options:[.regularExpression,.caseInsensitive]) != nil
    let wanted:(String)->Bool = {all || goal.localizedCaseInsensitiveContains($0)}
    let dock:[JSON]=DockIcon.read().filter{display.bounds.contains($0.center) && (wanted($0.name) || $0.launcher)}.map { item in
        var row:JSON=["name":item.name,"launcher":item.launcher,"visible":false]
        if let id=item.bundle {row["bundle"]=id}
        if display.bounds.contains(item.center),item.hit(){
            row["visible"]=true;row["at"]=display.pixel(item.center);row["box"]=display.box(item.rect)
        }
        return row
    }
    let windows=(CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [JSON] ?? [])
        .compactMap { w -> JSON? in
            guard w[kCGWindowLayer as String] as? Int==0,let owner=w[kCGWindowOwnerName as String] as? String,
                  let process=w[kCGWindowOwnerPID as String] as? pid_t,process==pid || wanted(owner),
                  let bounds=w[kCGWindowBounds as String] as? JSON,let rect=CGRect(dictionaryRepresentation:bounds as CFDictionary),
                  display.bounds.intersects(rect) else {return nil}
            return ["app":owner,"box":display.box(rect),"frontApp":process==pid]
        }
    var map:JSON=["dock":dock,"windows":Array(windows.prefix(25))]
    if let grid=AppGrid.read(),let r=elementRect(grid.field),display.bounds.contains(r) {
        let matches:[JSON]=grid.results.compactMap { name,node in
            guard let rect=elementRect(node),display.bounds.contains(rect),wanted(name),let hit=hitElement(CGPoint(x:rect.midX,y:rect.midY)),CFEqual(hit,node) else{return nil}
            return ["name":name,"box":display.box(rect)]
        }
        map["appGrid"]=["search":display.box(r),"items":matches] as JSON
    }
    return map
}

// A route is successful only after the target has a foreground window.
// The canonical install takes precedence over registered copies in backups.
@MainActor enum AppNavigation {
    static func installed(_ id:String) -> URL? {
        let urls=NSWorkspace.shared.urlsForApplications(withBundleIdentifier:id)
        let roots=OpenTarget.appDirectories(home:NSHomeDirectory())
        for root in roots {
            let hits=urls.filter{$0.deletingLastPathComponent().path==root && Bundle(url:$0)?.bundleIdentifier==id}
            if hits.count==1 {return hits[0]}
        }
        return NSWorkspace.shared.urlForApplication(withBundleIdentifier:id)
    }

    // Same-name app copies can remain registered after an upgrade. Compare
    // visible icons locally. An ambiguous or weak match is never clicked.
    static func iconMatch(_ nodes:[AXUIElement], installed:URL?, display:Display) async -> AXUIElement? {
        guard nodes.count>1,nodes.count<=8,let installed,CGPreflightScreenCaptureAccess(),
              let screen=try? await display.capture(),
              let icon=NSWorkspace.shared.icon(forFile:installed.path).cgImage(forProposedRect:nil,context:nil,hints:nil)
        else{return nil}
        func sample(_ image:CGImage) -> [UInt8]? {
            var bytes=[UInt8](repeating:0,count:16*16*4)
            return bytes.withUnsafeMutableBytes { ptr -> [UInt8]? in
                guard let c=CGContext(data:ptr.baseAddress,width:16,height:16,bitsPerComponent:8,bytesPerRow:64,
                                      space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)
                else{return nil}
                c.interpolationQuality = .high
                c.draw(image,in:CGRect(x:0,y:0,width:16,height:16))
                return Array(ptr)
            }
        }
        guard let ref=sample(icon) else{return nil}
        var scores=[(AXUIElement,Int)]()
        for node in nodes {
            guard let rect=elementRect(node),display.bounds.contains(rect) else{return nil}
            let r=display.box(rect)
            guard let crop=screen.cropping(to:CGRect(x:r[0],y:r[1],width:r[2],height:r[3])),let image=sample(crop) else{return nil}
            var sum=0,count=0
            for i in stride(from:0,to:ref.count,by:4) where ref[i+3]>220 {
                for c in i...i+2 {sum+=abs(Int(ref[c])-Int(image[c]));count+=1}
            }
            guard count>180 else{return nil}
            scores.append((node,sum/count))
        }
        scores.sort{$0.1<$1.1}
        guard scores[0].1<50,scores[1].1-scores[0].1>=16 else{return nil}
        return scores[0].0
    }

    static func verified(_ id:String) -> Bool {
        guard let app=NSWorkspace.shared.frontmostApplication,!app.isTerminated,
              app.bundleIdentifier==id || (id=="com.docker.docker" && app.bundleIdentifier=="com.electron.dockerdesktop")
        else{return false}
        if !AXIsProcessTrusted(){return true}
        return focusedWindow(app.processIdentifier) != nil
    }

    static func launch(_ id:String, name:String, panel:Controls) async throws -> JSON {
        let layout=panel.route?.layout ?? DisplayLayout.current()
        let start=panel.route?.id ?? layout.primary
        let strict=panel.route?.dockOnly == true
        let pinned=panel.route?.locked == true || panel.route?.explicit == true
        var clickedOn:CGDirectDisplayID?
        var clickPoint:CGPoint?
        func permitted(_ tile:DisplayLayout.Tile) -> Bool { !pinned || tile.id==start }
        let installedURL=installed(id)
        var attempts=[String]()
        func check() async throws {
            try await panel.check()
            guard layout==DisplayLayout.current(), panel.route?.current() != false,
                  (CGSessionCopyCurrentDictionary() as? JSON)?["CGSSessionScreenIsLocked"] as? Bool != true
            else {throw Failure("屏幕已变化，请重新观察")}
        }
        func wait(_ ms:Int) async throws {
            try await Task.sleep(for:.milliseconds(ms))
            try await check()
        }
        func receipt(_ route:String) -> JSON {
            let window=NSWorkspace.shared.frontmostApplication.flatMap{focusedWindow($0.processIdentifier)}.flatMap(elementRect)
            let actual=window.flatMap{layout.owner($0)?.id}
            if pinned && actual != start {return ["status":"display-restricted","completed":0,"attempts":attempts]}
            var result:JSON=["status":"opened","completed":1,"route":route,"attempts":attempts,"bundle":id,
              "verifiedBy":AXIsProcessTrusted() ? "foreground-window":"foreground-app","startDisplay":Int(start)]
            if let actual {result["windowDisplay"]=Int(actual)}
            if let clickedOn, let clickPoint {
                result["inputDisplay"]=Int(clickedOn)
                result["globalPoint"]=[clickPoint.x,clickPoint.y]
                result["displayReason"]=route=="dock" ? "dock" : "app-search"
            }
            return result
        }
        func verify(_ rounds:Int) async throws -> Bool {
            var activated=false
            for tick in 0..<rounds {
                try await wait(125)
                if verified(id) {return true}
                // Docker's menu extra and its Dashboard have separate bundle IDs.
                // Focus only a matching UI inside the resolved installation.
                if tick>=4,!activated,id=="com.docker.docker",let root=installedURL,
                   let ui=NSRunningApplication.runningApplications(withBundleIdentifier:"com.electron.dockerdesktop")
                       .first(where:{$0.bundleURL?.path.hasPrefix(root.path+"/Contents/")==true}) {
                    activated=true
                    attempts.append("focus-window")
                    _=ui.activate(options:[.activateAllWindows])
                }
            }
            return false
        }
        func click(_ p:CGPoint, valid:()->Bool) async throws -> Bool {
            guard let tile=layout.tiles.first(where:{$0.rect.contains(p)}),permitted(tile),valid() else{return false}
            panel.activityLink?.screen=layout.label(tile.id)
            panel.moveAside(p)
            let duration=panel.pointer.fly(to:p)
            try await Task.sleep(for:.seconds(duration))
            try await check()
            guard !panel.covers(p),valid() else{return false}
            try InputDispatch.mouse(.mouseMoved,p)
            try await wait(75)
            guard valid(),!panel.covers(p),let now=CGEvent(source:nil)?.location,hypot(now.x-p.x,now.y-p.y)<4 else{return false}
            panel.pointer.press()
            try InputDispatch.mouse(.leftMouseDown,p);try InputDispatch.release()
            clickedOn=tile.id; clickPoint=p
            return true
        }
        func dockClick(_ match:(DockIcon)->Bool) async throws -> Bool {
            guard let first=DockIcon.read(on:panel.route?.locked==true ? layout.tile(start):nil).first(where:match) else{return false}
            // Hidden Dock items sit outside the work area. Reveal at the nearest
            // edge of the Dock's own display, never the primary screen's edge.
            guard let tile=layout.nearest(first.center), permitted(tile) else{return false}
            panel.activityLink?.screen=layout.label(tile.id)
            if !tile.rect.contains(first.center) || !first.hit() {
                let b=tile.rect
                let edge=CGPoint(x:min(max(first.center.x,b.minX),b.maxX-1),y:min(max(first.center.y,b.minY),b.maxY-1))
                guard !b.contains(first.center) else{return false}
                for _ in 0..<6 {
                    try await check()
                    let event=CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:edge,mouseButton:.left)
                    event?.setIntegerValueField(.mouseEventDeltaY,value:edge.y>=b.maxY-1 ? 4:0)
                    event?.setIntegerValueField(.mouseEventDeltaX,value:edge.x>=b.maxX-1 ? 4:edge.x<=b.minX ? -4:0)
                    try InputDispatch.single(event)
                    try await wait(65)
                }
                try await wait(260)
            }
            guard let icon=DockIcon.read(on:panel.route?.locked==true ? layout.tile(start):nil).first(where:match) else{return false}
            return try await click(icon.center,valid:icon.hit)
        }
        try await check()
        if !strict && pinned && AXIsProcessTrusted() {
            let candidates=DesktopWindow.resolved(DesktopWindow.visible(layout).filter {
                $0.screen==start && NSRunningApplication(processIdentifier:$0.pid)?.bundleIdentifier==id
            })
            if candidates.count>1 {throw Failure("目标屏有多个匹配窗口，请指定目标窗口")}
            if let w=candidates.first,let app=NSRunningApplication(processIdentifier:w.pid) {
                let list=attribute(AXUIElementCreateApplication(w.pid),kAXWindowsAttribute) as? [AXUIElement] ?? []
                let hits=list.filter{elementRect($0).map(w.matches)==true}
                guard hits.count==1 else {throw Failure("无法核对指定屏窗口")}
                try await check()
                attempts.append("focus-window")
                try panel.ownership?.check()
                CommandTiming.current?.dispatched()
                AXUIElementPerformAction(hits[0],kAXRaiseAction as CFString)
                if !app.isActive {_=app.activate(options:[])}
                for _ in 0..<12 {
                    try await wait(60)
                    if verified(id), focusedWindow(w.pid).flatMap(elementRect).map(w.matches)==true {return receipt("window")}
                }
                throw Failure("目标屏窗口未获得焦点")
            }
        }
        if !strict && !pinned && verified(id) {return receipt("foreground")}
        // A unique, already visible app window can be raised without
        // revealing the Dock or opening a second copy of the application.
        if !strict && !pinned && AXIsProcessTrusted(),
           panel.originalGoal.range(of:"程序坞|鼠标|键盘|Dock|Finder|访达中|应用列表|图标|演示|示范|教我",options:.caseInsensitive)==nil {
            let running=NSRunningApplication.runningApplications(withBundleIdentifier:id).filter{
                !$0.isTerminated && !$0.isHidden &&
                (installedURL==nil || $0.bundleURL?.standardizedFileURL==installedURL?.standardizedFileURL)
            }
            if running.count==1,let app=running.first {
                let candidates=DesktopWindow.resolved(DesktopWindow.visible(layout).filter{$0.pid==app.processIdentifier})
                if let focus=focusedWindow(app.processIdentifier), let rect=elementRect(focus),
                   candidates.filter({$0.matches(rect)}).count==1 {
                    try await check()
                    try panel.ownership?.check()
                    attempts.append("focus-window")
                    if app.activate(options:[]) {
                        CommandTiming.current?.dispatched()
                        for _ in 0..<14 {
                            try await wait(50)
                            if verified(id),focusedWindow(app.processIdentifier).map({CFEqual($0,focus)})==true {
                                return receipt("window")
                            }
                        }
                        throw Failure("目标应用正在切换，请重新观察")
                    }
                }
            }
        }
        if AXIsProcessTrusted() {
            attempts.append("dock")
            panel.show("在程序坞查找 "+name)
            let clicked=try await dockClick { icon in
                icon.bundle==id && (installedURL==nil || icon.url?.standardizedFileURL==installedURL?.standardizedFileURL)
            }
            if clicked {
                attempts.append("dock-click")
                if try await verify(20) {return receipt("dock")}
            }
            if strict {return ["status":"dock-missed","completed":0,"attempts":attempts]}
            if !clicked && panel.route?.locked != true && (2...48).contains(name.count) && name.range(of:#"^[\p{L}\p{N} ]+$"#,options:.regularExpression) != nil {
                attempts.append("app-search")
                panel.show("在应用列表搜索 "+name)
                if AppGrid.read()==nil {
                    _ = try await dockClick { $0.launcher && $0.url?.lastPathComponent=="Apps.app" }
                    try await wait(450)
                }
                if let grid=AppGrid.read(),let rect=elementRect(grid.field),let owner=layout.owner(rect),permitted(owner) {
                    let p=CGPoint(x:rect.midX,y:rect.midY)
                    func field() -> AXUIElement? {
                        guard let node=hitElement(p),AppGrid.isSearch(node) else{return nil}
                        return node
                    }
                    if try await click(p,valid:{field() != nil}) {
                        try await wait(120)
                        guard field() != nil else {throw Failure("应用搜索框已变化")}
                        try keyboard(0,flags:.maskCommand)
                        try await wait(100)
                        guard let selected=field(),
                              let old=attribute(selected,kAXValueAttribute) as? String,
                              old.isEmpty || attribute(selected,kAXSelectedTextAttribute) as? String==old
                        else {throw Failure("应用搜索框焦点已变化")}
                        for c in name {
                            guard field() != nil else{throw Failure("应用搜索框已关闭")}
                            try keyboard(0,units:Array(String(c).utf16))
                            try await wait(32)
                        }
                        try await wait(450)
                        guard let typed=field(),attribute(typed,kAXValueAttribute) as? String==name,
                              let results=AppGrid.read() else {throw Failure("未核实应用搜索结果")}
                        let hits=results.results.filter{$0.0.caseInsensitiveCompare(name) == .orderedSame}
                        var candidate=hits.count==1 ? hits[0].1 : nil
                        if hits.count>1 {
                            attempts.append("icon-match")
                            candidate=await iconMatch(hits.map{$0.1},installed:installedURL,display:Display(owner.id))
                        }
                        if let candidate,let box=elementRect(candidate) {
                            let q=CGPoint(x:box.midX,y:box.midY)
                            if try await click(q,valid:{
                                guard let actual=hitElement(q),CFEqual(actual,candidate),
                                      let node=field(),attribute(node,kAXValueAttribute) as? String==name else{return false}
                                return true
                            }) {
                                attempts.append("result-click")
                                if try await verify(24) {return receipt("app-search")}
                            }
                        }
                        for _ in 0..<2 {
                            guard field() != nil else {break}
                            try keyboard(53)
                            try await wait(200)
                        }
                    }
                }
            }
        }
        try await check()
        if strict || pinned {return ["status":strict ? "dock-missed":"display-restricted","completed":0,"attempts":attempts]}
        if verified(id){return receipt("foreground")}
        guard AppGrid.read()==nil else {throw Failure("应用列表仍在前台，未切换到其他窗口")}
        attempts.append("workspace")
        panel.show("核对安装位置并打开 "+name)
        try panel.ownership?.check()
        CommandTiming.current?.dispatched()
        if let url=installedURL, Bundle(url:url)?.bundleIdentifier==id {
            let config=NSWorkspace.OpenConfiguration()
            config.activates=true
            _ = try? await NSWorkspace.shared.openApplication(at:url,configuration:config)
        } else {
            let running=NSRunningApplication.runningApplications(withBundleIdentifier:id).filter{!$0.isTerminated && $0.activationPolicy == .regular}
            guard running.count==1 else{return ["status":"app-missing","completed":0,"attempts":attempts]}
            _=running[0].activate(options:[.activateAllWindows])
        }
        if try await verify(48) {return receipt("workspace")}
        return ["status":"open-failed","completed":0,"attempts":attempts]
    }
}
