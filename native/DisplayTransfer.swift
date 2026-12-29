import AppKit

// Deliberately narrow local form transfer. Never put the value in the pasteboard,
// model context, log or receipt. Only one empty, labelled, ordinary field may change.
struct DisplayTransfer:Decodable {
    struct Endpoint:Decodable {
        let display:String?
        let app:String
    }
    let source,destination:Endpoint
    let field:String

    @MainActor func fill(_ route:DisplayRoute, panel:Controls) async throws -> JSON {
        guard AXIsProcessTrusted(),field.range(of:#"^[\p{L}\p{N}]{1,20}(?:号|编号|编码|ID)$"#,options:.regularExpression) != nil,
              field.range(of:"密码|密钥|凭证|验证码|证件|身份证|银行|卡号|手机|电话|账号|帐号|token|password|secret",options:[.regularExpression,.caseInsensitive])==nil
        else {throw Failure("仅支持普通编号字段")}
        let layout=route.layout, start=route.id
        func locate(_ end:Endpoint) throws -> DesktopWindow {
            let screen=try end.display.map{try layout.resolve($0,from:start)}
            guard !route.locked || screen==nil || screen==start else {throw Failure("任务已限制在单一屏幕")}
            guard let id=launchBundle(end.app) else {throw Failure("无法确认目标应用")}
            let windows=DesktopWindow.visible(layout).filter { w in
                NSRunningApplication(processIdentifier:w.pid)?.bundleIdentifier==id &&
                (screen==nil || screen==w.screen) && (!route.locked || w.screen==start)
            }
            let local=windows.filter{$0.screen==start}
            if local.count==1 {return local[0]}
            guard windows.count==1 else {throw Failure("没有唯一匹配的窗口，请指定屏幕")}
            return windows[0]
        }
        let from=try locate(source), to=try locate(destination)
        func current(_ w:DesktopWindow) -> Bool {
            guard route.current(),NSWorkspace.shared.frontmostApplication?.processIdentifier==w.pid,
                  focusedWindow(w.pid).flatMap(elementRect).map(w.matches)==true,!secureInput(w.pid) else {return false}
            return DesktopWindow.visible(layout).contains{$0.id==w.id && $0.pid==w.pid && $0.rect==w.rect}
        }
        func controls(_ w:DesktopWindow) async throws -> [ObservedControl] {
            try await panel.check()
            guard route.current(),let app=NSRunningApplication(processIdentifier:w.pid) else {throw Failure("目标屏已变化")}
            try route.move(w.screen,reason:"transfer")
            panel.activityLink?.screen=route.label
            panel.show((w.id==from.id ? "读取":"填写")+field+" · "+route.label)
            let list=attribute(AXUIElementCreateApplication(w.pid),kAXWindowsAttribute) as? [AXUIElement] ?? []
            let hits=list.filter{elementRect($0).map(w.matches)==true}
            guard hits.count==1 else {throw Failure("目标窗口已变化")}
            try panel.ownership?.check()
            AXUIElementPerformAction(hits[0],kAXRaiseAction as CFString)
            if !app.isActive {_=app.activate(options:[])}
            for _ in 0..<16 {
                if current(w) {return observedControls(hits[0],Display(w.screen))}
                try await Task.sleep(for:.milliseconds(40))
            }
            throw Failure("目标窗口未获得焦点")
        }
        let values=try await controls(from).compactMap { item -> String? in
            guard item.snapshot.role=="AXStaticText" else {return nil}
            let parts=item.snapshot.name.split(maxSplits:1,whereSeparator:{$0==":" || $0=="："})
            guard parts.count==2,parts[0].trimmingCharacters(in:.whitespaces)==field else {return nil}
            return parts[1].trimmingCharacters(in:.whitespaces)
        }
        guard current(from),values.count==1,let value=values.first,
              value.range(of:#"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"#,options:.regularExpression) != nil
        else {throw Failure("无法唯一核对来源编号，未填写")}
        let fields=try await controls(to).filter{$0.snapshot.name==field && $0.snapshot.role=="AXTextField"}
        guard fields.count==1,let item=fields.first,current(to),item.stillValid(),
              attribute(item.node,kAXValueAttribute) as? String=="",
              attribute(item.node,kAXSubroleAttribute) as? String != "AXSecureTextField"
        else {throw Failure("请确认唯一空白的目标输入框")}
        AXUIElementSetMessagingTimeout(item.node,0.6)
        try panel.ownership?.check()
        AXUIElementSetAttributeValue(item.node,kAXFocusedAttribute as CFString,kCFBooleanTrue)
        try await panel.check()
        guard current(to),item.stillValid(),
              let focus=axElement(AXUIElementCreateApplication(to.pid),kAXFocusedUIElementAttribute),CFEqual(focus,item.node),
              attribute(item.node,kAXValueAttribute) as? String==""
        else {throw Failure("无法核对空白输入框，未提交")}
        try panel.ownership?.check()
        guard AXUIElementSetAttributeValue(item.node,kAXValueAttribute as CFString,value as CFString) == .success,
              current(to),attribute(item.node,kAXValueAttribute) as? String==value
        else {throw Failure("无法核对目标焦点或回读值，未提交")}
        return ["status":"filled","completed":1,"sourceDisplay":Int(from.screen),"inputDisplay":Int(to.screen),
                "windowID":Int(to.id),"displayReason":"transfer","verifiedBy":"field-readback","submitted":false]
    }
}
