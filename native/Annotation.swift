import AppKit

enum MarkTool: String, Decodable {
    case text, pointer, arrow, ring, highlight

    var symbol: String {
        switch self {
        case .text: return "text.alignleft"
        case .pointer: return "cursorarrow"
        case .arrow: return "arrow.turn.down.left"
        case .ring, .highlight: return "circle.dashed"
        }
    }
}

// All layout here is in AppKit points, with the origin at the bottom left.
struct AnnotationLayout {
    let outline: CGRect
    let bubble: CGRect
    let tip, tail: CGPoint

    init(screen: CGRect, target: CGPoint, size: CGSize, caption: CGSize, tool: MarkTool, avoid: CGRect, controls: [CGRect] = []) {
        let width=min(max(64,size.width+22),screen.width*0.8)
        let height=min(max(42,size.height+16),screen.height*0.4)
        let rect=CGRect(x:target.x-width/2,y:target.y-height/2,width:width,height:height)
        outline=rect.intersection(screen.insetBy(dx:5,dy:5))
        let bounds=screen.insetBy(dx:10,dy:10)
        let gap:CGFloat=tool == .arrow ? 66 : 21
        let offset:CGFloat=tool == .arrow ? 94 : 0
        var best=CGRect.zero
        var penalty=CGFloat.infinity
        for dy:CGFloat in [1,-1] {
            for dx:CGFloat in [offset,-offset,offset+caption.width,-offset-caption.width] {
                let x=target.x+dx-caption.width/2
                let y=dy>0 ? rect.maxY+gap : rect.minY-gap-caption.height
                let origin=CGPoint(x:max(bounds.minX,min(bounds.maxX-caption.width,x)),
                                   y:max(bounds.minY,min(bounds.maxY-caption.height,y)))
                let box=CGRect(origin:origin,size:caption)
                let overlaps=controls.filter { $0.intersects(box) }.count
                let shift=abs(origin.x-x)+abs(origin.y-y)+abs(dx)*0.15
                let score=shift+CGFloat(min(overlaps,6)*100)+(box.intersects(avoid) ? 1000 : 0)+(box.intersects(rect) ? 5000 : 0)
                if score<penalty {best=box;penalty=score}
            }
        }
        bubble=best
        let up=best.midY>target.y
        tip=CGPoint(x:target.x,y:up ? rect.maxY-4 : rect.minY+4)
        tail=CGPoint(x:best.midX,y:up ? best.minY-4 : best.maxY+4)
    }

    func path(for tool:MarkTool) -> CGPath {
        let path=CGMutablePath()
        switch tool {
        case .arrow:
            let bend=CGPoint(x:tail.x,y:tip.y+(tail.y-tip.y)*0.40)
            let end=CGPoint(x:tip.x+(tail.x-tip.x)*0.18,y:tail.y)
            path.move(to:tail)
            path.addCurve(to:tip,control1:bend,control2:end)
            let direction=atan2(end.y-tip.y,end.x-tip.x)
            for angle in [direction-0.52,direction+0.52] {
                path.move(to:tip)
                path.addLine(to:CGPoint(x:tip.x+15*cos(angle),y:tip.y+15*sin(angle)))
            }
        case .text:
            path.move(to:tail)
            path.addLine(to:tip)
            path.addEllipse(in:CGRect(x:tip.x-3,y:tip.y-3,width:6,height:6))
        case .ring, .highlight:
            // Use a capsule for very wide fields so the ends stay visible.
            if outline.width>outline.height*3 {
                path.addRoundedRect(in:outline,cornerWidth:outline.height/2,cornerHeight:outline.height/2)
            } else { path.addEllipse(in:outline) }
        case .pointer: break
        }
        return path
    }
}

@MainActor extension Controls {
    func clearAnnotation() {
        marker?.orderOut(nil)
        marker=nil
        demoPoint=nil
    }

    func illustrate(_ point:CGPoint, tool:MarkTool, size:CGSize, label:String, seconds:Double?=nil) {
        clearAnnotation()
        guard let tile=DisplayLayout.current().tiles.first(where:{$0.rect.contains(point)}) else{return}
        let screen=CGRect(origin:.zero,size:tile.rect.size)
        let target=CGPoint(x:point.x-tile.rect.minX,y:tile.rect.maxY-point.y)
        let window=NSPanel(contentRect:tile.appKit,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        window.level = .floating
        window.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
        window.ignoresMouseEvents=true
        window.backgroundColor = .clear
        window.isOpaque=false
        window.hidesOnDeactivate=false
        window.hasShadow=false
        guard let view=window.contentView else {return}
        view.wantsLayer=true
        let caption=NSTextField(wrappingLabelWithString:String(label.prefix(100)))
        caption.font = .systemFont(ofSize:16,weight:.medium)
        caption.textColor = .white
        let maxWidth=min(360,screen.width-90)
        caption.preferredMaxLayoutWidth=maxWidth
        let fit=caption.fittingSize
        let width=min(maxWidth,ceil(fit.width))+58
        let height=max(42,ceil(fit.height)+20)
        let layout=AnnotationLayout(screen:screen,target:target,size:size,caption:CGSize(width:width,height:height),
                                    tool:tool,avoid:panel.isVisible ? panel.frame.offsetBy(dx:-tile.appKit.minX,dy:-tile.appKit.minY) : .null,controls:visibleControls)
        let ink=NSColor(srgbRed:0.33,green:0.25,blue:0.98,alpha:1)
        let animate = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let path=layout.path(for:tool)
        if !path.isEmpty {
            for border in [true,false] {
                let line=CAShapeLayer()
                line.path=path
                line.lineWidth=(tool == .text ? 2 : 4)+(border ? 3 : 0)
                line.strokeColor=(border ? NSColor.white : ink).cgColor
                line.fillColor=NSColor.clear.cgColor
                line.lineCap = .round
                line.lineJoin = .round
                if border {
                    line.shadowColor=NSColor.black.cgColor
                    line.shadowOpacity=0.22
                    line.shadowRadius=4
                    line.shadowOffset=CGSize(width:0,height:-1)
                }
                if animate {
                    let draw=CABasicAnimation(keyPath:"strokeEnd")
                    draw.fromValue=0
                    draw.toValue=1
                    draw.duration=0.28
                    line.add(draw,forKey:"draw")
                    if !border && (tool == .ring || tool == .highlight) {
                        let pulse=CABasicAnimation(keyPath:"opacity")
                        pulse.fromValue=1
                        pulse.toValue=0.52
                        pulse.duration=0.62
                        pulse.autoreverses=true
                        pulse.repeatCount = .infinity
                        line.add(pulse,forKey:"pulse")
                    }
                }
                view.layer?.addSublayer(line)
            }
        }
        let bubble=NSView(frame:layout.bubble)
        bubble.wantsLayer=true
        bubble.layer?.backgroundColor=NSColor(srgbRed:0.085,green:0.08,blue:0.15,alpha:0.97).cgColor
        bubble.layer?.cornerRadius=13
        bubble.layer?.borderColor=NSColor.white.withAlphaComponent(0.25).cgColor
        bubble.layer?.borderWidth=1
        bubble.layer?.shadowColor=NSColor.black.cgColor
        bubble.layer?.shadowRadius=9
        bubble.layer?.shadowOpacity=0.24
        bubble.layer?.shadowOffset=CGSize(width:0,height:-3)
        let badge=NSImageView(frame:CGRect(x:9,y:(height-26)/2,width:26,height:26))
        badge.wantsLayer=true
        badge.layer?.cornerRadius=8
        badge.layer?.backgroundColor=ink.cgColor
        badge.image=NSImage(systemSymbolName:tool.symbol,accessibilityDescription:nil)
        badge.contentTintColor = .white
        bubble.addSubview(badge)
        caption.frame=CGRect(x:43,y:(height-fit.height)/2,width:width-58,height:fit.height)
        bubble.addSubview(caption)
        view.addSubview(bubble)
        marker=window
        window.orderFrontRegardless()
        if let seconds {
            DispatchQueue.main.asyncAfter(deadline:.now()+seconds) { [weak self, weak window] in
                if let window,self?.marker === window { self?.clearAnnotation() }
            }
        }
    }
}
