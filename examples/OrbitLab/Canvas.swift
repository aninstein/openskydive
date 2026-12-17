import AppKit
import JavaScriptCore

typealias Object = [String: Any]

func color(_ hex: Int, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 255)/255, green: CGFloat((hex >> 8) & 255)/255,
            blue: CGFloat(hex & 255)/255, alpha: alpha)
}

func text(_ s: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ ink: Int = 0xF2F5FF,
          _ weight: NSFont.Weight = .regular, mono: Bool = false) {
    let font = mono ? NSFont.monospacedSystemFont(ofSize: size, weight: weight) : NSFont.systemFont(ofSize: size, weight: weight)
    (s as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: font, .foregroundColor: color(ink)])
}

func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ ink: Int, _ radius: CGFloat = 0) {
    color(ink).setFill()
    NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: radius, yRadius: radius).fill()
}

let accent = 0xB5FA76
let muted = 0x99A2B7
let border = 0x2D3241
let options = [["5 瓣", "9 瓣", "13 瓣"], ["琥珀", "青瓷", "紫藤"], ["细线", "丝网", "光带"]]

final class Choice: NSButton {
    override func draw(_ dirtyRect: NSRect) {
        let selected = state == .on
        box(0, 0, bounds.width, bounds.height, selected ? 0x30422D : 0x222835, 8)
        if selected {
            let outline = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.7, dy: 0.7), xRadius: 8, yRadius: 8)
            color(accent, 0.75).setStroke()
            outline.stroke()
        }
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 18, weight: .medium), .foregroundColor: color(selected ? accent : 0xDBE0EC)
        ]
        let size = (title as NSString).size(withAttributes: attrs)
        (title as NSString).draw(at: CGPoint(x: (bounds.width-size.width)/2, y: (bounds.height-size.height)/2), withAttributes: attrs)
    }
}

// The displayed JS is evaluated for real. Only the fixed, numeric presets can enter the source.
final class Canvas: NSView {
    override var isFlipped: Bool { true }
    var choices = [0, 0, 0]
    var buttons = [Choice]()
    var paths = [CGPath]()
    var lines = [String]()
    var hue = 35
    var phase = "读取窗口"
    var goal = ""
    var pointer: CGPoint?
    var pulse: CGFloat = 0
    var changed: Int?
    var actions = [String]()
    var finished = false


    func install() {
        for row in options.indices {
            for (i, name) in options[row].enumerated() {
                let b = Choice(frame: CGRect(x: 132 + 125*i, y: 475 + 58*row, width: 115, height: 44))
                b.title = name
                b.tag = row * 3 + i
                b.target = self
                b.action = #selector(selectChoice(_:))
                b.isBordered = false
                b.setAccessibilityLabel(name)
                buttons.append(b)
                addSubview(b)
            }
        }
        addSubview(cursor, positioned:.above, relativeTo:nil)
        compile()
    }

    @objc func selectChoice(_ sender: Choice) {
        let index = sender.tag / 3
        choices[index] = sender.tag % 3
        changed = index
        actions.append(sender.title)
        compile()
    }

    func compile() {
        for b in buttons { b.state = choices[b.tag/3] == b.tag%3 ? .on : .off }
        let petals = [5,9,13][choices[0]]
        hue = [38,170,268][choices[1]]
        let layers = [10,32,72][choices[2]]
        lines = [
            "const petals = \(petals);",
            "const hue = \(hue);",
            "const layers = \(layers);",
            "",
            "function radius(t, u) {",
            "  const a = petals * t + u;",
            "  return 168 + 84 * Math.cos(a)",
            "             + 35 * Math.sin(u);",
            "}"
        ]
        let context = JSContext()!
        let program = lines.joined(separator: "\n") + """
        \nArray.from({length:layers}, (_,j) => {
          const u = j / (layers - 1) * 3.9 - 1.95;
          return Array.from({length:601}, (_,k) => {
            const t = k * Math.PI / 300, r = radius(t,u);
            return [r * Math.cos(t), r * Math.sin(t)];
          }).flat();
        })
        """
        let curves = context.evaluateScript(program)!.toArray() as! [[Double]]
        paths = curves.map { values in
            let path = CGMutablePath()
            for k in stride(from: 0, to: values.count, by: 2) {
                let point = CGPoint(x: values[k], y: values[k+1])
                if k == 0 { path.move(to: point) } else { path.addLine(to: point) }
            }
            path.closeSubpath()
            return path
        }
        needsDisplay = true
    }

    func drawCurve() {
        let g = NSGraphicsContext.current!.cgContext
        g.saveGState()
        g.translateBy(x: 989, y: 397)

        let dense = paths.count > 35
        g.setBlendMode(.screen)
        for (i,path) in paths.enumerated() {
            let u = CGFloat(i) / CGFloat(paths.count-1)
            let h = (CGFloat(hue) + (u - 0.5)*98) / 360
            let paint = NSColor(hue: h < 0 ? h+1 : h, saturation: 0.68, brightness: 1, alpha: dense ? 0.59 : 0.91)
            g.setStrokeColor(paint.cgColor)
            g.setLineWidth(dense ? 1.2 : 1.65)
            if !dense || i%5 == 0 { g.setShadow(offset: .zero, blur: 8, color: paint.withAlphaComponent(0.6).cgColor) }
            else { g.setShadow(offset: .zero, blur: 0, color: nil) }
            g.addPath(path)
            g.strokePath()
        }
        g.restoreGState()
    }

    override func draw(_ rect: NSRect) {
        box(0,0,1440,900,0x0C1019)
        box(0,0,1440,80,0x151A25)
        box(0,80,542,633,0x111620)
        box(0,79,1440,1,border)
        box(542,80,1,633,border)
        for n in 0..<3 {
            let v = NSBezierPath()
            v.move(to: CGPoint(x: 38 + n*10, y: 26))
            v.line(to: CGPoint(x: 52 + n*10, y: 40))
            v.line(to: CGPoint(x: 38 + n*10, y: 54))
            v.lineWidth = 4
            color(accent, 1-CGFloat(n)*0.25).setStroke()
            v.stroke()
        }
        text("OpenSkydive", 91, 20, 30, 0xF6F7FB, .bold)
        text("/", 298, 23, 25, 0x566073)
        text("Orbit Lab", 329, 25, 22, muted, .medium)
        box(1111,35,10,10,accent,5)
        text("LOCAL   /   Qwen3-VL 4B", 1135, 29, 18, 0xCCDBCF, .medium, mono:true)
        text("01    /    orbit.js", 40, 111, 19, 0xC3CAD8, .medium, mono:true)
        for (i,s) in lines.enumerated() {
            let y = CGFloat(161 + i*29)
            if changed == i { box(25,y-3,493,29,0x223127,4) }
            text(String(i+1), 44, y, 17, 0x697387, mono:true)
            text(s, 82, y, 20, i < 3 ? 0xBAEF90 : 0xC5D6FF, .regular, mono:true)
        }
        box(40,443,462,1,border)
        for (i,label) in ["花瓣","色彩","笔触"].enumerated() {
            text(label, 41, CGFloat(484+58*i), 19, muted, .medium)
        }
        text("02    /    LIVE PREVIEW", 578, 111, 18, muted, .medium, mono:true)
        for x in stride(from: 581, to: 1410, by: 32) {
            for y in stride(from: 161, to: 698, by: 32) { box(CGFloat(x),CGFloat(y),2,2,0x242A37,1) }
        }
        drawCurve()
        box(0,712,1440,1,border)
        box(0,713,1440,187,0x171D29)
        text("03    /    指令", 40, 740, 18, 0xAEB8CA, .medium, mono:true)
        text(goal, 40, 779, 28, 0xF6F7FC, .semibold)
        text(actions.isEmpty ? "等待本机模型选择控件" : "已点击   " + actions.joined(separator:"   →   "), 41, 837, 19, muted)
        let label = finished ? "✓  已核对" : phase
        text(label, 1196, 781, 24, accent, .semibold)
        cursor.needsDisplay = true
    }

    private lazy var cursor = CursorLayer(owner:self)

    private final class CursorLayer: NSView {
        weak var owner: Canvas?
        init(owner: Canvas) { self.owner = owner; super.init(frame: owner.bounds) }
        required init?(coder: NSCoder) { nil }
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func draw(_ rect: NSRect) { owner?.drawCursor() }
    }
    func drawCursor() {
        if let p = pointer {
            if pulse > 0 {
                let r = 18 + 22*(1-pulse)
                let path = NSBezierPath(ovalIn:CGRect(x:p.x-r,y:p.y-r,width:r*2,height:r*2))
                path.lineWidth = 3
                color(accent,pulse).setStroke()
                path.stroke()
            }
            let path = NSBezierPath()
            path.move(to:p)
            for (x,y) in [(8,32),(15,22),(28,20)] {
                path.line(to:CGPoint(x:p.x+CGFloat(x),y:p.y+CGFloat(y)))
            }
            path.close()
            color(0x0D1420).setStroke()
            path.lineWidth = 4
            path.stroke()
            color(accent).setFill()
            path.fill()
        }
    }
}
