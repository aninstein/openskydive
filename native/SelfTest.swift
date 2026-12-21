import AppKit
import Security

// No desktop access or generated input. Exercise the same OCR and action checks as a session.
@MainActor func selfTest() throws {
    _ = NSApplication.shared
    try DisplayLayout.checkMapping()
    let page=CGRect(x:0,y:0,width:1280,height:800)
    let path = try MotionSession.gesturePath([[0.25, 0.5], [0.75, 0.75]], in: page)
    guard path == [CGPoint(x: 320, y: 400), CGPoint(x: 960, y: 600)]
    else { throw Failure("motion coordinate scaling") }
    var trail = DragTrail()
    trail.begin(.zero,at:1)
    trail.append(path[0],at:1.1)
    trail.append(path[1],at:1.2)
    trail.end()
    trail.append(.zero,at:1.3)
    guard trail.samples.map({ $0.point }) == path else { throw Failure("drag tail lifetime") }
    for invalid: [[Double]] in [[], [[0.5]], [[0.5,0.6],[1,0.7]], [[0.1,0.02]], [[0,0.6]],
                               Array(repeating: [0.5,0.5], count: 129)] {
        guard (try? MotionSession.gesturePath(invalid, in: page)) == nil
        else { throw Failure("motion path must be validated before press") }
    }
    for height:CGFloat in [600,800,1080,1440] {
        let area=NSRect(x:-1700,y:45,width:1200,height:height)
        for size in ["small","medium","large"] {
            let box=FloatingCard(title:"示例",summary:"测试",size:size).dimensions(in:area)
            guard box.width <= area.width,box.height*3 <= height*2,box.width*16==box.height*9
            else {throw Failure("portrait conclusion geometry")}
        }
    }
    let obstacle=CGRect(x:470,y:430,width:340,height:160)
    for tool: MarkTool in [.text,.pointer,.arrow,.ring,.highlight] {
        for point in [CGPoint(x:10,y:10),CGPoint(x:1278,y:792),CGPoint(x:640,y:400)] {
            let cue=AnnotationLayout(screen:page,target:point,size:CGSize(width:100,height:32),
                                     caption:CGSize(width:250,height:46),tool:tool,avoid:obstacle)
            guard page.contains(cue.bubble), page.contains(cue.outline), !cue.bubble.intersects(cue.outline),
                  !cue.bubble.intersects(obstacle), cue.path(for:tool).isEmpty == (tool == .pointer)
            else {throw Failure("annotation layout")}
        }
    }
    for (raw,expected) in [(#"{"op":"start","goal":"test","mode":"control"}"#,true),
                           (#"{"op":"start","local":true,"goal":""}"#,false),
                           (#"{"op":"start","goal":"test","mode":"guide"}"#,true),
                           (#"{"op":"start","goal":"test","local":true,"image":true}"#,true),
                           (#"{"op":"start","goal":"inspect desktop","submitted":false,"panel":{"x":300,"top":300,"review":true,"recording":false,"expanded":false,"speed":1}}"#,true),
                           (#"{"op":"webStart"}"#,true),
                           (#"{"op":"routine","routine":"application"}"#,true),
                           (#"{"op":"routine","routine":"document"}"#,true),
                           (#"{"op":"chatAccess"}"#,false),
                           (#"{"op":"start","goal":"test","image":true}"#,false)] {
        let request = try JSONDecoder().decode(Request.self,from:Data(raw.utf8))
        guard Service.immediate(request) == expected
        else {throw Failure("direct launch policy")}
    }
    try testOnlineAndVoice()
    try testSpeechConfig()
    let edits = AssistantHost.editMenu()
    guard edits.items.contains(where:{$0.keyEquivalent == "v" && $0.keyEquivalentModifierMask == .command &&
                                      $0.action == #selector(NSText.paste(_:)) && $0.target == nil}),
          edits.items.contains(where:{$0.keyEquivalent == "a" && $0.action == #selector(NSText.selectAll(_:))})
    else {throw Failure("CLI field editing shortcuts")}
    guard SpeechKeyState.lookup(errSecSuccess).label(editing:false) == "密钥已保存",
          SpeechKeyState.saved.label(editing:true) == "新密钥未保存",
          SpeechKeyState.lookup(errSecItemNotFound) == .missing,
          SpeechKeyState.lookup(errSecInteractionNotAllowed) == .unknown
    else {throw Failure("voice credential status")}
    let voiceRequest = try SpeechSource.mossRequest(key:"test",wave:Data("test-wave".utf8))
    let body = String(decoding:voiceRequest.httpBody ?? Data(),as:UTF8.self)
    let speech = try SpeechSource.mossRequest(key:"test",text:"测试",voice:"sample")
    let options = try JSONSerialization.jsonObject(with:speech.httpBody ?? Data()) as? JSON
    guard voiceRequest.url?.path == "/v1/audio/transcriptions",
          voiceRequest.value(forHTTPHeaderField:"Authorization") == "Bearer test",
          body.contains("moss-transcribe-diarize-pro"),body.contains("test-wave"),
          try SpeechSource.transcript(Data(#"{"text":"打开计算器"}"#.utf8)) == "打开计算器",
          (try? SpeechSource.transcript(Data(#"{"text":" "}"#.utf8))) == nil,
          speech.url?.path == "/v1/audio/speech",options?["voice_id"] as? String == "sample",
          options?["input"] as? String == "测试",options?["delivery_method"] as? String == "audio"
    else {throw Failure("MOSS speech contract")}
    let invalidShortcut = Shortcut()
    guard !invalidShortcut.install("A"), !invalidShortcut.install("⌃⌥ 未知"), invalidShortcut.install("")
    else { throw Failure("shortcut validation") }
    let audio = Data("{\"code\":0,\"data\":\"YQ==\"}\n{\"code\":0,\"data\":\"Yg==\"}\n".utf8)
    let end = Data("{\"code\":20000000}\n".utf8)
    guard try Doubao.decodeAudio(audio + end) == Data("ab".utf8),
          (try? Doubao.decodeAudio(audio)) == nil,
          (try? Doubao.decodeAudio(end)) == nil else { throw Failure("voice chunks") }
    guard ChatAccess(rawValue:"send")==nil,ChatAccess.validDraft("天气不错"),
          !ChatAccess.validDraft("a\rb"),!ChatAccess.validDraft("a\nb"),
          !ChatAccess.validDraft("a\u{2028}b"),!ChatAccess.validDraft("  ")
          else {throw Failure("invalid chat capabilities")}
    let chat = try JSONDecoder().decode(Action.self, from:Data(#"{"kind":"open","text":"com.tencent.xinWeChat"}"#.utf8))
    try chat.validate(Display(CGMainDisplayID()),control:true)
    if (try? chat.validate(Display(CGMainDisplayID()),control:false)) != nil {throw Failure("guide allowed app launch")}
    let screen = Display(CGMainDisplayID())
    try LiveScreen.selfTest(screen)
    guard SimpleArithmetic("128*36-608")?.answer=="4000", SimpleArithmetic("100*100")?.answer=="10000", SimpleArithmetic("2/0")==nil,
          SimpleArithmetic("2+3;open")==nil, SimpleArithmetic("12.5-1")?.answer=="11.5" else {throw Failure("calculator")}
    try testEdgeGlow()
    var motion=CursorMotion()
    motion.fly(from:.zero,to:CGPoint(x:300,y:200),at:5)
    guard motion.position(5) == .zero, motion.position(6)==CGPoint(x:300,y:200),
          motion.position(5+motion.duration/2).y>100 else {throw Failure("pointer flight")}
    motion.fly(from:.zero,to:CGPoint(x:20,y:80),at:6,reduce:true)
    guard motion.position(6)==CGPoint(x:20,y:80) else {throw Failure("reduce motion")}
    try StreamingVoice.checkAccess(microphone:"allowed",speech:"not-required",localAnalyzer:true)
    try StreamingVoice.checkAccess(microphone:"allowed",speech:"allowed",localAnalyzer:false)
    guard (try? StreamingVoice.checkAccess(microphone:"denied",speech:"not-required",localAnalyzer:true)) == nil,
          (try? StreamingVoice.checkAccess(microphone:"allowed",speech:"not-required",localAnalyzer:false)) == nil
    else { throw Failure("continuous speech permissions") }
    var activity = VoiceActivity()
    guard !activity.hear(0.001,at:0), !activity.hear(0.08,at:0.08),
          activity.hear(0.09,at:0.15), !activity.transcript(at:0.3),
          !activity.quiet(at:0.85), activity.quiet(at:1.1) else { throw Failure("speech onset or endpoint") }
    var seen = SeenCommands()
    guard seen.take("abc"), !seen.take("abc") else { throw Failure("duplicate command") }
    let element = ElementSnapshot(role:"AXButton",name:"Next",frame:[5,5,40,20],enabled:true,pid:12)
    var moved = element
    moved.frame[0] += 40
    guard ElementCheck.changed(element,element) == nil, ElementCheck.changed(element,moved) != nil,
          launchBundle("计算器") == "com.apple.calculator", launchBundle("访达") == "com.apple.finder",
          launchBundle("/tmp/test") == nil else { throw Failure("instant control") }
    let p = try screen.global(screen.width/2, screen.height/2)
    guard screen.pixel(p) == [screen.width/2, screen.height/2] else { throw Failure("coordinate conversion failed") }
    for raw in [#"{"kind":"click","x":-1,"y":0}"#, #"{"kind":"key","key":"oops"}"#,
                #"{"kind":"type","text":""}"#, #"{"kind":"wait","ms":2001}"#] {
        let action = try JSONDecoder().decode(Action.self, from: Data(raw.utf8))
        if (try? action.validate(screen, control: true)) != nil { throw Failure("invalid action accepted") }
    }
    guard NavigationKey.decode("project",code:3,flags:1)?.modifiers == ["cmd","shift"],
          NavigationKey.decode("project",code:3,flags:8)==nil,
          NavigationKey.name("Find in Files…")=="project",
          NavigationKey.name("显示全部历史记录")=="history",
          NavigationKey.name("选择下一个标签")=="nextTab",
          NavigationKey.name("Delete line")==nil else {throw Failure("shortcut resolution")}
    for raw in [#"{"kind":"key","key":"tab","modifiers":["cmd"],"repeats":9}"#,
                #"{"kind":"click","x":0,"y":0,"modifiers":["cmd","cmd"]}"#,
                #"{"kind":"key","key":"k","modifiers":["cmd"],"then":{"key":"q","modifiers":["cmd"]}}"#] {
        let action=try JSONDecoder().decode(Action.self,from:Data(raw.utf8))
        if (try? action.validate(screen,control:true)) != nil {throw Failure("invalid gesture accepted")}
    }
    let click = try JSONDecoder().decode(Action.self, from: Data(#"{"kind":"click","x":0,"y":0}"#.utf8))
    try click.validate(screen, control: true)
    let radio = ElementSnapshot(role:"AXRadioButton",name:"效果",frame:[440,264,256,44],enabled:true,pid:1)
    var label = ElementSnapshot(role:"AXStaticText",name:"效果",frame:[506,276,32,20],enabled:true,pid:1)
    guard label.repeatsLabel(of:radio), !label.repeatsLabel(of:nil), !radio.repeatsLabel(of:radio)
    else { throw Failure("AX child label identity") }
    label.frame[1] += 100
    guard !label.repeatsLabel(of:radio) else { throw Failure("independent labels must survive") }
    for name in ["删除","撤销授权","允许","确认付款","发送消息","Delete","Transfer","Pay now","Send","Approve"] {
        guard ActionReview.requiresTakeover(click,labels:[name],bundle:nil) else {throw Failure("missing review for "+name)}
    }
    guard !ActionReview.requiresTakeover(click,labels:["开发者"],bundle:"com.1password.1password"),
          !ActionReview.requiresTakeover(click,labels:["效果"],bundle:nil),
          !ActionReview.requiresTakeover(click,labels:[],bundle:nil) else {throw Failure("click review policy")}
    for (raw,expected) in [(#"{"kind":"key","key":"enter"}"#,true),
                           (#"{"kind":"key","key":",","modifiers":["cmd"]}"#,false),
                           (#"{"kind":"type","text":"hello"}"#,false),
                           (#"{"kind":"scroll","x":0,"y":0,"dy":100}"#,false)] {
        let action = try JSONDecoder().decode(Action.self,from:Data(raw.utf8))
        guard ActionReview.requiresTakeover(action,labels:[],bundle:nil) == expected else {throw Failure("key review policy")}
    }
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
    // The gap, reveal and angle must share the same phase in both directions.
    for mirrored in [false,true] {
        let circle = CGRect(x:mirrored ? 390 : 0,y:0,width:54,height:54)
        let pill = CGRect(x:mirrored ? 0 : 62,y:0,width:382,height:54)
        for step in 0...100 {
            let fraction = CGFloat(step)/100
            let frame = PanelMotion.frame(circle:circle,pill:pill,progress:fraction)
            let travel = mirrored ? frame.circle.minX : 444-frame.circle.maxX
            let gap = mirrored ? frame.circle.minX-frame.pill.maxX : frame.pill.minX-frame.circle.maxX
            guard abs(travel-390*fraction) < 0.001,
                  abs(frame.angle-(mirrored ? 1 : -1)*2*CGFloat.pi*fraction) < 0.001,
                  abs(frame.pill.width-max(0,travel-8)) < 0.001,
                  frame.pill.isEmpty || abs(gap-8) < 0.001,
                  step != 100 || (frame.circle == circle && frame.pill == pill)
            else { throw Failure("floating input roll at step \(step)") }
        }
    }
    let home = Controls(goal:"",control:true,image:false,local:true,screen:NSScreen.screens.first!,visible:false,submitted:true)
    var sent = [String]()
    home.onCompose = { sent.append($0); return nil }
    home.setIdle("",detail:"")
    let compact = home.panel.frame
    guard !home.panel.styleMask.contains(.titled),home.panel.canBecomeKey,
          home.panel.isMovableByWindowBackground, !home.panel.isVisible,
          home.headline.isHidden, home.status.isHidden, home.primary.isHidden, home.stop.isHidden,
          compact.size == NSSize(width:444,height:54), !home.animatingLogo,
          home.composer.editor.focusRingType == .none, home.composer.frame.contains(home.speak.frame),
          home.composer.frame.contains(home.fold.frame), home.more.isHidden, home.logo.frame.maxX+8 == home.composer.frame.minX,
          [home.fold,home.speak].allSatisfy({$0.image != nil && !$0.isHidden})
    else {throw Failure("unexpected single row \(compact)")}
    guard let more = home.logo.contextMenu?(),
          more.item(withTitle:"打开屏幕画板")?.action != nil,
          more.item(withTitle:"调节")?.submenu?.item(withTitle:"操作速度")?.submenu != nil
    else {throw Failure("missing floating commands")}
    let resident = home.panel.windowNumber
    var stopped = false
    let restingCenter = home.panel.frame.minX + home.logo.frame.midX
    for stage in [TaskPhase.model,.analyze,.learn,.execute,.wait,.drag,.review] {
        home.presentActivity(stage,title:"OpenSkydive MCP",note:stage.label,stop:{stopped = true})
        guard home.panel.frame.minX + home.logo.frame.midX == restingCenter,
              home.panel.windowNumber == resident, home.animatingLogo == !stage.waiting,
              home.glowBusy == !stage.waiting, home.hasTaskActivity, !home.status.isHidden,
              home.status.stringValue == stage.label, !home.stop.isHidden else {throw Failure("resident task feedback")}
    }
    home.stopNow()
    home.presentActivity(nil)
    guard stopped, !home.hasTaskActivity, !home.glowBusy, !home.animatingLogo, home.panel.frame == compact
        else { throw Failure("resident restore") }
    home.toggleBall()
    let collapsed = home.panel.frame
    home.presentActivity(.analyze,title:"OpenSkydive CLI",note:TaskPhase.analyze.label)
    guard home.panel.frame.minX + home.logo.frame.midX == collapsed.midX,
          home.headline.frame.maxX < home.logo.frame.minX else {throw Failure("ball jumped near right edge")}
    home.presentActivity(nil)
    guard home.panel.frame == collapsed else {throw Failure("collapsed anchor changed")}
    home.toggleBall()
    home.setIdle("执行任务",detail:"规划中",busy:true)
    guard home.animatingLogo,home.glowBusy else {throw Failure("active home task")}
    home.suspendedFeedback=true
    guard !home.glowBusy else {throw Failure("duplicate glow")}
    home.suspendedFeedback=false
    home.setIdle("",detail:"")
    home.notice("")
    let strip = Controls(goal:"",control:true,image:false,local:true,screen:NSScreen.screens.first!,visible:false,submitted:true)
    strip.beginStrip("OpenSkydive",note:"实时控制")
    guard strip.animatingLogo,strip.glowBusy,!strip.status.isHidden,!strip.stop.isHidden,
          strip.composer.isHidden,strip.primary.isHidden else {throw Failure("running task strip")}
    strip.learn("测试教学")
    guard strip.panel.frame.height==54,strip.headline.stringValue.contains("AI 正在学习"),
          !strip.speak.isHidden,strip.speak.isEnabled,!strip.stop.isHidden else {throw Failure("teaching strip")}
    strip.toggleBall()
    guard strip.paused,!strip.speak.isEnabled else {throw Failure("teaching pause")}
    strip.toggleBall()
    strip.finishLesson()
    guard !strip.paused,strip.speak.isHidden else {throw Failure("teaching resume")}
    strip.finishStrip()
    guard !strip.animatingLogo,!strip.glowBusy,strip.stop.isHidden else {throw Failure("ended task strip")}
    home.boardPreparing=true
    guard home.animatingLogo,home.glowBusy else {throw Failure("board planning feedback")}
    home.boardState("正在准备",active:true,activity:.preparing)
    home.boardPreparing=false
    guard home.animatingLogo,home.glowBusy else {throw Failure("voice synthesis feedback")}
    home.boardState("正在讲解",active:true,activity:.playing)
    guard home.animatingLogo,home.glowBusy,home.stop.isHidden else {throw Failure("board playback feedback")}
    home.logo.performClick(nil)
    guard home.ball,home.animatingLogo,home.glowBusy,!home.status.isHidden,home.panel.frame.width > 50 else {throw Failure("board ball motion")}
    home.logo.performClick(nil)
    home.boardState("画板已开启",active:true)
    guard !home.animatingLogo,!home.glowBusy else {throw Failure("passive board feedback")}
    home.replyActivity = .playing
    guard home.animatingLogo,home.glowBusy else {throw Failure("reply playback feedback")}
    home.replyActivity = .idle
    home.boardState("动画",active:true,activity:.playing)
    home.boardPreparing=true
    home.boardPreparing=false
    guard home.animatingLogo,home.glowBusy else {throw Failure("overlapping animation")}
    home.boardState("画板已开启",active:true)
    guard home.logo.contextMenu?().item(withTitle:"关闭画板")?.action != nil,
          home.panel.frame == compact else {throw Failure("active board menu")}
    home.boardState("",active:false)
    home.transcription(prefix:"草",text:"测试",final:false)
    home.transcription(prefix:"草",text:"稿",final:false)
    guard sent.isEmpty && home.composer.value == "草稿" else {throw Failure("partial transcript")}
    home.logo.performClick(nil)
    guard home.ball, home.panel.frame.size == NSSize(width:54,height:54),
          home.composer.isHidden,home.more.isHidden else {throw Failure("ball")}
    home.logo.performClick(nil)
    home.fold.performClick(nil)
    guard home.page == .result, !home.composer.send.isHidden, home.fold.image != nil,
          home.composer.value == "草稿", home.panel.frame.height >= 300 else {throw Failure("expand")}
    let mic = home.speak.frame
    let send = home.composer.convert(home.composer.send.frame, to: home.panel.contentView)
    guard !home.speak.isHidden, home.speak.isEnabled, home.composer.frame.contains(mic),
          mic.maxX < send.minX, mic.midY == send.midY, home.speak.toolTip == "语音输入",
          home.panel.contentView?.hitTest(NSPoint(x:mic.midX,y:home.panel.frame.height-mic.midY)) === home.speak
    else {throw Failure("expanded microphone geometry")}
    var stoppedRecording = false
    home.onMicrophone = { stoppedRecording = true }
    home.setRecording(true)
    home.speak.performClick(nil)
    guard stoppedRecording, home.speak.toolTip == "停止收音", home.speak.frame == mic,
          home.composer.value == "草稿", sent.isEmpty else {throw Failure("expanded microphone action")}
    home.setRecording(false)
    home.composer.onEscape?()
    guard home.composer.frame.contains(home.speak.frame), !home.speak.isHidden,
          home.panel.frame == compact, home.composer.value == "草稿" else {throw Failure("escape lost draft")}
    let card=FloatingCard(title:"成绩",summary:"已回读",chart:"bar",points:[.init(label:"甲",value:2),.init(label:"乙",value:5)])
    let window=home.panel
    home.showCard(card)
    guard home.panel === window, home.expanded, home.card == card, home.panel.frame.width*16 == home.panel.frame.height*9,
          !home.composer.isHidden, home.composer.value == "草稿" else {throw Failure("inline card")}
    home.composer.onEscape?()
    guard home.panel.frame == compact,home.card == card else {throw Failure("collapse card")}
    home.expand()
    guard home.card == card,home.expanded else {throw Failure("reopen card")}
    home.composer.value = "   "
    home.sendDraft()
    guard sent.isEmpty, home.page == .result else {throw Failure("empty send")}
    home.composer.value = "第一行\n第二行"
    home.composer.send.performClick(nil)
    home.sendDraft()
    guard home.submitting != nil,home.expanded else {throw Failure("must wait for receipt")}
    home.acknowledge()
    guard sent == ["第一行\n第二行"],home.composer.value.isEmpty,home.page == nil,
          home.card == nil,home.animatingLogo,home.panel.frame.height == 54,!home.status.isHidden,!home.stop.isHidden else {throw Failure("send")}
    home.setIdle("",detail:"",preview:"完成")
    guard !home.animatingLogo,home.stop.isHidden else {throw Failure("result")}
    home.transcription(prefix:"搜索",text:"官方文档",final:true)
    home.transcription(prefix:"搜索",text:"官方文档",final:true)
    guard sent.count==2, sent.last=="搜索官方文档" else {throw Failure("dictation sent twice")}
    home.acknowledge(error:"提交失败")
    guard home.composer.value=="搜索官方文档" else {throw Failure("failed send lost transcript")}
    home.onCompose = {_ in "请先准备模型"}
    home.expand()
    home.composer.value = "不要丢失"
    home.sendDraft()
    guard home.expanded,home.composer.value == "不要丢失" else {throw Failure("rejected draft")}
    let model = AssistantModel()
    var payload:JSON = [:]
    model.output = { payload = $0 }
    do {
        model.data.ready = true
        guard model.submitFloating("测试") == nil, payload["goal"] as? String == "测试",
              payload["op"] as? String == "floatTask" else {throw Failure("CLI task")}
    }
    let submitted = Controls(goal:"测试",control:true,image:false,local:true,screen:NSScreen.screens.first!,visible:false,submitted:true)
    guard submitted.approved, !submitted.started, submitted.task.isHidden,
          submitted.stop.isHidden, submitted.primary.toolTip=="开始" else {throw Failure("idle composer")}
    submitted.boardState("播放中",active:true,activity:.playing)
    guard submitted.animatingLogo,submitted.glowBusy else {throw Failure("live board playback")}
    submitted.boardState("",active:false)
    guard !submitted.animatingLogo,!submitted.glowBusy else {throw Failure("live board close")}
    submitted.setRecording(true)
    guard submitted.speak.contentTintColor == .systemRed, submitted.speak.toolTip=="停止收音",
          !submitted.started, submitted.stop.isHidden else {throw Failure("microphone state")}
    submitted.startRunning()
    let running=submitted.panel.frame
    guard submitted.started, submitted.animatingLogo, !submitted.paused, !submitted.stop.isHidden,
          submitted.primary.toolTip=="暂停", submitted.stop.toolTip=="停止任务",
          running.height==100, running.maxY==compact.maxY else {throw Failure("run panel \(running)")}
    submitted.startRunning()
    submitted.setRecording(false)
    guard !submitted.paused, submitted.panel.frame==running, submitted.speak.toolTip=="语音纠正"
    else {throw Failure("stopping the microphone changed the task")}
    submitted.primary.performClick(nil)
    guard submitted.paused, !submitted.animatingLogo, submitted.generation==1, submitted.primary.toolTip=="继续",
          submitted.page == nil, !submitted.stop.isHidden else {throw Failure("manual pause")}
    submitted.primary.performClick(nil)
    guard !submitted.paused, submitted.animatingLogo, submitted.feedback==nil, submitted.primary.toolTip=="暂停",
          submitted.panel.frame==running else {throw Failure("resume must preserve goal")}
    submitted.activity("重新定位",completed:2,round:4,final:false)
    guard submitted.status.stringValue=="第 4 轮 · 第 3 步 · 重新定位",
          submitted.headline.stringValue=="测试" else {throw Failure("progress row")}
    submitted.lesson("选择搜索框")
    guard submitted.page == .lesson, !submitted.animatingLogo,submitted.panel.frame.height>104 else {throw Failure("lesson")}
    submitted.expand()
    guard submitted.page == nil, submitted.pending == .lesson, !submitted.status.isHidden else {throw Failure("pending request")}
    submitted.revealDetail()
    submitted.applyPage()
    guard submitted.lessonNext, submitted.page == nil,submitted.panel.frame.height==100 else {throw Failure("return to progress")}
    guard let menu = submitted.logo.contextMenu?().item(withTitle:"调节")?.submenu else {throw Failure("task settings")}
    let delay = submitted.delay
    submitted.selectRate(menu.item(at:3)!)
    guard submitted.recognitionHz == 12, submitted.delay == delay else {throw Failure("recognition rate")}
    submitted.toggleBall()
    guard submitted.animatingLogo else {throw Failure("ball motion")}
    submitted.toggleBall()
    submitted.expand()
    submitted.composer.value = "只看官网"
    submitted.sendDraft()
    guard submitted.feedback == "只看官网",submitted.page == nil,!submitted.paused else {throw Failure("correct task")}
    submitted.composer.value = "保留"
    submitted.receive("hide",note:nil)
    submitted.lesson("等待")
    submitted.receive("resume",note:nil)
    guard submitted.hidden,submitted.paused,!submitted.panel.isVisible,!submitted.animatingLogo,
          submitted.composer.value == "保留" else {throw Failure("hidden task resumed")}
    if Bundle.main.resourceURL.map({ FileManager.default.fileExists(atPath:$0.appendingPathComponent("Brand/light.json").path) }) == true {
        for dark in [false,true] {
            let start = Brand.frame(dark:dark,elapsed:0)
            let folded = Brand.frame(dark:dark,elapsed:0.95)
            let reopened = Brand.frame(dark:dark,elapsed:1.7)
            guard start !== folded, folded !== reopened,
                  start === Brand.frame(dark:dark,elapsed:3.8) else {throw Failure("canopy motion")}
        }
    }
    var ended=false
    submitted.onEnd={ended=true}
    submitted.stop.performClick(nil)
    guard ended else {throw Failure("stop control")}
    let directPanel = Controls(goal:"切换标签",control:true,image:false,local:false,
                               screen:NSScreen.screens.first!,visible:false,submitted:true)
    directPanel.startRunning()
    guard directPanel.approved, directPanel.started, directPanel.page == nil,
          !directPanel.stop.isHidden, directPanel.primary.toolTip == "暂停"
    else {throw Failure("direct task must be running with pause and stop")}
    let bar = Controls(goal: "标出保存按钮", control: true, image: true, local: true, screen: NSScreen.screens.first!, visible: false, submitted:false)
    guard bar.page == .launch, bar.panel.frame.height > 104, !bar.task.isHidden,
          !bar.approved else { throw Failure("Unexpected panel: \(bar.panel.frame)") }
    bar.toggle()
    guard bar.approved else { throw Failure("panel consent failed") }
    bar.toggle()
    bar.edit.stringValue = "new goal"
    bar.submit()
    guard !bar.paused, bar.feedback == "new goal" else { throw Failure("panel correction failed") }
    let band = CGRect(x:0,y:screen.height-180,width:screen.width,height:160)
    let sample = LiveScreen.Frame(image:bitmap.cgImage!,sequence:2,revision:2,captured:0,changedRows:band)
    let preview = sample.preview(maxEdge:512)
    guard !preview.jpeg.isEmpty, preview.words.contains(where: { $0.contains("2026") }),
          ElementContext.layer(role:"AXGroup",subrole:"AXApplicationAlertDialog") == "dialog",
          ElementContext.isSecure(role:"AXSecureTextField",subrole:"") else { throw Failure("change strip and AX context") }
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
    let choices = try JSONDecoder().decode([ModelChoice].self,from:Data("""
      [{"id":"image","name":"V","size":"","ready":true,"vision":true},
       {"id":"text","name":"T","size":"","ready":true,"vision":false},
       {"id":"weights","name":"W","size":"","ready":true,"vision":true,"weightsOnly":true}]
      """.utf8))
    guard choices.filter({ $0.unavailableReason(for:.vision) == nil }).map(\.id) == ["image"],
          choices.filter({ $0.unavailableReason(for:.chat) == nil }).map(\.id) == ["image","text"],
          choices[2].unavailableReason(for:.vision)?.contains("仅权重") == true
    else { throw Failure("assignment menu eligibility") }
    let suite = "test.assignments." + UUID().uuidString
    let defaults = UserDefaults(suiteName:suite)!
    defer { defaults.removePersistentDomain(forName:suite) }
    var assignments = ModelAssignments()
    var chat = OnlineProfile(.custom)
    chat.key = "fixture-only"
    chat.model = "dialog"
    var vision = chat
    vision.vision = true
    vision.model = "screen"
    vision.images = true
    assignments.select(.chat,chat.reference)
    assignments.select(.vision,vision.reference)
    assignments.save(defaults)
    assignments = ModelAssignments.load(defaults)
    guard assignments.selected(.vision) == vision.reference, assignments.selected(.chat) == chat.reference,
          vision.reference.fields["vision"] as? Bool == true,
          !String(decoding:try JSONEncoder().encode(assignments),as:UTF8.self).contains(chat.key)
    else { throw Failure("independent online roles") }
    assignments.select(.vision,nil)
    assignments.select(.vision,chat.reference)
    guard assignments.selected(.vision) == nil, assignments.selected(.chat) == chat.reference,
          assignments.options(.vision) == [vision.reference] else { throw Failure("local vision selection") }
    assignments.select(.vision,vision.reference)
    let testStore = ProfileFile(directory:FileManager.default.temporaryDirectory.appendingPathComponent(suite))
    defer { try? FileManager.default.removeItem(at:testStore.directory) }
    var first = OnlineProfile(.openai)
    first.key = "test-only"
    var second = first
    second.model = "second"
    try testStore.upsert(first)
    try testStore.upsert(second)
    var savedModels = ModelAssignments()
    savedModels.select(.chat,first.reference)
    savedModels.select(.chat,second.reference)
    let onlineAttrs = try FileManager.default.attributesOfItem(atPath:testStore.file.path)
    guard try testStore.read().count == 2, onlineAttrs[.posixPermissions] as? Int == 0o600,
          savedModels.options(.chat).count == 2 else {throw Failure("file profile storage")}
    var renamed = first
    renamed.model = "renamed"
    try testStore.upsert(renamed,replacing:first.reference)
    let edited = try testStore.read()
    guard edited.count == 2, edited.last?.model == renamed.model,
          (try? testStore.upsert(second,inserting:true)) == nil else {throw Failure("online model list edit")}
    try testStore.remove(renamed.reference)
    guard try testStore.read().first?.model == second.model else {throw Failure("file profile removal")}
    assignments.remove(.chat,chat.reference)
    guard assignments.selected(.chat) == nil, assignments.selected(.vision) == vision.reference
    else { throw Failure("remove by role") }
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

@MainActor private func testEdgeGlow() throws {
    let model = AssistantModel()
    let glow = EdgeGlow()
    glow.update(enabled:false,busy:true)
    glow.update(enabled:true,busy:false)
    guard glow.windows.isEmpty, !model.edgeGlowBusy else { throw Failure("idle edge glow") }
    func job(_ duplex:Bool) throws -> Job {
        let fields:JSON = ["id":"check","goal":"查看","model":"","kind":"conversation","mode":"control",
                           "until":"","state":"running","result":"","duplex":duplex,"limit":96,"completed":0,"created":0]
        return try JSONDecoder().decode(Job.self, from:JSONSerialization.data(withJSONObject:fields))
    }
    model.data.jobs = [try job(false)]
    guard model.edgeGlowBusy else { throw Failure("missing execution glow") }
    model.panelPaused = true
    guard !model.edgeGlowBusy else { throw Failure("edge glow on pause") }
    model.panelPaused = false
    model.panelWaiting = true
    guard !model.edgeGlowBusy else { throw Failure("edge glow awaiting user") }
    model.panelWaiting = false
    model.data.jobs = [try job(true)]
    guard !model.edgeGlowBusy else { throw Failure("edge glow on idle duplex") }
    model.panelJob = "check"
    guard model.edgeGlowBusy else { throw Failure("missing live turn glow") }
    model.data.jobs = []
    guard !model.edgeGlowBusy else { throw Failure("edge glow after task") }
    for reduced in [false,true] {
        let ring = EdgeGlow.ring(in:CGRect(x:0,y:0,width:1440,height:900),scale:2,reduced:reduced)
        guard ring.mask?.sublayers?.count == 4,
              (ring.animation(forKey:"edgeFlow") == nil) == reduced else { throw Failure("edge glow motion") }
    }
}

private func testSpeechConfig() throws {
    let fm = FileManager.default
    let folder = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer {try? fm.removeItem(at:folder)}
    let config = SpeechConfig(directory:folder)
    guard try config.key("doubao") == nil else {throw Failure("empty speech config")}
    try config.set("first",for:"doubao")
    try config.set("other",for:"moss")
    try config.set("second",for:"doubao")
    let attrs = try fm.attributesOfItem(atPath:config.file.path)
    guard attrs[.posixPermissions] as? Int == 0o600,
          (try? config.set("bad input",for:"doubao")) == nil,
          try config.key("doubao") == "second",try config.key("moss") == "other"
    else {throw Failure("speech config replacement")}
    try config.set(nil,for:"doubao")
    guard try config.key("doubao") == nil,try config.key("moss") == "other"
    else {throw Failure("speech config removal")}
    let broken = Data("{".utf8)
    try broken.write(to:config.file)
    guard (try? config.set("value",for:"moss")) == nil,try Data(contentsOf:config.file) == broken
    else {throw Failure("malformed speech config overwritten")}
    let target = folder.appendingPathComponent("target")
    try fm.moveItem(at:config.file,to:target)
    try fm.createSymbolicLink(at:config.file,withDestinationURL:target)
    guard (try? config.set("value",for:"doubao")) == nil,try Data(contentsOf:target) == broken
    else {throw Failure("speech config symlink")}
}
