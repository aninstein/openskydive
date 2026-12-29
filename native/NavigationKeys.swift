import AppKit
import Carbon.HIToolbox

// Read only command metadata from the current application's menu. No
// recent-document titles or arbitrary menu strings cross the process boundary.
struct NavigationKey: Equatable {
    let command:String
    let key:String
    let modifiers:[String]
    var json:JSON {["command":command,"key":key,"modifiers":modifiers,"source":"menu"]}
    static let commands:[String:[String]] = [
        "downloads":["下载内容","下载项","下载","显示下载项","downloads","show downloads"],
        "history":["显示完整历史记录","显示所有历史记录","显示全部历史记录","历史记录","show full history","show all history","history"],
        "settings":["设置","偏好设置","settings","preferences"],
        "address":["打开位置","聚焦地址栏","open location","focus address bar"],
        "find":["查找","在页面中查找","find","find in page"],
        "project":["在文件中查找","在路径中查找","在项目中查找","find in files","find in path","search in files"],
        "symbol":["转到符号","go to symbol","navigate to symbol","symbol"],
        "file":["转到文件","快速打开","go to file","quick open"],
        "definition":["转到定义","转到声明或用法","go to definition","go to declaration or usages"],
        "nextTab":["选择下一个标签页","选择下一个标签","显示下一个标签页","select next tab","show next tab"],
        "prevTab":["选择上一个标签页","选择上一个标签","显示上一个标签页","select previous tab","show previous tab"],
        "nextWindow":["循环浏览窗口","切换到下一个窗口","cycle through windows","move focus to next window"],
        "folder":["前往文件夹","go to folder"],
        "palette":["命令面板","command palette","show all commands"]
    ]
    static func name(_ title:String) -> String? {
        let label=title.lowercased().trimmingCharacters(in:CharacterSet(charactersIn:"… ."))
        return commands.first{$0.value.contains(label)}?.key
    }
    static func decode(_ command:String,code:Int,flags:Int) -> NavigationKey? {
        guard (0...15).contains(flags),let key=keys.first(where:{Int($0.value)==code})?.key,
              !["q","delete","backspace","enter","esc","space"].contains(key) else {return nil}
        var mods=[String]()
        if flags & 8 == 0 {mods.append("cmd")}
        if flags & 4 != 0 {mods.append("ctrl")}
        if flags & 2 != 0 {mods.append("alt")}
        if flags & 1 != 0 {mods.append("shift")}
        guard mods.contains("cmd") || mods.contains("ctrl") else {return nil}
        return .init(command:command,key:key,modifiers:mods)
    }
    // AppKit commonly exposes only a character. Resolve it against the
    // actual hardware layout (including when an IME is active).
    static func characterCodes() -> [String:Int] {
        let layout=TISCopyCurrentKeyboardLayoutInputSource().takeRetainedValue()
        guard let ptr=TISGetInputSourceProperty(layout,kTISPropertyUnicodeKeyLayoutData) else {return [:]}
        let data=Unmanaged<CFData>.fromOpaque(ptr).takeUnretainedValue()
        guard let bytes=CFDataGetBytePtr(data) else {return [:]}
        let table=UnsafeRawPointer(bytes).assumingMemoryBound(to:UCKeyboardLayout.self)
        var result=[String:Int]()
        for code in keys.values {
            var output=[UniChar](repeating:0,count:8)
            var count=0
            var dead:UInt32=0
            guard UCKeyTranslate(table,code,UInt16(kUCKeyActionDisplay),0,UInt32(LMGetKbdType()),
                                 OptionBits(kUCKeyTranslateNoDeadKeysMask),&dead,8,&count,&output)==noErr,
                  count==1 else {continue}
            let key=String(utf16CodeUnits:output,count:count).lowercased()
            result[key]=result[key]==nil ? Int(code) : -1
        }
        return result
    }
    static func read(_ app:AXUIElement, layoutCodes:[String:Int]?=nil) -> [NavigationKey] {
        AXUIElementSetMessagingTimeout(app,0.08)
        guard let bar=axElement(app,kAXMenuBarAttribute) else {return []}
        let deadline=ProcessInfo.processInfo.systemUptime+0.35
        let codes=layoutCodes ?? characterCodes()
        func virtualKey(_ node:AXUIElement) -> Int? {
            if let value=attribute(node,"AXMenuItemCmdVirtualKey") as? Int {return value}
            guard let char=attribute(node,"AXMenuItemCmdChar") as? String else {return nil}
            return codes[char.lowercased()]
        }
        var queue=[(bar,0)], found=[NavigationKey](), seen=[String:Int]()
        var index=0
        while index<queue.count {
            if ProcessInfo.processInfo.systemUptime>deadline || index>=520 {return []}
            let (node,depth)=queue[index]
            index+=1
            if depth%2==1 && depth>=3,
               let flags=attribute(node,"AXMenuItemCmdModifiers") as? Int,
               let code=virtualKey(node),
               let item=decode("",code:code,flags:flags),
               attribute(node,kAXEnabledAttribute) as? Bool == true {
                let signature=item.modifiers.joined(separator:"+")+"+"+item.key
                seen[signature,default:0]+=1
                if let title=attribute(node,kAXTitleAttribute) as? String,let id=name(title) {
                    found.append(.init(command:id,key:item.key,modifiers:item.modifiers))
                }
            }
            if depth<5,let children=attribute(node,kAXChildrenAttribute) as? [AXUIElement] {
                if children.count>520-queue.count {return []}
                queue.append(contentsOf:children.map{($0,depth+1)})
            }
        }
        return found.filter { candidate in
            seen[candidate.modifiers.joined(separator:"+")+"+"+candidate.key]==1 &&
            found.filter{$0.command==candidate.command}.count==1
        }
    }
    static func layout() -> String {
        func id(_ source:TISInputSource) -> String {
            guard let ptr=TISGetInputSourceProperty(source,kTISPropertyInputSourceID) else {return "unknown"}
            return Unmanaged<CFString>.fromOpaque(ptr).takeUnretainedValue() as String
        }
        return id(TISCopyCurrentKeyboardInputSource().takeRetainedValue()) + "|" +
            id(TISCopyCurrentKeyboardLayoutInputSource().takeRetainedValue())
    }
}
