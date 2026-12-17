import AppKit

// Fixed actions are never proposed by a model or constructed from OCR text.
enum Routine: String {
    case chinext, document

    func summary() -> String {
        self == .document ? "打开飞书，使用本机 lark-cli 登录的用户账号创建一份空白文档。" :
            "打开东方财富创业板指行情页，并向腾讯行情查询 399006。"
    }

    @MainActor func run(_ panel: Controls) async throws -> JSON {
        let workspace=NSWorkspace.shared
        let opened: JSON=["status":"opened","completed":1]
        let failed: JSON=["status":"open-failed","completed":0]
        let missing: JSON=["status":"app-missing","completed":0]
        try await panel.check()
        panel.show(self == .document ? "正在打开飞书" : "正在打开行情页")
        let page=URL(string:"https://quote.eastmoney.com/zs399006.html")!
        if self == .chinext { return workspace.open(page) ? opened : failed }
        let bundle="com.electron.lark"
        guard let url=workspace.urlForApplication(withBundleIdentifier:bundle) else { return missing }
        let config=NSWorkspace.OpenConfiguration()
        config.activates=true
        guard let app=try? await workspace.openApplication(at:url, configuration:config) else {return failed}
        if !app.isActive { _=app.activate(options:[.activateAllWindows]) }
        for _ in 0..<60 {
            if workspace.frontmostApplication?.processIdentifier == app.processIdentifier { break }
            try await Task.sleep(for:.milliseconds(100))
        }
        guard !app.isTerminated, workspace.frontmostApplication?.processIdentifier == app.processIdentifier,
              app.bundleIdentifier == bundle else { return failed }
        try await panel.check()
        if self == .document {panel.show("正在用飞书 CLI 创建空白文档，请勿重复提交")}
        return opened
    }
}

func isWeChat(_ bundle:String?) -> Bool {
    guard let id=bundle?.lowercased() else{return false}
    return id=="com.tencent.xinwechat" || id.hasPrefix("com.tencent.xinwechat.") || id.hasPrefix("com.tencent.flue.wechat")
}
