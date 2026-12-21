import Foundation

// Online model actions that require manual takeover are never queued for approval.
enum ActionReview {
    private static let sensitive = #"支付|付款|转账|汇款|购买|下单|结算|交易|删除|移除|清空|抹掉|废纸篓|卸载|发送|发出|发布|提交|上传|共享|允许|同意|授权|批准|授予|信任|权限|登录|解锁|密码|密钥|验证码|集成|确认|确定|\b(pay(ment)?|transfer|buy|purchase|checkout|order|delete|remove|erase|trash|discard|uninstall|send|post|submit|publish|upload|share|allow|approve|grant|consent|authorize|trust|permissions?|sign in|log in|unlock|password|passcode|api key|integrat(e|ion)|confirm|ok)\b"#

    static func sensitiveLabel(_ text:String) -> Bool {
        text.range(of:sensitive,options:[.regularExpression,.caseInsensitive]) != nil
    }

    static func requiresTakeover(_ action:Action, labels:[String], bundle:String?) -> Bool {
        if action.then != nil || action.repeats != nil ||
            (action.kind != "key" && !(action.modifiers ?? []).isEmpty) {return true}
        switch action.kind {
        case "wait","mark","move","scroll": return false
        case "open": return false // Launch restrictions also apply in the planner.
        case "drag": return labels.contains(where:sensitiveLabel)
        default: break
        }
        if let bundle, bundle.range(of:"terminal|iterm|scripteditor|keychainaccess|systempreferences|securityagent",
                                    options:[.regularExpression,.caseInsensitive]) != nil { return true }
        if labels.contains(where:sensitiveLabel) { return true }
        switch action.kind {
        case "key":
            let modifiers = action.modifiers ?? []
            if ["enter","delete","backspace","space"].contains(action.key ?? "") { return true }
            if modifiers.contains("ctrl") || modifiers.contains("alt") { return true }
            if modifiers.contains("cmd") {
                return modifiers.count != 1 || ![",","f","a","l","c","v","tab","left","right"].contains(action.key ?? "")
            }
            return false
        case "type": return false
        default: return false
        }
    }
}
