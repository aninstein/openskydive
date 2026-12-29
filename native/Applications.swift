import AppKit

// Only surface names the user actually mentioned. Do not send a software inventory
// or local installation paths to a planner.
@MainActor func requestedApplications(_ goal: String) -> [String:String] {
    let fm = FileManager.default
    var matches = [String:Set<String>]()
    func include(_ name:String, _ bundle:String) {
        guard name.count >= 2,
              goal.localizedCaseInsensitiveContains(name) else {return}
        matches[name,default:[]].insert(bundle)
    }
    // The Codex desktop bundle may be displayed as ChatGPT.
    if let url=NSWorkspace.shared.urlForApplication(withBundleIdentifier:"com.openai.codex"),
       Bundle(url:url)?.bundleIdentifier=="com.openai.codex" {include("Codex","com.openai.codex")}
    let roots = OpenTarget.appDirectories(home:NSHomeDirectory())
    for path in roots {
        let root = URL(fileURLWithPath:path,isDirectory:true)
        for url in (try? fm.contentsOfDirectory(at:root,includingPropertiesForKeys:nil,options:[.skipsHiddenFiles])) ?? [] where url.pathExtension=="app" {
            var names = [url.deletingPathExtension().lastPathComponent,
                         (fm.displayName(atPath:url.path) as NSString).deletingPathExtension]
            let resources=url.appendingPathComponent("Contents/Resources")
            let table=resources.appendingPathComponent("InfoPlist.loctable")
            if let data=try? Data(contentsOf:table,options:.mappedIfSafe),data.count<2_000_000,
               let translations=try? PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any] {
                for locale in ["zh_CN","zh-Hans","zh_TW","en"] {
                    if let strings=translations[locale] as? [String:Any] {
                        names += ["CFBundleDisplayName","CFBundleName"].compactMap{strings[$0] as? String}
                    }
                }
            }
            guard names.contains(where:{goal.localizedCaseInsensitiveContains($0)}),
                  let bundle=Bundle(url:url)?.bundleIdentifier else {continue}
            for name in names where !name.isEmpty {matches[name,default:[]].insert(bundle)}
        }
    }
    // The installed app may advertise only its English name.
    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: ChatAccess.bundle),
       Bundle(url: url)?.bundleIdentifier == ChatAccess.bundle {
        for label in ["微信", "WeChat"] { include(label, ChatAccess.bundle) }
    }
    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier:"com.electron.lark"),
       Bundle(url:url)?.bundleIdentifier=="com.electron.lark" {
        for label in ["飞书","Lark","Feishu"] {include(label,"com.electron.lark")}
    }
    for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
        if let name=app.localizedName,let id=app.bundleIdentifier {include(name,id)}
    }
    if let url=NSWorkspace.shared.urlForApplication(toOpen:URL(string:"https://example.com")!),
       let bundle=Bundle(url:url)?.bundleIdentifier {
        for label in ["浏览器","browser"] {include(label,bundle)}
    }
    return matches.compactMapValues{$0.count==1 ? $0.first : nil}
}

// Match exact installed names, never open arbitrary paths, folders or schemes.
@MainActor func launchBundle(_ name: String) -> String? {
    let aliases = ["飞书":"com.electron.lark", "lark":"com.electron.lark", "feishu":"com.electron.lark",
                   "访达":"com.apple.finder", "finder":"com.apple.finder","chrome":"com.google.Chrome",
                   "计算器":"com.apple.calculator", "钉钉":"com.alibaba.DingTalkMac","zoom":"us.zoom.xos"]
    let key = name.lowercased()
    guard (2...48).contains(name.count), name.range(of:#"^[\p{L}\p{N} ]+$"#,options:.regularExpression) != nil else { return nil }
    if let bundle = aliases[key] { return bundle }
    let matches = requestedApplications(name).filter { $0.key.lowercased() == key }
    guard Set(matches.values).count == 1, let bundle = matches.values.first,
          bundle.range(of:"terminal|iterm|scripteditor|keychainaccess|passwords",options:[.regularExpression,.caseInsensitive]) == nil else { return nil }
    return bundle
}
