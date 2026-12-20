import AppKit

// Fixed actions are never proposed by a model or constructed from OCR text.
enum Routine: String {
    case chinext, document, wechat, application, webpage, calculator

    func summary(_ name: String = "") -> String {
        if self == .webpage { return "打开目标网页" }
        if self == .calculator { return "计算 "+name }
        if self == .application { return "打开" + name }
        if self == .wechat { return "打开微信" }
        return self == .document ? "打开飞书，使用本机 lark-cli 登录的用户账号创建一份空白文档。" :
            "打开东方财富创业板指行情页，并向腾讯行情查询 399006。"
    }

    @MainActor func run(_ panel: Controls, name: String = "", browser:String = "default") async throws -> JSON {
        panel.activityLink?.update(self == .webpage || self == .chinext ? .browser :
            self == .calculator ? .execute : .open)
        if self == .webpage { return try await openWebPage(name,browser:browser,panel:panel) }
        if self == .calculator { return try await calculateInApp(name,panel:panel) }
        let workspace=NSWorkspace.shared
        let opened: JSON=["status":"opened","completed":1]
        let failed: JSON=["status":"open-failed","completed":0]
        let missing: JSON=["status":"app-missing","completed":0]
        try await panel.check()
        panel.show("正在" + summary(name))
        let page=URL(string:"https://quote.eastmoney.com/zs399006.html")!
        if self == .chinext { return workspace.open(page) ? opened : failed }
        let bundle: String
        if self == .application {
            guard let resolved = launchBundle(name) else { return missing }
            bundle = resolved
        } else {
            bundle = self == .wechat ? ChatAccess.bundle : "com.electron.lark"
        }
        if self == .application || self == .wechat {
            return try await AppNavigation.launch(bundle,name:self == .wechat ? "微信" : name,panel:panel)
        }
        guard let url=workspace.urlForApplication(withBundleIdentifier:bundle),
              Bundle(url:url)?.bundleIdentifier == bundle else { return missing }
        let config=NSWorkspace.OpenConfiguration()
        config.activates=true
        guard let app=try? await workspace.openApplication(at:url, configuration:config) else {return failed}
        try await panel.check()
        if !app.isActive { _=app.activate(options:[.activateAllWindows]) }
        for _ in 0..<60 {
            try await panel.check()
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
