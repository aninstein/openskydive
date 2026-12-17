import AppKit
let folder=URL(fileURLWithPath:CommandLine.arguments[1])
for points in [16,32,128,256,512] {
    for factor in [1,2] {
        let size=CGFloat(points*factor)
        let image=NSImage(size:NSSize(width:size,height:size))
        image.lockFocus()
        let scale=size/1024
        let transform=NSAffineTransform()
        transform.scale(by:scale)
        transform.concat()
        let tile=NSBezierPath(roundedRect:NSRect(x:60,y:60,width:904,height:904),xRadius:210,yRadius:210)
        NSGradient(starting:NSColor(srgbRed:0.16,green:0.21,blue:0.3,alpha:1),ending:NSColor(srgbRed:0.05,green:0.07,blue:0.12,alpha:1))!.draw(in:tile,angle:-70)
        let plane=NSBezierPath()
        plane.move(to:NSPoint(x:225,y:548))
        for (x,y) in [(802,800),(565,218),(460,443),(705,705),(429,481)] {
            plane.line(to:NSPoint(x:x,y:y))
        }
        plane.close()
        plane.lineJoinStyle = .round
        plane.lineWidth = 31
        NSColor(srgbRed:0.71,green:0.98,blue:0.46,alpha:1).set()
        plane.fill(); plane.stroke()
        image.unlockFocus()
        let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!
        let name="icon_\(points)x\(points)" + (factor == 2 ? "@2x":"") + ".png"
        try rep.representation(using:.png,properties:[:])!.write(to:folder.appendingPathComponent(name))
    }
}
