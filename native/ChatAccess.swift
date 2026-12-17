import AppKit

// Per-click capabilities for the standalone panel only. No model or arbitrary
// input event can use this entry point. The user picks the chat and field.
enum ChatAccess: String {
    case launch, view, draft

    var title: String {
        switch self {
        case .launch: return "仅打开微信"
        case .view: return "只读当前微信窗口 · 仅本机预览"
        case .draft: return "填写微信草稿 · 不发送"
        }
    }

    static func validDraft(_ value:String)->Bool {
        !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && value.count <= 120 &&
        value.rangeOfCharacter(from:.controlCharacters.union(.newlines)) == nil
    }

    @MainActor func perform(_ panel:Controls, text:String, verify:() throws -> Void) async throws -> JSON {
        let workspace=NSWorkspace.shared
        let bundle="com.tencent.xinWeChat"
        let failed:JSON=["status":"chat-unavailable"]
        try verify()
        if self == .launch {
            guard let url=workspace.urlForApplication(withBundleIdentifier:bundle),
                  Bundle(url:url)?.bundleIdentifier == bundle else {return failed}
            let config=NSWorkspace.OpenConfiguration()
            config.activates=true
            guard let app=try? await workspace.openApplication(at:url,configuration:config),
                  app.bundleIdentifier==bundle else {return failed}
            for _ in 0..<25 {
                if app.isActive {return ["status":"opened"]}
                try await Task.sleep(for:.milliseconds(100))
            }
            return failed
        }
        guard AXIsProcessTrusted() else {return ["status":"need-access"]}
        for t in (1...5).reversed() {
            try verify()
            panel.show("请切到微信" + (self == .draft ? "，点选空白聊天输入框" : "") + " · \(t) 秒")
            try await Task.sleep(for:.seconds(1))
        }
        try verify()
        guard let app=workspace.frontmostApplication,app.bundleIdentifier==bundle,
              !secureInput(app.processIdentifier),let win=focusedWindow(app.processIdentifier) else {return failed}
        let pid=app.processIdentifier
        if self == .view {
            let labels=controls(win,Display(CGMainDisplayID())).filter{$0["role"] as? String == "AXStaticText"}
                .compactMap{$0["text"] as? String}.prefix(32)
            guard !labels.isEmpty,app.isActive else {return failed}
            return ["status":"chat-view","text":String(labels.joined(separator:"\n").prefix(1800))]
        }
        let root=AXUIElementCreateApplication(pid)
        var writable:DarwinBoolean=false
        guard Self.validDraft(text),let field=axElement(root,kAXFocusedUIElementAttribute),
              attribute(field,kAXRoleAttribute) as? String=="AXTextArea",
              let owner=axElement(field,kAXWindowAttribute),CFEqual(owner,win),
              AXUIElementIsAttributeSettable(field,kAXValueAttribute as CFString,&writable) == .success,
              writable.boolValue,attribute(field,kAXValueAttribute) as? String=="",
              let current=axElement(root,kAXFocusedUIElementAttribute),CFEqual(current,field),
              app.isActive else {return failed}
        try verify()
        guard AXUIElementSetAttributeValue(field,kAXValueAttribute as CFString,text as CFString) == .success,
              attribute(field,kAXValueAttribute) as? String==text else {return ["status":"chat-check"]}
        return ["status":"chat-draft"]
    }
}
