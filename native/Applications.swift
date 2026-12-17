import AppKit

// Only surface names the user actually mentioned. Do not send a software inventory
// or local installation paths to a planner.
@MainActor func requestedApplications(_ goal: String) -> [String:String] {
    let fm = FileManager.default
    var matches = [String:Set<String>]()
    func include(_ name:String, _ bundle:String) {
        guard name.count >= 2, !isWeChat(bundle),
              goal.localizedCaseInsensitiveContains(name) else {return}
        matches[name,default:[]].insert(bundle)
    }
    let roots = ["/Applications", "/Applications/Utilities", "/System/Applications",
                 "/System/Applications/Utilities", NSHomeDirectory()+"/Applications"]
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
            guard !isWeChat(bundle) else {continue}
            for name in names where !name.isEmpty {matches[name,default:[]].insert(bundle)}
        }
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
