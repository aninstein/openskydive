import AppKit

// No desktop access or generated input. Exercise the same OCR and action checks as a session.
@MainActor func selfTest() throws {
    _ = NSApplication.shared
    try testOnlineAndVoice()
    let audio = Data("{\"code\":0,\"data\":\"YQ==\"}\n{\"code\":0,\"data\":\"Yg==\"}\n".utf8)
    let end = Data("{\"code\":20000000}\n".utf8)
    guard try Doubao.decodeAudio(audio + end) == Data("ab".utf8),
          (try? Doubao.decodeAudio(audio)) == nil,
          (try? Doubao.decodeAudio(end)) == nil else { throw Failure("voice chunks") }
    guard ChatAccess(rawValue:"send")==nil,ChatAccess.validDraft("天气不错"),
          !ChatAccess.validDraft("a\rb"),!ChatAccess.validDraft("a\nb"),
          !ChatAccess.validDraft("a\u{2028}b"),!ChatAccess.validDraft("  ")
          else {throw Failure("invalid chat capabilities")}
    guard isWeChat("com.tencent.xinWeChat"),isWeChat("com.tencent.xinwechat.xplayer"),
          !isWeChat("com.electron.lark") else {throw Failure("application protection failed")}
    let chat = try JSONDecoder().decode(Action.self, from:Data(#"{"kind":"open","text":"com.tencent.xinWeChat"}"#.utf8))
    if (try? chat.validate(Display(CGMainDisplayID()),control:true)) != nil {throw Failure("model may not launch WeChat")}
    let screen = Display(CGMainDisplayID())
    let p = try screen.global(screen.width/2, screen.height/2)
    guard screen.pixel(p) == [screen.width/2, screen.height/2] else { throw Failure("coordinate conversion failed") }
    for raw in [#"{"kind":"click","x":-1,"y":0}"#, #"{"kind":"key","key":"oops"}"#,
                #"{"kind":"type","text":""}"#, #"{"kind":"wait","ms":2001}"#] {
        let action = try JSONDecoder().decode(Action.self, from: Data(raw.utf8))
        if (try? action.validate(screen, control: true)) != nil { throw Failure("invalid action accepted") }
    }
    let click = try JSONDecoder().decode(Action.self, from: Data(#"{"kind":"click","x":0,"y":0}"#.utf8))
    try click.validate(screen, control: true)
    if (try? click.validate(screen, control: false)) != nil { throw Failure("guide allowed input") }
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: screen.width, pixelsHigh: screen.height,
                                 bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                 colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSColor.white.setFill()
    NSRect(origin: .zero, size: bitmap.size).fill()
    ("OPENSKYDIVE 2026" as NSString).draw(at: CGPoint(x: 50, y: 80), withAttributes: [.font: NSFont.systemFont(ofSize: 48), .foregroundColor: NSColor.black])
    NSGraphicsContext.restoreGraphicsState()
    if CommandLine.arguments.contains("--fixture") {
        let jpeg = bitmap.representation(using: .jpeg, properties: [:])!
        reply(["applications":requestedApplications("打开计算器应用"),"jpeg": jpeg.base64EncodedString(), "width": screen.width, "height": screen.height])
        return
    }
    let submitted = Controls(goal:"测试",control:true,image:false,local:true,screen:NSScreen.screens.first!,visible:false,submitted:true)
    guard !submitted.panel.styleMask.contains(.titled),submitted.panel.canBecomeKey,
          submitted.panel.isMovableByWindowBackground else {throw Failure("unexpected progress panel chrome")}
    guard submitted.approved, submitted.review.state == .off, submitted.primary.title == "暂停",submitted.task.isHidden,
          !submitted.panel.isVisible else {throw Failure("direct run should not require confirmation")}
    submitted.toggle()
    guard submitted.paused else {throw Failure("direct run must still pause")}
    let bar = Controls(goal: "标出保存按钮", control: true, image: true, local: true, screen: NSScreen.screens.first!, visible: false)
    guard bar.panel.frame.width >= 380, bar.panel.frame.height >= 110, bar.panel.frame.height < 500,
          !bar.approved, bar.review.state == .on else { throw Failure("Unexpected panel: \(bar.panel.frame)") }
    bar.toggle()
    guard bar.approved else { throw Failure("panel consent failed") }
    bar.toggle()
    bar.edit.stringValue = "new goal"
    bar.submit()
    guard !bar.paused, bar.feedback == "new goal" else { throw Failure("panel correction failed") }
    let lines = try screen.recognize(bitmap.cgImage!)
    guard lines.contains(where: { ($0["text"] as? String)?.contains("2026") == true }) else { throw Failure("OCR failed") }
}

// Synthetic commands and HTTPS payloads only. No microphone, Keychain or network access.
private func testOnlineAndVoice() throws {
    guard VoiceIntent("  短任务，标出保存按钮。") == .task("标出保存按钮","short"),
          VoiceIntent("长任务，打开计算器") == .task("打开计算器","long"),
          VoiceIntent("暂停队列。") == .pause, VoiceIntent("继续队列") == .resume,
          VoiceIntent("停止当前任务") == .stop, VoiceIntent("打开任务管理") == .board,
          VoiceIntent("取消") == .discard, VoiceIntent("请不要暂停队列") == .task("请不要暂停队列",nil),
          AppleOnDeviceSpeech.request().requiresOnDeviceRecognition else { throw Failure("voice command test") }
    for provider in Provider.allCases {
        var profile = OnlineProfile(provider)
        if provider == .custom {
            profile.base = "https://example.org/v1/chat/completions"
            profile.model = "sample"
        }
        profile.key = "fixture-key"
        let before = profile.reference
        let req = try profile.request(system:"plan",prompt:"target",jpeg:"private-frame")
        guard req.url?.path.hasSuffix("/chat/completions") == true, req.url?.scheme == "https",
              req.value(forHTTPHeaderField:"Authorization") == "Bearer fixture-key",
              !String(decoding:req.httpBody!,as:UTF8.self).contains("private-frame"),
              !String(describing:before.fields).contains(profile.key)
        else { throw Failure("privacy or request format") }
        profile.images = true
        let visual = try profile.request(system:"plan",prompt:"target",jpeg:"private-frame")
        guard String(decoding:visual.httpBody!,as:UTF8.self).contains("private-frame"),
              before != profile.reference else { throw Failure("visual opt-in") }
        profile.base = "http://example.org"
        guard (try? profile.endpoint()) == nil else { throw Failure("HTTP URL allowed") }
    }
    let data = Data(#"{"choices":[{"message":{"content":"ok"}}]}"#.utf8)
    guard try OnlineProfile.response(data,status:200) == "ok",
          (try? OnlineProfile.response(data,status:401)) == nil,
          (try? OnlineProfile.response(Data(),status:200)) == nil else { throw Failure("response validation") }
}
