import AppKit
import WebKit

final class InkPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class InkSurface: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

@MainActor final class Host: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var panel: InkPanel!
    var web: WKWebView!
    var status: NSStatusItem!
    var pending = [Data]()
    var ready = false
    var pass = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main!
        panel = InkPanel(contentRect: screen.frame, styleMask: [.borderless,.nonactivatingPanel],
                         backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        panel.hidesOnDeactivate = false
        panel.ignoresMouseEvents = true
        panel.title = "OpenSkydive Screen Ink"
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "ink")
        web = InkSurface(frame: panel.contentView!.bounds, configuration: config)
        web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = self
        web.allowsMagnification = false
        panel.contentView = web
        let url = Bundle.main.url(forResource: "ink", withExtension: "html")!
        web.loadFileURL(url, allowingReadAccessTo: url)
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        status.button?.image = NSImage(systemSymbolName:"pencil.and.scribble", accessibilityDescription:"屏幕画板")
        status.button?.toolTip = "屏幕画板 · 切换编辑和穿透"
        status.button?.target = self
        status.button?.action = #selector(toggle)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        web.evaluateJavaScript("layoutTop(\(Int(panel.screen.map { $0.frame.maxY - $0.visibleFrame.maxY } ?? 40)))")
        panel.orderFrontRegardless()
        if pending.isEmpty { mode(false) } else { flush() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { NSApp.terminate(nil) }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if ready { mode(false) }
        return true
    }
    @objc func toggle() { if ready { mode(!pass) } }
    func mode(_ value: Bool) {
        pass = value
        panel.ignoresMouseEvents = pass
        if pass {
            // Release keyboard focus as well as pointer capture.
            if panel.isKeyWindow { panel.orderOut(nil); panel.orderFrontRegardless() }
        }
        else { panel.makeKeyAndOrderFront(nil); panel.makeFirstResponder(web) }
        status.button?.image = NSImage(systemSymbolName:pass ? "pencil.circle.fill":"pencil.and.scribble", accessibilityDescription:"屏幕画板")
        web.evaluateJavaScript("setPass(\(pass))")
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let command = message.body as? String else { return }
        switch command {
        case "pass": mode(true)
        case "quit": NSApp.terminate(nil)
        default: break
        }
    }
    func application(_ sender: NSApplication, openFile filename: String) -> Bool {
        let url = URL(fileURLWithPath:filename)
        guard filename.hasSuffix(".skyboard"),
              let info = try? url.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey]),
              info.isRegularFile == true, (info.fileSize ?? Int.max) <= 65536,
              let data = try? Data(contentsOf:url),
              let obj = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              let items = obj["items"] as? [[String:Any]], (1...80).contains(items.count)
        else { return false }
        pending.append(data)
        if ready { flush() }
        return true
    }
    func flush() {
        for data in pending {
            let json = String(decoding:data,as:UTF8.self)
            web.callAsyncJavaScript("return drawScene(JSON.parse(payload))", arguments:["payload":json],
                                    in:nil,in:.page) { [weak self] result in
                if case .success(let value) = result, let show = value as? Bool, show {
                    self?.mode(true)
                } else { self?.mode(false) }
            }
        }
        pending.removeAll()
    }
}
let app = NSApplication.shared
let host = Host()
app.setActivationPolicy(.accessory)
app.delegate = host
app.run()
