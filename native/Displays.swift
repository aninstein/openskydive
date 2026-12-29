import AppKit

// Quartz global points throughout. Convert only at AppKit / captured-pixel boundaries.
struct DisplayLayout: Equatable {
    struct Tile: Equatable {
        let id: CGDirectDisplayID
        let rect: CGRect
        let pixels: CGSize
        var scale: CGFloat { pixels.width / rect.width }
        var appKit: CGRect { CGRect(x:rect.minX,y:CGDisplayBounds(CGMainDisplayID()).height-rect.maxY,width:rect.width,height:rect.height) }
        func distance(_ p:CGPoint) -> CGFloat {
            hypot(max(0,rect.minX-p.x,p.x-rect.maxX), max(0,rect.minY-p.y,p.y-rect.maxY))
        }
    }
    let tiles:[Tile]
    let primary:CGDirectDisplayID
    init(_ screens:[Tile], primary:CGDirectDisplayID) {
        tiles=screens.sorted { ($0.rect.midX,$0.rect.midY,$0.id) < ($1.rect.midX,$1.rect.midY,$1.id) }
        self.primary=primary
    }
    static func current() -> Self {
        var count:UInt32=0
        guard CGGetActiveDisplayList(0,nil,&count) == .success,count>0 else {return Self([],primary:0)}
        let capacity=count
        var ids=[CGDirectDisplayID](repeating:0,count:Int(capacity))
        guard CGGetActiveDisplayList(capacity,&ids,&count) == .success,count==capacity else {return Self([],primary:0)}
        return Self(ids.prefix(Int(count)).compactMap { id in
            let r=CGDisplayBounds(id)
            guard !r.isEmpty, let mode=CGDisplayCopyDisplayMode(id) else {return nil}
            return Tile(id:id,rect:r,pixels:CGSize(width:mode.pixelWidth,height:mode.pixelHeight))
        },primary:CGMainDisplayID())
    }
    func tile(_ id:CGDirectDisplayID) -> Tile? { tiles.first { $0.id==id } }
    func owner(_ r:CGRect) -> Tile? {
        var winner:Tile?, area:CGFloat=0
        for t in tiles {
            let overlap=t.rect.intersection(r)
            if !overlap.isEmpty,overlap.width*overlap.height > area {
                winner=t; area=overlap.width*overlap.height
            }
        }
        return winner
    }
    func nearest(_ point:CGPoint) -> Tile? {
        tiles.first{$0.rect.contains(point)} ?? tiles.min{$0.distance(point)<$1.distance(point)}
    }
    func label(_ id:CGDirectDisplayID) -> String {
        guard let i=tiles.firstIndex(where:{$0.id==id}) else{return "已断开"}
        var pos=""
        if tiles.count>1 {
            let row=Set(tiles.map{$0.rect.midX}).count==tiles.count
            let column=Set(tiles.map{$0.rect.midX}).count==1
            if row || column {
                if i==0 {pos=row ? "左":"上"}
                else if i==tiles.count-1 {pos=row ? "右":"下"}
                else if i*2==tiles.count-1 {pos="中"}
            }
        }
        return "\(pos)屏 \(i+1)" + (id==primary ? " · 主屏":"")
    }
    var diagram:String { tiles.map { "\(label($0.id)) [\(Int($0.rect.minX)),\(Int($0.rect.minY))]" }.joined(separator:"  ") }
    func resolve(_ value:String, from:CGDirectDisplayID) throws -> CGDirectDisplayID {
        if value=="main",tile(primary) != nil {return primary}
        if value.hasPrefix("id:"),let id=UInt32(value.dropFirst(3)),tile(id) != nil {return id}
        if let i=Int(value), i>0,i<=tiles.count {return tiles[i-1].id}
        let origin=tile(from)?.rect ?? .zero
        let centers=Set(tiles.map{$0.rect.midX})
        let matches=tiles.filter { t in
            switch value {
            case "leftmost","rightmost":return t.rect.midX == (value=="leftmost" ? centers.min():centers.max())
            case "middle":return centers.count%2==1 && centers.count>1 && t.rect.midX==centers.sorted()[centers.count/2]
            case "above":return t.rect.midY<origin.midY
            case "below":return t.rect.midY>origin.midY
            case "left":return t.rect.midX<origin.midX
            case "right":return t.rect.midX>origin.midX
            default:return false
            }
        }
        guard matches.count==1 else {throw Failure("请指定屏幕编号 · "+diagram)}
        return matches[0].id
    }
    var metadata:[JSON] { tiles.enumerated().map { i,t in
        ["index":i+1,"id":Int(t.id),"primary":t.id==primary,"bounds":[t.rect.minX,t.rect.minY,t.rect.width,t.rect.height],
         "pixels":[t.pixels.width,t.pixels.height],"scale":t.scale]
    }}
}

// Only geometry / opaque identifiers leave this map. Never enumerate window titles as model input.
struct DesktopWindow {
    let id:CGWindowID
    let pid:pid_t
    let rect:CGRect
    let screen:CGDirectDisplayID
    static func visible(_ layout:DisplayLayout) -> [Self] {
        let rows=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [JSON] ?? []
        return rows.compactMap { w in
            guard w[kCGWindowLayer as String] as? Int==0,
                  let pid=w[kCGWindowOwnerPID as String] as? pid_t, pid != getpid(),
                  let id=w[kCGWindowNumber as String] as? CGWindowID,
                  let bounds=w[kCGWindowBounds as String] as? JSON,
                  let r=CGRect(dictionaryRepresentation:bounds as CFDictionary),r.width>12,r.height>12,
                  let owner=layout.owner(r) else{return nil}
            return Self(id:id,pid:pid,rect:r,screen:owner.id)
        }
    }
    // A full-screen JetBrains title bar can be a separate layer-zero
    // window. Only pair an exact top strip with its focused AX window.
    func titleStrip(of window:Self) -> Bool {
        pid == window.pid && screen == window.screen && rect.height <= 44 &&
        window.rect.height > 2*rect.height && rect.origin == window.rect.origin &&
        rect.width == window.rect.width
    }

    // A single accessible document may have several compositor surfaces
    // (full-screen backdrop, content and toolbar). Never collapse two
    // documents, sheets or dialogs just because their bounds are similar.
    func decoration(of main:Self) -> Bool {
        guard pid==main.pid, screen==main.screen, id != main.id else{return false}
        if rect==main.rect {return true}
        return rect.minX==main.rect.minX && rect.width==main.rect.width &&
            rect.height<=min(96,main.rect.height/8) &&
            (rect.minY==main.rect.minY || rect.maxY==main.rect.minY)
    }
    // Some full-screen apps draw a toolbar and its expanded background
    // as separate surfaces overlapping the top edge of the focused document.
    func topOverlay(of main:Self) -> Bool {
        pid==main.pid && screen==main.screen && id != main.id &&
        rect.minX==main.rect.minX && rect.width==main.rect.width &&
        rect.minY<main.rect.minY && rect.maxY>=main.rect.minY &&
        rect.height<=min(180,main.rect.height/5)
    }
    static func surfaces(_ rows:[Self], standard:[CGRect], other:[CGRect]) -> [Self] {
        guard let first=rows.first, rows.count>1,
              rows.allSatisfy({$0.pid==first.pid && $0.screen==first.screen}),
              standard.count==1, let main=rows.first(where:{$0.matches(standard[0])}),
              !other.contains(where:{r in rows.contains(where:{$0.matches(r)})})
              else{return rows}
        return rows.filter{!$0.decoration(of:main)}
    }
    static func resolved(_ rows:[Self]) -> [Self] {
        guard rows.count>1,AXIsProcessTrusted() else{return rows}
        var removed=Set<CGWindowID>()
        for group in Dictionary(grouping:rows,by:{$0.pid}).values where group.count>1 {
            for same in Dictionary(grouping:group,by:{$0.screen}).values where same.count>1 {
                guard same.contains(where:{a in same.contains(where:{$0.decoration(of:a)}) ||
                    (a.rect.width<320 && a.rect.height<96)}) else{continue}
                let app=AXUIElementCreateApplication(same[0].pid)
                AXUIElementSetMessagingTimeout(app,0.2)
                guard let list=attribute(app,kAXWindowsAttribute) as? [AXUIElement] else{continue}
                var standard=[CGRect](),other=[CGRect](),tips=[CGRect]()
                for node in list where attribute(node,kAXMinimizedAttribute) as? Bool != true {
                    guard let r=elementRect(node),same.contains(where:{$0.matches(r)}) else{continue}
                    let role=attribute(node,kAXSubroleAttribute) as? String
                    if role=="AXStandardWindow" {standard.append(r)}
                    else if role=="AXUnknown" && attribute(node,kAXMainAttribute) as? Bool==false {
                        if r.width<320 && r.height<96 && attribute(node,kAXModalAttribute) as? Bool != true {tips.append(r)}
                    } else {other.append(r)}
                }
                let keep=Set(surfaces(same,standard:standard,other:other).filter { w in
                    // A tooltip left by the previous hover isn't a document.
                    guard tips.contains(w.rect),!other.contains(w.rect),!standard.contains(w.rect),
                          standard.contains(where:{$0.contains(w.rect)}) else{return true}
                    return false
                }.map{$0.id})
                for w in same where !keep.contains(w.id){removed.insert(w.id)}
            }
        }
        return rows.filter{!removed.contains($0.id)}
    }

    func matches(_ r:CGRect) -> Bool {
        abs(r.minX-rect.minX)<4 && abs(r.minY-rect.minY)<4 && abs(r.width-rect.width)<4 && abs(r.height-rect.height)<4
    }
}

@MainActor final class DisplayRoute {
    let layout:DisplayLayout
    private(set) var id:CGDirectDisplayID
    private(set) var locked:Bool
    private(set) var explicit:Bool
    private(set) var dockOnly:Bool
    private var followsHost:Bool
    var followBall:Bool { followsHost && !locked && !explicit }
    private var revision:UInt64?
    private(set) var reason:String
    let version=UUID().uuidString
    var label:String { layout.label(id) }
    init(_ request:Request, follow:Bool) throws {
        let layout=DisplayLayout.current()
        self.layout=layout
        let position=follow ? TaskActivityHost.position():nil
        self.revision=position?.1
        let origin=position?.0 ?? layout.primary
        id=try request.display.map{try layout.resolve($0,from:origin)} ?? origin
        guard layout.tile(id) != nil else {throw Failure("目标屏幕已断开")}
        locked=request.lockDisplay==true
        explicit=request.display != nil
        dockOnly=request.dockOnly==true
        followsHost=position != nil
        reason=locked ? "locked" : explicit ? "requested" : position != nil ? "floating":"primary"
    }
    func liveScope(_ request:Request) throws -> Bool {
        let changed=try refresh(request.display)
        if request.lockDisplay==true {locked=true;reason="locked"}
        explicit=request.display != nil
        dockOnly=request.dockOnly==true
        return changed
    }
    func current() -> Bool {
        guard layout == DisplayLayout.current() else {return false}
        if followBall { guard let p=TaskActivityHost.position(), p.1 == revision else{return false} }
        return true
    }
    func refresh(_ requested:String?) throws -> Bool {
        guard layout==DisplayLayout.current() else {throw Failure("显示器布局已变化，已停止旧操作，请重新选择屏幕")}
        let old=id
        if followBall {
            guard let p=TaskActivityHost.position(),layout.tile(p.0) != nil else {throw Failure("悬浮窗位置已失效")}
            if revision != p.1 {revision=p.1;id=p.0;reason="drag";return true}
        }
        if let requested { try move(layout.resolve(requested,from:id), reason:"requested") }
        return old != id
    }
    func move(_ next:CGDirectDisplayID, reason:String) throws {
        guard layout.tile(next) != nil, !locked || next==id else {throw Failure("任务已锁定在"+label+"，已停止跨屏操作")}
        if id != next { id=next;self.reason=reason }
    }
}
