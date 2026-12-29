import AppKit

// Readable output lives on the current display, independent of the composer.
// No activation, key equivalent, HTML, automatic links or pasteboard access.
@MainActor final class PageReply: NSObject {
    private var layer: NSPanel?
    static func needsSpace(_ text:String) -> Bool {
        text.count>78 || text.split(whereSeparator: \.isNewline).count>1
    }

    static func placement(in visible:CGRect, avoiding composer:CGRect, height:CGFloat) -> CGRect {
        let area=visible.insetBy(dx:20,dy:20)
        let w=min(480,area.width), h=min(height,area.height*0.58)
        let right=CGRect(x:area.maxX-w,y:area.maxY-h,width:w,height:h)
        let left=CGRect(x:area.minX,y:area.maxY-h,width:w,height:h)
        let avoid=composer.insetBy(dx:-12,dy:-12)
        if !right.intersects(avoid) {return right}
        if !left.intersects(avoid) {return left}
        return CGRect(x:right.minX,y:area.minY,width:w,height:h)
    }

    @objc func dismiss() {
        layer?.orderOut(nil)
        layer=nil
    }

    func show(_ text:String, beside composer:NSWindow) {
        dismiss()
        guard let screen=composer.screen ?? NSScreen.main else {return}
        let visible=screen.visibleFrame
        let width=min(480,visible.width-40)
        guard width>120,visible.height>180 else {return}
        let paragraph=NSMutableParagraphStyle()
        paragraph.lineSpacing=5
        paragraph.paragraphSpacing=8
        paragraph.lineBreakMode = .byWordWrapping
        let content=NSAttributedString(string:text,attributes:[
            .font:NSFont.systemFont(ofSize:16), .foregroundColor:NSColor.labelColor,
            .paragraphStyle:paragraph
        ])
        let bodyWidth=width-64
        let height=ceil(content.boundingRect(with:NSSize(width:bodyWidth,height:.greatestFiniteMagnitude),
            options:[.usesLineFragmentOrigin,.usesFontLeading]).height)+10
        let rect=Self.placement(in:visible,avoiding:composer.frame,height:height+36)
        let panel=NSPanel(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        panel.level = .floating
        panel.isFloatingPanel=true
        panel.hidesOnDeactivate=false
        panel.becomesKeyOnlyIfNeeded=true
        panel.isOpaque=false
        panel.backgroundColor = .clear
        panel.hasShadow=true
        panel.collectionBehavior=[.transient,.ignoresCycle,.fullScreenAuxiliary]
        let glass=NSVisualEffectView(frame:NSRect(origin:.zero,size:rect.size))
        glass.material = .popover
        glass.state = .active
        glass.blendingMode = .behindWindow
        glass.wantsLayer=true
        glass.layer?.cornerRadius=18
        glass.layer?.masksToBounds=true
        panel.contentView=glass
        let scroll=NSScrollView(frame:NSRect(x:20,y:14,width:width-56,height:rect.height-30))
        scroll.drawsBackground=false
        scroll.hasVerticalScroller=height>scroll.frame.height
        scroll.scrollerStyle = .overlay
        let body=NSTextField(labelWithAttributedString:content)
        body.maximumNumberOfLines=0
        body.cell?.wraps=true
        body.lineBreakMode = .byWordWrapping
        body.frame=NSRect(x:0,y:0,width:bodyWidth+4,height:height)
        scroll.documentView=body
        glass.addSubview(scroll)
        body.scrollToVisible(NSRect(x:0,y:0,width:1,height:1))
        let close=NSButton(image:NSImage(systemSymbolName:"xmark",accessibilityDescription:"收起页面说明")!,target:self,action:#selector(dismiss))
        close.isBordered=false
        close.frame=NSRect(x:width-33,y:rect.height-35,width:26,height:26)
        close.contentTintColor = .secondaryLabelColor
        glass.addSubview(close)
        layer=panel
        panel.orderFrontRegardless()
    }
}
