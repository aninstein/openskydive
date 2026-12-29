import AppKit
import Security

// No desktop access or generated input. Exercise the same OCR and action checks as a session.
@MainActor func selfTest() throws {
    _ = NSApplication.shared
    let planPreview=try JSONDecoder().decode(TaskPlan.self,from:Data(#"{"id":"x","original":"打开应用，然后搜索","source":"inApp","steps":[{"goal":"打开应用","controller":"quick","state":"done","ms":285},{"goal":"搜索","controller":"vision","state":"incomplete","notes":1},{"goal":"打开结果","controller":"vision","state":"skipped"}]}"#.utf8))
    guard planPreview.completed==1,planPreview.steps.map(\.label)==["已完成","需核对","未执行"],
          planPreview.steps[1].method=="视觉操作" else {throw Failure("task details")}
    guard PageReply.needsSpace("第一段\n第二段"), !PageReply.needsSpace("已完成") else {throw Failure("reply length")}
    let replyScreen=CGRect(x:-1200,y:0,width:1200,height:800)
    let composer=CGRect(x:-460,y:700,width:444,height:54)
    let note=PageReply.placement(in:replyScreen,avoiding:composer,height:2200)
    guard replyScreen.contains(note), !note.intersects(composer) else {throw Failure("page placement")}
    try DisplayLayout.checkMapping()
    let editor=DesktopWindow(id:1,pid:42,rect:CGRect(x:-1920,y:-100,width:1920,height:1080),screen:4)
    let titleBar=DesktopWindow(id:2,pid:42,rect:CGRect(x:-1920,y:-100,width:1920,height:32),screen:4)
    let content=DesktopWindow(id:101,pid:42,rect:CGRect(x:0,y:105,width:1728,height:1012),screen:4)
    let overlay=CGRect(x:0,y:33,width:1728,height:148)
    guard DesktopWindow(id:102,pid:42,rect:overlay,screen:4).topOverlay(of:content),
          !DesktopWindow(id:103,pid:43,rect:overlay,screen:4).topOverlay(of:content),
          !DesktopWindow(id:104,pid:42,rect:overlay.offsetBy(dx:0,dy:150),screen:4).topOverlay(of:content)
    else {throw Failure("full-screen overlay")}
    guard titleBar.titleStrip(of:editor), !editor.titleStrip(of:titleBar),
          !DesktopWindow(id:3,pid:43,rect:titleBar.rect,screen:4).titleStrip(of:editor),
          !DesktopWindow(id:4,pid:42,rect:titleBar.rect.offsetBy(dx:1,dy:0),screen:4).titleStrip(of:editor)
    else { throw Failure("title titleBar scope") }
    let shadow=DesktopWindow(id:5,pid:42,rect:editor.rect,screen:4)
    let surfaces=[titleBar,editor,shadow]
    guard DesktopWindow.surfaces(surfaces,standard:[editor.rect],other:[]).map({$0.id})==[editor.id],
          DesktopWindow.surfaces(surfaces,standard:[editor.rect,editor.rect],other:[]).count==3,
          DesktopWindow.surfaces(surfaces,standard:[editor.rect],other:[titleBar.rect]).count==3
    else {throw Failure("compositor layers and dialogs")}
    try checkInputOwnership()
    let hit=LessonFrame.Item(role:"AXButton",text:"test",rect:CGRect(x:0,y:0,width:12,height:12))
    let java="""
    static String lookup(String s) {return s;}
    static long lookup(long n) {return n;}
    return lookup(5L);
    return lookup("abc");
    """
    guard let (call,decl)=MethodLesson.ranges("lookup(String)",in:java),
          call.location==(java as NSString).range(of:"lookup(\"abc\")").location,
          decl.location==(java as NSString).range(of:"lookup(String").location,
          MethodLesson.ranges("lookup(int)",in:java)==nil,
          MethodLesson.ranges("Lookup(String)",in:java)==nil,
          MethodLesson.ranges("lookup(String)",in:java+"\nreturn LOOKUP(\"b\");")==nil,
          MethodLesson.ranges("lookup(String)",in:java+"\nreturn lookup(\"c\");")==nil,
          MethodLesson.ranges("lookup(.*)",in:java)==nil else {throw Failure("Method overload ambiguity")}
    let down=LessonPress(target:hit,right:false,flags:["shift"],start:.zero,count:2)
    guard down.finish(hit,right:false,flags:["shift"],end:.zero)=="doubleClick",
          down.finish(hit,right:true,flags:["shift"],end:.zero)==nil,
          down.finish(hit,right:false,flags:[],end:.zero)==nil,
          down.finish(nil,right:false,flags:["shift"],end:.zero)==nil,
          down.finish(hit,right:false,flags:["shift"],end:CGPoint(x:8,y:1))==nil,
          LessonFrame(items:[hit,hit],keyboard:[:]).hit(.zero)==nil
    else {throw Failure("Invalid lesson gesture")}
    for (control, online, count) in [(false,false,0),(true,true,0),(true,false,4)] {
        let caps = SessionCapabilities.offer(control: control, online: online)
        guard let g = caps["gestures"] as? JSON, (g["kinds"] as? [String])?.count == count,
              g["phasedReceipt"] as? Bool == false, caps["interruptWhileBusy"] as? Bool == false,
              JSONSerialization.isValidJSONObject(caps) else { throw Failure("session capabilities") }
    }
    var clock = 42.0
    let timing = CommandTiming(now: { clock })
    guard timing.fields.count == 1 else { throw Failure("invented dispatch") }
    CommandTiming.$current.withValue(timing) {
        clock += 0.010
        CommandTiming.current?.dispatched(.keyDown)
        clock += 0.012
        CommandTiming.current?.dispatched(.keyUp)
        clock += 0.003
        CommandTiming.current?.observing()
    }
    clock += 0.050
    guard CommandTiming.current == nil,
          timing.fields as? [String:Int] == ["firstPostMs":10, "lastUpMs":22, "observeStartMs":25, "nativeMs":75]
    else { throw Failure("command timing") }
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
    try checkRecognitionCache()
    guard SimpleArithmetic("128*36-608")?.answer=="4000", SimpleArithmetic("100*100")?.answer=="10000", SimpleArithmetic("2/0")==nil,
          SimpleArithmetic("2+3;open")==nil, SimpleArithmetic("12.5-1")?.answer=="11.5" else {throw Failure("calculator")}
    try testEdgeGlow()
    try testTaskLog()
    let wave=TurnAudio.wave(Array(repeating:0.25,count:4800),rate:48000)
    guard wave.count==3244, String(decoding:wave.prefix(4),as:UTF8.self)=="RIFF",
          Array(wave[24..<28]) == [128,62,0,0] else {throw Failure("cloud ASR WAV")}
    let timeline=Teaching()
    timeline.narrate("测试",interval:nil)
    guard timeline.timeline.first?["voice"] as? String=="测试",timeline.timeline.first?["at"] is Int else {throw Failure("lesson time")}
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
    // No audio device is opened: both mic requests are revoked on this
    // same main-actor turn before preparation can run.
    let persistent=Controls(goal:"",control:true,image:false,local:true,screen:NSScreen.screens.first!,visible:false,submitted:true)
    persistent.onCompose={ _ in nil }
    persistent.enableConversation {false}
    var sessionStops=0
    persistent.onStopConversation={sessionStops+=1}
    let samplePlan=try JSONDecoder().decode(TaskPlan.self,from:Data(#"{"id":"round","source":"inApp","original":"打开应用，然后搜索项目","steps":[{"goal":"打开应用","controller":"quick","state":"done"},{"goal":"搜索项目","controller":"vision","state":"running"}]}"#.utf8))
    func applyDetails(_ show:Bool) {
        persistent.setTaskPlan(TaskPresentation(plan:samplePlan,goal:samplePlan.original,label:"执行中",reason:"",showList:show))
        persistent.setIdle(samplePlan.original,detail:"执行中",busy:true)
    }
    applyDetails(false)
    guard persistent.headline.stringValue=="第 2/2 步",persistent.status.stringValue=="搜索项目",
          !persistent.fold.isHidden,persistent.fold.frame.maxX<=persistent.primary.frame.minX,
          persistent.panel.floatingMenu?()?.item(withTitle:"调节") != nil else {throw Failure("compact task step and context menu")}
    persistent.expand()
    let basicHeight=persistent.panel.frame.height
    applyDetails(true)
    guard persistent.expanded,persistent.panel.frame.height>basicHeight,
          persistent.status.stringValue=="搜索项目" else {throw Failure("embedded task list")}
    applyDetails(false)
    guard persistent.expanded,persistent.panel.frame.height==basicHeight else {throw Failure("hidden task list")}
    persistent.expand()
    persistent.setTaskPlan(nil)
    persistent.setIdle("打开应用",detail:"执行中",busy:true)
    persistent.setIdle("",detail:"",completion:"完成")
    guard let conversation=persistent.session,conversation.phase == .running,
          persistent.hasTaskActivity,!persistent.stop.isHidden,!persistent.speak.isHidden,
          !persistent.primary.isHidden,!persistent.teach.isHidden else {throw Failure("completion ended conversation")}
    persistent.presentActivity(.execute,title:"MCP",stop:{})
    persistent.presentActivity(nil)
    persistent.setIdle("",detail:"",error:"失败")
    guard conversation.active,!persistent.stop.isHidden else {throw Failure("worker exit ended conversation")}
    var spoken=[String](), interrupted=0
    persistent.onVoiceCommand={spoken.append($0)}
    persistent.onVoiceInterrupt={interrupted+=1}
    persistent.dictate()
    guard conversation.microphone else {throw Failure("mic did not arm")}
    persistent.dismiss()
    guard conversation.microphone else {throw Failure("hiding muted live mic")}
    persistent.display()
    conversation.received?("你会干什么")
    conversation.received?("暂停")
    conversation.received?("打开计算器")
    guard spoken==["你会干什么","打开计算器"],interrupted==1,conversation.microphone,
          conversation.phase == .running else {throw Failure("continuous voice control")}
    persistent.dictate()
    guard !conversation.microphone,conversation.phase == .running else {throw Failure("mute ended conversation")}
    let runningFrame=persistent.panel.frame, runningLogo=persistent.logo.frame
    persistent.toggle()
    guard persistent.inlineWriter, persistent.panel.frame==runningFrame, runningFrame.height==54,
          persistent.logo.frame==runningLogo, !persistent.composer.isHidden, !persistent.stop.isHidden,
          persistent.status.isHidden, persistent.headline.isHidden, persistent.teach.isHidden,
          persistent.composer.send.isHidden, persistent.fold.toolTip=="展开输入",
          persistent.speak.frame.maxX <= persistent.stop.frame.minX,
          persistent.stop.frame.maxX <= persistent.fold.frame.minX,
          [persistent.speak,persistent.stop,persistent.fold].allSatisfy({ b in
              !b.isHidden && persistent.panel.contentView?.hitTest(NSPoint(x:b.frame.midX,y:54-b.frame.midY)) === b
          }) else {throw Failure("inline keyboard layout")}
    persistent.composer.value="保留草稿"
    persistent.presentActivity(.execute,title:"MCP",stop:{})
    persistent.presentActivity(nil)
    guard persistent.inlineWriter,persistent.panel.frame==runningFrame else {throw Failure("worker replaced input")}
    persistent.expand()
    guard persistent.expanded,persistent.panel.frame.height>54,!persistent.composer.send.isHidden,
          persistent.composer.value=="保留草稿" else {throw Failure("expand input")}
    persistent.expand()
    guard persistent.inlineWriter,persistent.panel.frame==runningFrame,
          persistent.composer.value=="保留草稿" else {throw Failure("collapse input")}
    persistent.composer.onEscape?()
    guard !persistent.inlineWriter,!persistent.primary.isHidden,persistent.composer.value=="保留草稿",
          conversation.active else {throw Failure("escape closed conversation")}
    persistent.toggle()
    guard persistent.composer.textView(persistent.composer.editor,doCommandBy:#selector(NSResponder.insertNewline(_:))),
          persistent.submitting=="保留草稿" else {throw Failure("compact Return")}
    persistent.acknowledge()
    persistent.setIdle("",detail:"",completion:"完成")
    for summary in ["", "  \n", "任务回执", "已完成。", "执行失败"] {
        let empty=FloatingCard(title:"任务结果",summary:summary)
        persistent.previewReply(empty)
        persistent.showCard(empty)
        guard persistent.card==nil,!persistent.expanded,persistent.panel.frame==runningFrame else {
            throw Failure("empty receipt surfaced")
        }
    }
    persistent.previewReply(FloatingCard(title:"完成",summary:"回执"))
    guard persistent.panel.frame==runningFrame,!persistent.primary.isHidden,persistent.composer.value.isEmpty,
          persistent.status.stringValue=="回执" else {throw Failure("inline reply expanded")}
    persistent.expand()
    let expandedFrame=persistent.panel.frame
    guard persistent.expanded,expandedFrame.height>54,persistent.card?.summary=="回执",
          persistent.headline.stringValue != "任务回执" else {throw Failure("manual result reveal")}
    persistent.previewReply(FloatingCard(title:"结果",summary:"保留有用内容"))
    guard persistent.panel.frame==expandedFrame,persistent.card?.summary=="保留有用内容" else {throw Failure("reply resized window")}
    persistent.expand()
    guard persistent.panel.frame==runningFrame else {throw Failure("reply reopened after collapse")}
    persistent.toggle()
    persistent.toggleBall()
    guard !persistent.inlineWriter,conversation.active else {throw Failure("return to status")}
    guard persistent.animatingLogo,persistent.glowBusy,persistent.composer.accent == .systemGreen else {
        throw Failure("green conversation lost feedback after receipt")
    }
    persistent.composer.value="保留任务草稿"
    persistent.learn("手把手教 AI")
    guard conversation.phase == .learning,!persistent.stop.isHidden,!persistent.primary.isHidden,
          persistent.primary.toolTip=="输入教学说明",persistent.animatingLogo,persistent.glowBusy else {
        throw Failure("teaching phase")
    }
    persistent.toggle()
    guard persistent.inlineWriter,persistent.panel.frame==runningFrame,persistent.composer.value.isEmpty,
          persistent.composer.accent == .systemPurple,persistent.animatingLogo,persistent.glowBusy else {
        throw Failure("inline teaching draft")
    }
    persistent.composer.value="打开计算器"
    persistent.composer.onEscape?()
    persistent.toggle()
    guard persistent.composer.textView(persistent.composer.editor,doCommandBy:#selector(NSResponder.insertNewline(_:))),
          persistent.teaching?.notes.first?["text"] as? String == "打开计算器",persistent.submitting==nil,
          persistent.teaching?.revision==1,!persistent.inlineWriter,conversation.phase == .learning else {
        throw Failure("typed demonstration became an action")
    }
    persistent.toggle()
    persistent.expand()
    persistent.composer.value="下一步"
    persistent.composer.send.performClick(nil)
    guard persistent.teaching?.revision==2,!persistent.expanded else {throw Failure("expanded teaching")}
    persistent.toggle()
    persistent.composer.value="不应执行"
    persistent.finishLesson()
    guard conversation.phase == .running,sessionStops==0,persistent.composer.value=="保留任务草稿",
          persistent.composer.accent == .systemGreen,persistent.animatingLogo,persistent.glowBusy else {
        throw Failure("lesson ended conversation or replaced draft")
    }
    persistent.dictate()
    persistent.stopNow()
    guard !conversation.active,!conversation.microphone,sessionStops==1,!persistent.hasTaskActivity,!persistent.animatingLogo,!persistent.glowBusy,persistent.composer.accent==nil else {throw Failure("manual stop")}
    persistent.setIdle("旧快照",detail:"执行中",busy:true)
    guard !conversation.active else {throw Failure("late snapshot reopened conversation")}
    persistent.conversationEnded()
    persistent.presentActivity(.learn,title:"CLI",stop:{})
    guard conversation.phase == .learning else {throw Failure("worker learning")}
    persistent.presentActivity(.execute,title:"CLI",stop:{})
    persistent.presentActivity(nil)
    guard conversation.phase == .running else {throw Failure("worker learning exit")}
    persistent.stopNow()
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
    let stopFrame=home.stop.frame
    var lessons=0
    guard home.teach.isHidden else {throw Failure("unsupported teaching")}
    home.presentActivity(.plan,title:"OpenSkydive CLI",stop:{stopped=true},teach:{lessons+=1})
    guard !home.teach.isHidden, home.teach.toolTip=="手把手教 AI", home.stop.frame==stopFrame,
          home.teach.frame.maxX<=home.stop.frame.minX, home.status.frame.maxX<=home.teach.frame.minX
        else {throw Failure("teaching button layout")}
    home.teach.performClick(nil)
    guard lessons==1, !stopped else {throw Failure("teaching triggered stop")}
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
    strip.toggle()
    guard strip.inlineWriter,strip.panel.frame.height==54,strip.composer.accent == .systemPurple,
          strip.lessonResult(0)["accepted"] as? Bool == false else {throw Failure("worker teaching editor")}
    strip.composer.value="说明操作"
    strip.sendDraft()
    guard strip.teaching?.notes.first?["text"] as? String == "说明操作",!strip.inlineWriter else {
        throw Failure("worker teaching input")
    }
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
    guard FloatingCard(title:"成绩",summary:"完成",points:card.points).hasContent else {throw Failure("chart discarded")}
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
    var openedSteps=false
    model.revealSteps = { openedSteps=true }
    model.handle(VoiceIntent("打开任务列表"))
    guard VoiceIntent.exits("退出 OpenSkydive"),VoiceIntent.exits("退出 open skye dive。",spoken:true),VoiceIntent.uncertainStop("听一下"),VoiceIntent.exits("把你自己关掉"),
          !VoiceIntent.exits("把退出 OpenSkydive 写进文档"),!VoiceIntent.exits("不要退出 OpenSkydive"),
          VoiceIntent.vetoRevision("等下，换成王老师，先别发。"),
          !VoiceIntent.vetoRevision("把换成王老师先别发写进文档"),
          VoiceIntent.live("先别发") == .stop else {throw Failure("whole local controls")}
    guard openedSteps,model.section=="tasks" else {throw Failure("voice should open floating steps")}
    model.data.held=true
    guard model.submitFloating("测试")?.contains("右击浮窗")==true,payload.isEmpty else {throw Failure("paused queue hint")}
    model.data.held=false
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
          VoiceIntent.live("停止。") == .stop, VoiceIntent.live("取消当前任务") == .stop,
          VoiceIntent.live("不要停止当前任务") == .task("不要停止当前任务",nil),
          VoiceIntent.live("输入停止") == .task("输入停止",nil),
          VoiceIntent("取消") == .discard, VoiceIntent("请不要暂停队列") == .task("请不要暂停队列",nil),
          AppleOnDeviceSpeech.request().requiresOnDeviceRecognition else { throw Failure("voice command test") }
    let suite = "test.realtime." + UUID().uuidString
    let liveFile = FileManager.default.temporaryDirectory.appendingPathComponent(suite+"/realtime.json")
    defer { try? FileManager.default.removeItem(at:liveFile.deletingLastPathComponent()) }
    let config = RealtimeConfig(model:.mini)
    try config.save(to:liveFile)
    let fields = try JSONSerialization.jsonObject(with:Data(contentsOf:liveFile)) as? JSON
    guard RealtimeConfig.load(from:liveFile) == config, fields?.count == 2,
          (try? RealtimeKey.validate("abc\nxyz")) == nil else { throw Failure("Live config") }
    let liveInput = RealtimeInput(instructions:"Only text",prompt:"test",images:["/9j/","iVBORw0KGgo="],tokens:40)
    let event = try JSONSerialization.jsonObject(with:Data(liveInput.event().utf8)) as? JSON
    let body = event?["response"] as? JSON
    let parts = (body?["input"] as? [JSON])?.first?["content"] as? [JSON]
    guard event?["type"] as? String == "response.create", body?["conversation"] as? String == "none",
          body?["output_modalities"] as? [String] == ["text"], (body?["tools"] as? [JSON])?.isEmpty == true,
          parts?.count == 3, parts?[0]["image_url"] as? String == "data:image/jpeg;base64,/9j/",
          parts?[1]["image_url"] as? String == "data:image/png;base64,iVBORw0KGgo=",
          parts?.last?["text"] as? String == "test" else { throw Failure("Live request") }
    let message:JSON = ["type":"message","content":[["type":"output_text","text":"OK"]]]
    let done:JSON = ["type":"response.done","response":["status":"completed","output":[message]] as JSON]
    guard try RealtimeConnection.result(done) == "OK",
          try RealtimeConnection.result(["type":"response.output_text.delta","delta":"draft"]) == nil,
          (try? RealtimeConnection.result(["type":"response.done","response":["status":"incomplete"]])) == nil,
          (try? RealtimeConnection.result(["type":"error"])) == nil else { throw Failure("Live response") }
    let deployment = try RealtimeModel(validating:"team/vision:v2+β&x=1")
    let custom = RealtimeConfig(model:deployment,endpoint:"https://gateway.example/proxy/v1",transport:.realtime)
    try custom.save(to:liveFile)
    let socketURL = try custom.requestURL()
    guard RealtimeConfig.load(from:liveFile) == custom,custom.account != config.account,
          socketURL.scheme=="wss", socketURL.path=="/proxy/v1/realtime",
          URLComponents(url:socketURL,resolvingAgainstBaseURL:false)?.queryItems == [URLQueryItem(name:"model",value:deployment.id)],
          (try? RealtimeModel(validating:" "))==nil else { throw Failure("custom WSS deployment") }
    for kind in [LiveTransport.chat,.responses] {
        let service = RealtimeConfig(model:deployment,endpoint:"https://example.org/proxy/v1/",transport:kind)
        let request = try liveInput.httpRequest(config:service,key:"fixture")
        let body = try JSONSerialization.jsonObject(with:request.httpBody!) as? JSON
        guard request.url?.path=="/proxy/v1"+kind.path, body?["model"] as? String==deployment.id,
              body?[kind == .chat ? "messages":"input"] != nil,service.account != config.account,
              request.value(forHTTPHeaderField:"Authorization")=="Bearer fixture",
              !(String(decoding:request.httpBody!,as:UTF8.self)).contains("Bearer fixture")
              else { throw Failure("custom HTTP deployment") }
    }
    let chatReply=Data(#"{"choices":[{"finish_reason":"stop","message":{"content":"OK"}}]}"#.utf8)
    let truncated=Data(#"{"choices":[{"finish_reason":"length","message":{"content":"partial"}}]}"#.utf8)
    let responsesReply=try JSONSerialization.data(withJSONObject:done["response"]!)
    guard try RealtimeConnection.httpResult(chatReply,kind:.chat)=="OK",
          try RealtimeConnection.httpResult(responsesReply,kind:.responses)=="OK",
          (try? RealtimeConnection.httpResult(truncated,kind:.chat))==nil else { throw Failure("custom HTTP result") }
    let motorConfig = RealtimeConfig(model:.motor,endpoint:try RealtimeConfig.motorEndpoint("https://gateway.example/sky/"))
    guard motorConfig.endpoint=="https://gateway.example/sky", motorConfig.account != config.account,
          motorConfig.account != RealtimeConfig(model:.motor,endpoint:"https://other.example").account else { throw Failure("Live gateway binding") }
    for bad in ["http://example.org", "https://key@example.org", "https://example.org/?key=x", "https://example.org/#x"] {
        guard (try? RealtimeConfig.motorEndpoint(bad)) == nil else { throw Failure("Live gateway URL") }
    }
    let pixel="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII="
    let imageURL=try RealtimeConnection.motorFrame(RealtimeInput(instructions:"test",prompt:"reset",images:[pixel],tokens:384,cursor:[22,34]))
    guard let bytes=Data(base64Encoded:String(imageURL.dropFirst("data:image/jpeg;base64,".count))),
          let picture=NSBitmapImageRep(data:bytes),picture.pixelsWide==1280,picture.pixelsHigh==720 else { throw Failure("Live motor frame") }
    try motorConfig.save(to:liveFile)
    guard RealtimeConfig.load(from:liveFile) == motorConfig, motorConfig.model?.id == "openskydive-9b-preview" else { throw Failure("Live motor") }
    try RealtimeConfig().save(to:liveFile)
    guard RealtimeConfig.load(from:liveFile).model == nil else { throw Failure("Live disabled") }
    let testStore = ProfileFile(directory:FileManager.default.temporaryDirectory.appendingPathComponent(suite))
    defer { try? FileManager.default.removeItem(at:testStore.directory) }
    var first = OnlineProfile(.openai)
    first.key = "test-only"
    var second = first
    second.model = "second"
    try testStore.upsert(first)
    try testStore.upsert(second)
    let onlineAttrs = try FileManager.default.attributesOfItem(atPath:testStore.file.path)
    guard try testStore.read().count == 2, onlineAttrs[.posixPermissions] as? Int == 0o600 else {throw Failure("file profile storage")}
    var renamed = first
    renamed.model = "renamed"
    try testStore.upsert(renamed,replacing:first.reference)
    let edited = try testStore.read()
    guard edited.count == 2, edited.last?.model == renamed.model,
          (try? testStore.upsert(second,inserting:true)) == nil else {throw Failure("online model list edit")}
    try testStore.remove(renamed.reference)
    guard try testStore.read().first?.model == second.model else {throw Failure("file profile removal")}
    for provider in Provider.allCases {
        var profile = OnlineProfile(provider)
        if provider == .custom {
            profile.base = "https://example.org/v1/chat/completions"
            profile.model = "sample"
        }
        profile.key = "fixture-key"
        let before = profile.reference
        let req = try profile.request(system:"plan",prompt:"target",jpeg:"private-frame")
        let quick = try profile.request(system:"plan",prompt:"target",jpeg:nil,think:false)
        let original = try JSONSerialization.jsonObject(with:req.httpBody!) as? JSON
        let fast = try JSONSerialization.jsonObject(with:quick.httpBody!) as? JSON
        guard original?["thinking"] == nil,
              (fast?["thinking"] as? [String:String])?["type"] == (provider == .deepseek ? "disabled" : nil)
        else { throw Failure("planner thinking option leaked across providers") }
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

private func testTaskLog() throws {
    let rows: [JSON] = [
        ["phase":"plan", "actor":"ai", "decision":"建议 · 点击", "step":1],
        ["phase":"act","detail":"点击","step":1],
        ["phase":"verify","dispatch":"none","outcome":"stale","step":1],
        ["phase":"human","actor":"user","detail":"修改任务指令"],
        ["phase":"repair","detail":"重新观察"],
        ["phase":"receipt","receipt":["id":1,"state":"observed","label":"已观察到结果","ms":109]]
    ]
    let events = try rows.enumerated().map { index, row in
        let fields = row.merging(["seq":index+1,"step":0,"at":index*50,"detail":"","title":"记录"] as JSON){old,_ in old}
        return try JSONDecoder().decode(TraceEvent.self,from:JSONSerialization.data(withJSONObject:fields))
    }
    guard events.map(\.origin) == [.ai,.executor,.system,.user,.system,.system],
          events[0].matches("建议"),events[1].heading == "请求执行 · 点击",
          events[2].issue, events[2].explanation.contains("未派发"), events[3].matches("用户"),
          events[4].retrying, events[5].receipt?.ms == 109 else {throw Failure("task timeline attribution")}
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

@MainActor private func checkInputOwnership() throws {
    func expect(_ pass: Bool,_ name:String) throws {
        if !pass { throw Failure("Input ownership: " + name) }
    }
    var quiet=InputFence()
    _=quiet.observe(.init(kind:.mouseDown,time:1))
    _=quiet.observe(.init(kind:.mouseUp,time:2))
    try expect(!quiet.settled(at:3) && quiet.settled(at:3.3),"physical idle after release")
    quiet.pauseForHost(physical:true)
    _=quiet.observe(.init(kind:.mouseMove,time:4))
    try expect(quiet.hostWaiting(at:5) && !quiet.hostWaiting(at:5.3) && quiet.hostPaused,"motion defers host handback")
    try expect(quiet.resume(clear:true) && !quiet.hostPaused,"consume host handback")
    quiet.revoke()
    quiet.pauseForHost(physical:false)
    try expect(!quiet.hostPaused,"host cannot take a manual pause")
    var fence = InputFence()
    try expect(fence.observe(.init(kind:.mouseDown,userData:eventTag,time:0)) == .ignore,"own event")
    try expect(fence.observe(.init(kind:.flagsChanged,time:0,flags:0)) == .ignore,"remapper")
    try expect(fence.observe(.init(kind:.mouseMove,time:0.1)) == .ignore,"drift")
    try expect(!fence.permits(1,now:0.2) && fence.permits(1,now:0.4),"quiet window")
    _ = fence.observe(.init(kind:.mouseMove,time:1))
    _ = fence.observe(.init(kind:.mouseMove,time:1.1))
    try expect(fence.observe(.init(kind:.mouseMove,time:1.2)) == .interrupt,"travel")
    try expect(!fence.permits(1,now:11.2) && !fence.resume(clear:false),"no automatic resume")
    try expect(fence.resume(clear:true) && !fence.permits(1,now:12) && fence.permits(3,now:12),"fresh revision")
    fence.passive=true
    try expect(fence.observe(.init(kind:.mouseDown,time:13)) == .ignore && !fence.permits(3,now:13),"teaching")
    fence.passive=false
    try expect(fence.observe(.init(kind:.keyDown,keyCode:53,time:14)) == .interrupt,"first Escape")
    try expect(fence.observe(.init(kind:.keyDown,keyCode:53,time:14.1),repeatKey:true) == .ignore,"repeat")
    _ = fence.observe(.init(kind:.keyUp,keyCode:53,time:14.2))
    try expect(fence.observe(.init(kind:.keyDown,keyCode:53,time:14.3)) == .killAll,"second Escape")
    fence.revoke(failed:true)
    try expect(!fence.resume(clear:true),"lost tap")
    for kind:ObservedInput.Kind in [.mouseDown,.keyDown,.flagsChanged,.scroll,.mouseDrag,.mouseMove] {
        var f=InputFence()
        f.posted(holding:true,at:CGPoint(x:1,y:1))
        try expect(f.observe(.init(kind:kind,time:0.1,flags:1)) == .interrupt && !f.resume(clear:true),"held input")
    }
    let guarded=SessionCapabilities.offer(control:true,online:false,guarded:true)
    try expect(guarded["controlRevision"] as? Int == 1 && guarded["interruptWhileBusy"] as? Bool == false,"capability")
    // Cut the gesture at each boundary and ensure cleanup is idempotent.
    for cut in 0...7 {
        var events=[CGEvent]()
        let timing=CommandTiming()
        try InputDispatch.withTestSink({ events.append($0) }) {
            try CommandTiming.$current.withValue(timing) {
                if cut>=1 {try InputDispatch.push(55,modifier:.maskCommand)}
                if cut>=2 {try InputDispatch.push(56,modifier:.maskShift)}
                if cut>=3 {try InputDispatch.mouse(.mouseMoved,.zero)}
                if cut>=4 {try InputDispatch.mouse(.leftMouseDown,.zero)}
                if cut>=5 {try InputDispatch.mouse(.leftMouseDragged,CGPoint(x:7,y:9))}
                if cut>=6 {try InputDispatch.release()}
                if cut>=7 {try InputDispatch.release()}
                InputDispatch.cleanup()
                InputDispatch.cleanup()
                try expect(InputDispatch.count == 0 && InputDispatch.flags.isEmpty,"leaked hold")
                let receipt=timing.receipt(completed:0,expected:1,stale:true,interrupted:true)
                try expect(receipt["dispatch"] as? String == (cut == 0 ? "none":"partial"),"dispatch")
                try expect(receipt["release"] as? String == (cut == 0 ? "none":"posted"),"release")
                try expect(receipt["stale"] as? Bool == true && (receipt["partialInput"] as? Bool == true) == (cut>0),"stale partial")
                try expect(events.count == cut + (cut>=4 && cut<6 ? 1:0) + min(2,cut) - (cut==7 ? 1:0),"paired events")
                if cut>=4 {
                    let up=events[events.count-3]
                    try expect(up.type == .leftMouseUp && up.flags.contains([.maskShift,.maskCommand]),"button first")
                    try expect(up.location == (cut>=5 ? CGPoint(x:7,y:9):.zero),"release location")
                }
                if cut>=2 {
                    try expect(events[events.count-2].getIntegerValueField(.keyboardEventKeycode) == 56 &&
                               events.last?.getIntegerValueField(.keyboardEventKeycode) == 55,"reverse order")
                }
                try expect(events.allSatisfy{$0.getIntegerValueField(.eventSourceUserData)==eventTag},"input tag")
            }
        }
    }
}

private func checkRecognitionCache() throws {
    func image(_ rect:CGRect) throws -> CGImage {
        guard let bitmap=CGContext(data:nil,width:240,height:400,bitsPerComponent:8,bytesPerRow:960,
            space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)
        else {throw Failure("cache bitmap")}
        bitmap.setFillColor(gray:1,alpha:1);bitmap.fill(rect)
        return bitmap.makeImage()!
    }
    let base=try image(.zero), edit=try image(CGRect(x:0,y:190,width:20,height:20))
    let old=try TextSnapshot.read(base,previous:nil) { _ in
        [["text":"keep","at":[10,10],"box":[5,5,10,10]],["text":"remove","at":[10,200],"box":[5,190,10,20]]]
    }
    let same=try TextSnapshot.read(base,previous:old.cache) {_ in throw Failure("duplicate OCR")}
    let result=try TextSnapshot.read(edit,previous:same.cache) { area in
        guard area.height==116 else {throw Failure("changed band")}
        return [["text":"new","at":[10,58],"box":[5,48,10,20]]]
    }
    guard result.rows.compactMap({$0["text"] as? String})==["keep","new"],
          result.rows.last?["at"] as? [Int]==[10,200],result.rows.last?["box"] as? [Int]==[5,190,10,20]
    else {throw Failure("OCR crop translation")}
    var scans=0
    _=try TextSnapshot.read(edit,previous:old.cache) { _ in
        scans+=1
        return [["at":[1,1],"box":[0,0,2,2]]]
    }
    guard scans==2 else {throw Failure("truncated OCR requires full frame")}
    let window=AXUIElementCreateApplication(getpid())
    let icon=ElementSnapshot(role:"AXButton",name:"",frame:[50,80,20,20],enabled:true,pid:getpid())
    let button=ObservedControl(node:window,snapshot:icon,at:[60,90],box:[50,80,20,20],layer:"dialog")
    let background=ObservedControl(node:window,snapshot:icon,at:[28,340],box:[8,320,40,40])
    guard let region=iconRegion([background,button],base), region["box"] as? [Int]==[14,52,92,76],
          let png=region["image"] as? String, let bytes=Data(base64Encoded:png),
          NSBitmapImageRep(data:bytes)?.pixelsWide==92, iconRegion([],base)==nil,
          iconRegion(Array(repeating:button,count:13),base)==nil else {throw Failure("local icon crop")}
    let anchor=PageAnchor(document:"local",title:"test",root:window)
    var cache=ObservationCache()
    func scope(_ id:UInt32)->CaptureScope {
        CaptureScope(pid:1,window:7,display:id,region:.zero,width:240,height:400,generation:1,layout:"a")
    }
    cache.begin(scope(1),anchor,replaced:false)
    let token=cache.token, revision=cache.pageRev
    cache.text=old.cache
    cache.begin(scope(1),anchor,replaced:false)
    guard cache.text != nil,cache.pageRev==revision else {throw Failure("scope stability")}
    cache.begin(scope(2),anchor,replaced:false)
    guard cache.token != token,cache.pageRev>revision,cache.text==nil else {throw Failure("scope changed")}
}

extension DisplayLayout {
    static func checkMapping() throws {
        func screen(_ id:UInt32,_ x:Int,_ y:Int,_ scale:Int=1) -> Tile {
            Tile(id:id,rect:CGRect(x:x,y:y,width:800,height:600),pixels:CGSize(width:800*scale,height:600*scale))
        }
        let a=screen(27,0,0), b=screen(55,0,-600,2), c=screen(9,-800,0), d=screen(7,800,0,2)
        let crop=Display(c.id,region:CGRect(x:-750,y:45,width:175,height:98),density:2)
        guard try crop.global(40,30)==CGPoint(x:-730,y:60),crop.pixel(CGPoint(x:-730,y:60))==[40,30],
              (try? crop.global(350,20))==nil else {throw Failure("display crop mapping")}
        let stacked=Self([a,b],primary:a.id)
        let mixed=Self([a,d,b,c],primary:a.id)
        guard try Self([a],primary:a.id).resolve("main",from:a.id)==a.id,
              try stacked.resolve("above",from:a.id)==b.id,
              try stacked.resolve("below",from:b.id)==a.id,
              (try? stacked.resolve("leftmost",from:a.id))==nil,
              (try? mixed.resolve("left",from:d.id))==nil,
              try mixed.resolve("rightmost",from:c.id)==d.id,
              try mixed.resolve("1",from:d.id)==c.id,
              (try? stacked.resolve("id:9",from:a.id))==nil,
              mixed.owner(CGRect(x:-80,y:5,width:100,height:80))?.id==c.id,
              mixed.owner(CGRect(x:-300,y:-800,width:40,height:40))==nil,
              mixed != stacked,b.scale==2 else {throw Failure("display layout routing")}
    }
}

@MainActor func testMotorInput() async throws {
    var events=[CGEvent]()
    let device=MotorDevice(Display(CGMainDisplayID()),panel:nil,origin:[50,50])
    let player=ChunkExecutor(device:device,sliceSeconds:0)
    let zeros=[Int](repeating:0,count:6)
    let empty=[Set<String>](repeating:[],count:6)
    var plan=ChunkPlan(dx:zeros,dy:zeros,wheel:zeros,keys:[["a"],[],["b"],[],["c"],[]],
                       pressBefore:Array(repeating:false,count:6),mode:.moveOrKey)
    try await InputDispatch.withMotorSink({ events.append($0) }) {
        try MotorDevice.validatePlan(plan)
        try await player.execute(plan)
        guard events.map({$0.type}) == [.keyDown,.keyUp,.keyDown,.keyUp,.keyDown,.keyUp],
              events.map({$0.getIntegerValueField(.keyboardEventKeycode)}) == [0,0,11,11,8,8]
        else {throw Failure("six-slice typing")}
        events=[]
        plan.mode = .clickAlign
        plan.keys=empty
        plan.keys[5]=["LMB"]
        try await player.execute(plan)
        guard InputDispatch.count==1,player.mouseHeld else {throw Failure("cross-frame press")}
        plan.mode = .dragContinue
        plan.keys=Array(repeating:["LMB"],count:6)
        plan.dx[2]=18
        try await player.execute(plan)
        plan.keys=empty
        plan.dx=zeros
        let timing=CommandTiming()
        try await CommandTiming.$current.withValue(timing) {try await player.execute(plan)}
        guard events.map({$0.type}) == [.leftMouseDown,.leftMouseDragged,.leftMouseUp],
              events.last?.location==events[1].location,InputDispatch.count==0,
              timing.receipt(completed:1,expected:1,stale:false,interrupted:false)["release"] as? String=="posted"
        else {throw Failure("cross-frame release")}
        plan.keys[5]=["shift","LMB"]
        try await player.execute(plan)
        player.abort()
    }
    guard InputDispatch.count==0,events.count==7,events[5].type == .leftMouseUp,
          [.flagsChanged,.keyUp].contains(events[6].type),events[6].getIntegerValueField(.keyboardEventKeycode)==56,
          !events[6].flags.contains(.maskShift)
    else {throw Failure("aborted motor cleanup \(events.map{$0.type.rawValue})")}
    plan.keys.removeLast()
    do {try MotorDevice.validatePlan(plan)} catch {return}
    throw Failure("accepted malformed motor chunk")
}
