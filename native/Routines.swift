import AppKit

// Fixed actions are never proposed by a model or constructed from OCR text.
enum Routine: String {
    case chinext, document, wechat, application, webpage, calculator, iterm, itermDownloads

    func summary(_ name: String = "") -> String {
        if self == .iterm { return "打开 iTerm2" }
        if self == .itermDownloads { return "使用 iTerm2 新会话打开下载目录" }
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
        if self == .itermDownloads { return try await openDownloads(panel) }
        let workspace=NSWorkspace.shared
        let opened: JSON=["status":"opened","completed":1]
        let failed: JSON=["status":"open-failed","completed":0]
        let missing: JSON=["status":"app-missing","completed":0]
        try await panel.check()
        panel.show("正在" + summary(name))
        let page=URL(string:"https://quote.eastmoney.com/zs399006.html")!
        if self == .chinext { return workspace.open(page) ? opened : failed }
        let bundle: String
        if self == .iterm {
            guard panel.route?.explicit != true, panel.route?.locked != true, panel.route?.dockOnly != true else {return failed}
            bundle="com.googlecode.iterm2"
        } else if self == .application {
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
        if self == .iterm {
            return ["status":"opened","completed":1,"bundle":bundle,"verifiedBy":"foreground-app"]
        }
        if self == .document {panel.show("正在用飞书 CLI 创建空白文档，请勿重复提交")}
        return opened
    }
}

// Fixed directory intent. Do not type into a terminal, accept a script or
// derive a path from a transcript. Only inspect new shells under this app.
@MainActor private func openDownloads(_ panel:Controls) async throws -> JSON {
    let id="com.googlecode.iterm2"
    let failed:JSON=["status":"open-failed","completed":0]
    let workspace=NSWorkspace.shared
    guard panel.route?.explicit != true, panel.route?.locked != true, panel.route?.dockOnly != true,
          let url=AppNavigation.installed(id),Bundle(url:url)?.bundleIdentifier==id,
          let folder=FileManager.default.urls(for:.downloadsDirectory,in:.userDomainMask).first,
          (try? folder.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else {return failed}
    func descendants(_ app:NSRunningApplication) -> Set<pid_t>? {
        var seen=Set<pid_t>(),queue=[app.processIdentifier]
        while let pid=queue.popLast() {
            var children=[pid_t](repeating:0,count:256)
            let n=proc_listchildpids(pid,&children,Int32(256*MemoryLayout<pid_t>.stride))
            guard n>=0,n<256,seen.count<1024 else {return nil}
            for child in children.prefix(Int(n)) where child>0 && seen.insert(child).inserted {
                queue.append(child)
            }
        }
        return seen
    }
    func arrived(_ pid:pid_t) -> Bool {
        var name=[CChar](repeating:0,count:1024)
        guard proc_pidpath(pid,&name,UInt32(name.count))>0,
              ["bash","zsh","sh","fish","nu","tcsh"].contains(URL(fileURLWithPath:String(cString:name)).lastPathComponent)
        else {return false}
        var info=proc_vnodepathinfo()
        let size=Int32(MemoryLayout<proc_vnodepathinfo>.size)
        guard proc_pidinfo(pid,PROC_PIDVNODEPATHINFO,0,&info,size)==size else {return false}
        let path=withUnsafeBytes(of:info.pvi_cdir.vip_path) { String(decoding:$0.prefix(while:{$0 != 0}),as:UTF8.self) }
        return path==folder.resolvingSymlinksInPath().path
    }
    var before=Set<pid_t>()
    for app in NSRunningApplication.runningApplications(withBundleIdentifier:id) {
        guard let children=descendants(app) else {return failed}
        before.formUnion(children)
    }
    try await panel.check()
    panel.show("在 iTerm2 打开下载目录")
    guard let app=try? await workspace.open([folder],withApplicationAt:url,configuration:.init()),
          app.bundleIdentifier==id else {return failed}
    for _ in 0..<50 {
        try await Task.sleep(for:.milliseconds(100))
        try await panel.check()
        if workspace.frontmostApplication?.processIdentifier==app.processIdentifier,
           let children=descendants(app), children.subtracting(before).contains(where:arrived) {
            return ["status":"opened","completed":1,"bundle":id,"verifiedBy":"new-shell-downloads"]
        }
    }
    return failed
}
