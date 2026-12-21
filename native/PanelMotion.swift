import AppKit

// Own the animation clock separately from the status text. Pausing freezes
// the actual phase even when the helper sends more progress messages.
@MainActor final class ActivityRing: NSView {
    private let gradient = CAGradientLayer()
    private let outline = CAShapeLayer()
    override func hitTest(_ point:NSPoint) -> NSView? { nil }
    override init(frame:NSRect) {
        super.init(frame:frame)
        wantsLayer = true
        gradient.type = .conic
        gradient.startPoint = CGPoint(x:0.5,y:0.5)
        gradient.endPoint = CGPoint(x:0.5,y:1)
        outline.fillColor = nil
        outline.lineWidth = 3
        outline.strokeColor = NSColor.white.cgColor
        gradient.mask = outline
        layer?.addSublayer(gradient)
    }
    required init?(coder:NSCoder) { fatalError() }
    func show(in rect:CGRect, learning:Bool, paused:Bool) {
        frame = rect
        isHidden = false
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer {CATransaction.commit()}
        gradient.frame = bounds
        outline.frame = bounds
        outline.path = CGPath(ellipseIn:bounds.insetBy(dx:2,dy:2),transform:nil)
        let colors:[NSColor] = learning ? [.systemIndigo,.systemCyan,.systemPurple,.systemIndigo] :
            [.systemGreen,.systemMint,NSColor(srgbRed:0.72,green:0.96,blue:0.35,alpha:1),.systemGreen]
        gradient.colors = colors.map(\.cgColor)
        gradient.opacity = paused ? 0.4 : 1
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            gradient.removeAllAnimations()
        } else if gradient.animation(forKey:"orbit") == nil {
            let turn = CABasicAnimation(keyPath:"transform.rotation.z")
            turn.fromValue = 0
            turn.toValue = Double.pi * 2
            turn.duration = 3.8
            turn.repeatCount = .infinity
            gradient.add(turn,forKey:"orbit")
        }
        if paused && gradient.speed != 0 {
            let time = gradient.convertTime(CACurrentMediaTime(),from:nil)
            gradient.speed = 0
            gradient.timeOffset = time
        } else if !paused && gradient.speed == 0 {
            let time = gradient.timeOffset
            gradient.speed = 1
            gradient.timeOffset = 0
            gradient.beginTime = 0
            gradient.beginTime = gradient.convertTime(CACurrentMediaTime(),from:nil)-time
        }
    }
    func stop() { isHidden = true; gradient.removeAllAnimations() }
}

enum PanelMotion {
    static func shape(_ circle:CGRect,_ pill:CGRect) -> CGPath {
        let path = CGMutablePath()
        path.addEllipse(in:circle)
        path.addRoundedRect(in:pill,cornerWidth:min(27,pill.width/2),cornerHeight:min(27,pill.width/2))
        return path
    }
    // Clip the glass, buttons and editor together while the logo rolls.
    @MainActor static func roll(mask:CAShapeLayer, art:NSView, circle:CGRect, pill:CGRect, closing:Bool) {
        let dx = pill.minX > circle.minX ? pill.maxX-circle.maxX : pill.minX-circle.minX
        let start = circle.offsetBy(dx:dx,dy:0)
        let tiny = CGRect(x:dx>0 ? pill.minX : pill.maxX-0.01,y:27,width:0.01,height:0.01)
        let paths = [shape(start,tiny),shape(circle,tiny),shape(circle,pill.insetBy(dx:-pill.width*0.0125,dy:0)),shape(circle,pill)]
        func animate(_ layer:CALayer?, _ key:String, _ values:[Any]) {
            let a = CAKeyframeAnimation(keyPath:key)
            a.duration = 0.57
            a.keyTimes = closing ? [0,0.09,0.37,1] : [0,0.63,0.91,1]
            a.values = closing ? Array(values.reversed()) : values
            a.timingFunctions = [.init(name:.easeInEaseOut),.init(name:.easeOut),.init(name:.easeInEaseOut)]
            a.fillMode = .forwards
            a.isRemovedOnCompletion = true
            layer?.add(a,forKey:"roll."+key)
        }
        guard let surface=art.superview,let layer=surface.layer else{return}
        // AppKit owns the hosting view's anchor. Give the rolling artwork
        // an independent center so rotation never swings it out of the mask.
        let icon=CALayer()
        let dark=surface.effectiveAppearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua
        icon.contents=(dark ? Brand.dark : Brand.light).cgImage(forProposedRect:nil,context:nil,hints:nil)
        icon.bounds=CGRect(x:0,y:0,width:32,height:32)
        icon.position=CGPoint(x:circle.midX,y:circle.midY)
        icon.zPosition=100
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.addSublayer(icon)
        art.alphaValue=0
        CATransaction.setCompletionBlock { [weak art] in
            icon.removeFromSuperlayer()
            art?.alphaValue=1
        }
        animate(mask,"path",paths)
        animate(icon,"position.x",[start.midX,circle.midX,circle.midX,circle.midX])
        animate(icon,"transform.rotation.z",[dx>0 ? Double.pi*2 : -Double.pi*2,0,0,0])
        for view in surface.subviews where view is FloatingComposer || (view is NSButton && !(view is CanopyButton)) {
            animate(view.layer,"opacity",[0,0,1,1])
        }
        CATransaction.commit()
    }
}
