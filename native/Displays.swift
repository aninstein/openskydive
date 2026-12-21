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

extension DisplayLayout {
    static func checkMapping() throws {
        func screen(_ id:UInt32,_ x:Int,_ y:Int,_ scale:Int=1) -> Tile {
            Tile(id:id,rect:CGRect(x:x,y:y,width:800,height:600),pixels:CGSize(width:800*scale,height:600*scale))
        }
        let a=screen(27,0,0), b=screen(55,0,-600,2), c=screen(9,-800,0), d=screen(7,800,0,2)
        let crop=Display(c.id,region:CGRect(x:-750,y:45,width:175,height:98),density:2)
        guard try crop.global(40,30)==CGPoint(x:-730,y:60),crop.pixel(CGPoint(x:-730,y:60))==[40,30],
              (try? crop.global(350,20))==nil else {throw Failure("display crop mapping")}
        let stacked=Self([a,b],primary:a.id)
        let mixed=Self([a,d,b,c],primary:a.id)
        guard try Self([a],primary:a.id).resolve("main",from:a.id)==a.id,
              try stacked.resolve("above",from:a.id)==b.id,
              try stacked.resolve("below",from:b.id)==a.id,
              (try? stacked.resolve("leftmost",from:a.id))==nil,
              (try? mixed.resolve("left",from:d.id))==nil,
              try mixed.resolve("rightmost",from:c.id)==d.id,
              try mixed.resolve("1",from:d.id)==c.id,
              (try? stacked.resolve("id:9",from:a.id))==nil,
              mixed.owner(CGRect(x:-80,y:5,width:100,height:80))?.id==c.id,
              mixed.owner(CGRect(x:-300,y:-800,width:40,height:40))==nil,
              mixed != stacked,b.scale==2 else {throw Failure("display layout routing")}
    }
}
