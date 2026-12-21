import AppKit

// All coordinates here are Quartz points. The overlay draws in a flipped
// view, so the visible tip is always the point given to the input backend.
struct CursorMotion {
    var origin=CGPoint.zero
    var destination=CGPoint.zero
    var started=0.0
    var duration=0.0
    var pressed = -Double.infinity
    var reduced=false

    func position(_ time:Double)->CGPoint {
        let u=duration>0 ? min(1,max(0,(time-started)/duration)) : 1
        let t=u*u*(3-2*u)
        let dx=destination.x-origin.x, dy=destination.y-origin.y
        let bend=min(68,hypot(dx,dy)*0.115)*4*t*(1-t)
        let y=(origin.y+destination.y)/2<130 ? bend : -bend
        return CGPoint(x:origin.x+dx*t,y:origin.y+dy*t+y)
    }
    mutating func fly(from:CGPoint,to:CGPoint,at:Double,speed:Double=1,reduce:Bool=false) {
        origin=from
        destination=to
        started=at
        reduced=reduce
        pressed = -Double.infinity
        duration=reduce ? 0 : min(0.65,0.18+hypot(from.x-to.x,from.y-to.y)/1850)*speed
    }
}

// Keep only the recent positions of the pressed mouse. Use the same
// taper, opacity and lifetime as the existing cursor flight.
struct DragTrail {
    private(set) var samples: [(point: CGPoint, time: Double)] = []
    private var active = false
    mutating func begin(_ point: CGPoint, at time: Double) {
        samples = [(point,time)]
        active = true
    }
    mutating func append(_ point: CGPoint, at time: Double) {
        guard active else { return }
        samples.removeAll { time - $0.time > 0.18 }
        samples.append((point,time))
    }
    mutating func end() { active = false }
}

@MainActor final class CursorView:NSView {
    override var isFlipped:Bool {true}
    var motion=CursorMotion()
    var trail=DragTrail()
    var time=0.0
    var connection: (CGPoint, CGPoint, Double)?
    override func draw(_ dirtyRect:NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill(using:.copy)
        let p=motion.position(time)
        let age=time-motion.pressed
        let color=NSColor(srgbRed:0.18,green:0.36,blue:0.99,alpha:1)
        if !motion.reduced {
            for (a,b) in zip(trail.samples,trail.samples.dropFirst()) {
                let alpha = min(1, 1 - (time-b.time)/0.18)
                if alpha > 0 { drawTrail(from:a.point,to:b.point,alpha:alpha) }
            }
        }
        func drawTrail(from:CGPoint,to:CGPoint,alpha:Double) {
            let line=NSBezierPath()
            line.move(to:from)
            line.line(to:to)
            line.lineWidth=1+4*alpha
            line.lineCapStyle = .round
            color.withAlphaComponent(0.58*alpha).setStroke()
            line.stroke()
        }
        // Link confirmed clicks, without interpolating the actual mouse position.
        if let (from,to,at) = connection, !motion.reduced, time-at < 0.55 {
            let line = NSBezierPath()
            line.move(to:from)
            line.line(to:to)
            line.lineWidth = 3
            color.withAlphaComponent(max(0, 0.55-(time-at))).setStroke()
            line.stroke()
        }
        if !motion.reduced && time < motion.started+motion.duration+0.22 {
            for i in 0..<28 {
                let alpha=Double(i+1)/28
                let t=time-(1-alpha)*0.18
                drawTrail(from:motion.position(t-0.18/28),to:motion.position(t),alpha:alpha)
            }
        }
        func circle(_ size:Double)->NSBezierPath {
            NSBezierPath(ovalIn:CGRect(x:p.x-size,y:p.y-size,width:2*size,height:2*size))
        }
        let breath=motion.reduced ? 0 : sin((time-motion.started)*4.5)
        let radius=16+2.6*breath
        color.withAlphaComponent(0.13+breath*0.035).setFill()
        circle(radius).fill()
        let halo=circle(radius)
        halo.lineWidth=1.5
        color.withAlphaComponent(0.46).setStroke()
        halo.stroke()
        if age>=0 && age<0.60 {
            let t=age/0.60
            let ring=circle(motion.reduced ? 20 : 7+32*(1-pow(1-t,3)))
            ring.lineWidth=3.6-2.0*t
            color.withAlphaComponent(1-t).setStroke()
            ring.stroke()
            color.withAlphaComponent(0.35*(1-t)).setFill()
            circle(10).fill()
        }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        let transform=NSAffineTransform()
        transform.translateX(by:p.x,yBy:p.y)
        if !motion.reduced && age>=0 && age<0.24 {transform.scale(by:1-0.22*sin(age/0.24 * .pi))}
        transform.concat()
        let arrow=NSBezierPath()
        arrow.move(to:.zero)
        for pt in [CGPoint(x:6,y:26),CGPoint(x:11,y:18),CGPoint(x:17,y:28),CGPoint(x:22,y:25),
                   CGPoint(x:16,y:15),CGPoint(x:26,y:14)] {arrow.line(to:pt)}
        arrow.close()
        arrow.lineJoinStyle = .round
        arrow.lineWidth=3.4
        let shadow=NSShadow()
        shadow.shadowBlurRadius=4
        shadow.shadowOffset=CGSize(width:0,height:-1)
        shadow.shadowColor=NSColor.black.withAlphaComponent(0.48)
        shadow.set()
        NSColor.white.setStroke()
        arrow.stroke()
        NSGradient(starting:color,ending:NSColor(srgbRed:0.37,green:0.17,blue:0.85,alpha:1))?.draw(in:arrow,angle:64)
    }
}

@MainActor final class AgentCursor {
    private let surface=CursorView()
    private let overlay:CGRect?
    private var origin:CGPoint = .zero
    private var activeFrame:CGRect?
    private func local(_ p:CGPoint)->CGPoint { CGPoint(x:p.x-origin.x,y:p.y-origin.y) }
    private func select(_ p:CGPoint) {
        guard overlay==nil,let tile=DisplayLayout.current().nearest(p),activeFrame != tile.appKit else{return}
        hide()
        origin=tile.rect.origin
        activeFrame=tile.appKit
        panel?.setFrame(tile.appKit,display:false)
    }
    init(overlay:CGRect?=nil){self.overlay=overlay}
    private var panel:NSPanel?
    private var timer:Timer?
    private var expires=0.0
    private var now:Double { ProcessInfo.processInfo.systemUptime }
    private var reduce:Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    private func show(seconds:Double) {
        expires=now+seconds
        if panel==nil {
            let rect=overlay ?? activeFrame ?? CGDisplayBounds(CGMainDisplayID())
            let w=NSPanel(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
            w.level = overlay == nil ? .statusBar : NSWindow.Level(rawValue:Int(CGWindowLevelForKey(.overlayWindow))+2)
            w.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
            w.ignoresMouseEvents=true
            w.backgroundColor = .clear
            w.isOpaque=false
            w.hidesOnDeactivate=false
            w.hasShadow=false
            w.contentView=surface
            panel=w
        }
        panel?.alphaValue=1
        panel?.orderFrontRegardless()
        tick()
        if timer==nil {
            timer=Timer.scheduledTimer(withTimeInterval:1.0/60,repeats:true){ [weak self] t in
                MainActor.assumeIsolated {
                    guard let self else { t.invalidate();return }
                    self.tick()
                }
            }
        }
    }
    private func tick() {
        let remaining=expires-now
        if remaining<=0 { hide();return }
        if remaining<0.22 {panel?.alphaValue=remaining/0.22}
        surface.time=now
        surface.needsDisplay=true
    }
    func hide() {
        surface.trail=DragTrail()
        surface.connection=nil
        panel?.orderOut(nil)
        timer?.invalidate()
        timer=nil
    }
    func fly(to point:CGPoint,speed:Double=1,hold:Double=2.4)->Double {
        select(point)
        var start=local(CGEvent(source:nil)?.location ?? point)
        if let overlay {
            start.x-=overlay.minX
            start.y-=NSScreen.screens[0].frame.maxY-overlay.maxY
        }
        if panel?.isVisible==true {start=surface.motion.position(now)}
        surface.motion.fly(from:start,to:local(point),at:now,speed:speed,reduce:reduce)
        show(seconds:hold+surface.motion.duration)
        return surface.motion.duration
    }
    func connect(from:CGPoint,to:CGPoint) { select(to); surface.connection = (local(from),local(to),now) }
    func beginDrag(at point:CGPoint) {
        surface.connection=nil
        surface.motion.reduced=reduce
        surface.trail.begin(local(point), at:now)
    }
    func endDrag() {
        surface.trail.end()
        surface.needsDisplay=true
    }
    func press() {
        surface.motion.pressed=now
        show(seconds:1.25)
    }
    func track(to point:CGPoint, arriving:Bool=false) {
        if !arriving || surface.motion.destination != local(point) { drag(to:point) }
        if panel?.isVisible == true { expires=now+1.25 }
        else { show(seconds:1.25) }
    }
    func drag(to point:CGPoint) {
        select(point)
        surface.trail.append(local(point), at:now)
        surface.motion.destination=local(point)
        surface.motion.duration=0
        surface.needsDisplay=true
    }
}
