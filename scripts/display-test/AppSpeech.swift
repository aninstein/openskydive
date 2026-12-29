// Visible, opt-in test microphone. This host has no desktop input APIs.
// The parent validates and executes each utterance through the public CLI/MCP.
import AppKit
import AVFoundation

@MainActor @main struct AppSpeech {
    static var panels=[NSPanel]()
    static var rows=[[NSTextField]]()
    static let voice=StreamingVoice()
    static var listening=false
    static var partial=""
    static func show(_ title:String,_ prompt:String,_ detail:String,green:Bool=false){
        for labels in rows {
            labels[0].stringValue=title
            labels[0].textColor=green ? .systemGreen : .white
            labels[1].stringValue=prompt
            labels[2].stringValue=detail
        }
    }
    static let hints=VoiceIntent.hints
    @available(macOS 26,*)
    static func recognize(_ phrase:String) async throws -> String {
        let path=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".aiff")
        defer {try? FileManager.default.removeItem(at:path)}
        let player=Process()
        player.executableURL=URL(fileURLWithPath:"/usr/bin/say")
        player.arguments=["-v","Tingting","-o",path.path,phrase]
        try player.run()
        player.waitUntilExit()
        let file=try AVAudioFile(forReading:path)
        let speech=try await LocalDictation(format:file.processingFormat)
        let task=Task{try await speech.recognize(contextualStrings:hints){_ in}}
        while file.framePosition<file.length {
            guard let buffer=AVAudioPCMBuffer(pcmFormat:file.processingFormat,frameCapacity:1024) else {throw Failure("audio")}
            try file.read(into:buffer)
            speech.append(buffer)
            await Task.yield()
        }
        speech.finish()
        return try await task.value
    }
    static func main(){
        if CommandLine.arguments.last=="--human" {runHuman();return}
        Task{await fileMode();exit(0)}
        dispatchMain()
    }
    static func fileMode() async {
        if #available(macOS 26,*),CommandLine.arguments.last=="--file" {
            reply(["event":"ready"])
            while let line=await Task.detached(operation:{readLine()}).value,
                  let data=try? JSONSerialization.jsonObject(with:Data(line.utf8)) as? JSON,
                  let prompt=data["prompt"] as? String {
                if data["result"] != nil {reply(["event":"shown"]);continue}
                let text=(try? await recognize(prompt)) ?? ""
                reply(["event":"final","text":text])
            }
            return
        }

    }
    static func runHuman(){
        guard #available(macOS 26,*),SpeechSource.localAnalyzer,PrivacyAccess.microphone.state=="allowed" else {exit(2)}
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        for screen in NSScreen.screens {
            let rect=screen.visibleFrame
            let w=min(rect.width-32,760)
            let panel=NSPanel(contentRect:NSRect(x:rect.midX-w/2,y:rect.maxY-200,width:w,height:174),
                              styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
            panel.ignoresMouseEvents=true
            panel.level = .screenSaver
            panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
            panel.hidesOnDeactivate=false
            panel.isOpaque=false
            panel.backgroundColor = .clear
            let background=NSView(frame:NSRect(x:0,y:0,width:w,height:174))
            background.wantsLayer=true
            background.layer?.cornerRadius=20
            background.layer?.backgroundColor=NSColor(calibratedWhite:0.09,alpha:0.97).cgColor
            var labels=[NSTextField]()
            for (y,size) in [(111,22),(60,30),(14,18)] {
                let label=NSTextField(labelWithString:"")
                label.frame=NSRect(x:12,y:y,width:Int(w)-24,height:42)
                label.alignment = .center
                label.font = .systemFont(ofSize:CGFloat(size),weight:.semibold)
                label.textColor=size==18 ? .lightGray : .white
                label.maximumNumberOfLines=1
                label.lineBreakMode = .byTruncatingMiddle
                background.addSubview(label)
                labels.append(label)
            }
            rows.append(labels)
            panel.contentView=background
            panels.append(panel)
            panel.orderFrontRegardless()
        }
        Task{
            do {
                try await voice.prepare()
                voice.endpointDelay=1.1
                reply(["event":"ready"])
                while let line=await Task.detached(operation:{readLine()}).value,
                      let data=try? JSONSerialization.jsonObject(with:Data(line.utf8)) as? JSON {
                    guard let prompt=data["prompt"] as? String,let title=data["title"] as? String else {break}
                    if let detail=data["result"] as? String {
                        show(title,prompt,detail)
                        try await Task.sleep(for:.milliseconds(1900))
                        reply(["event":"shown"])
                        continue
                    }
                    for n in stride(from:data["first"] as? Bool == true ? 6 : 3,through:1,by:-1){
                        show(title+"    ·    "+String(n)+" 秒后开麦",prompt,"请等绿色提示再念    ·    说「取消当前任务」结束测试")
                        try await Task.sleep(for:.seconds(1))
                    }
                    var final:String?
                    let status=title+"    ·    已开麦，开始说"
                    partial=""
                    voice.context={hints}
                    voice.words={text,done in
                        guard listening else {return}
                        partial=text
                        show(status,prompt,"听到  "+String(text.prefix(55)),green:true)
                        if done {final=text}
                    }
                    voice.failed={final=""}
                    try voice.start()
                    listening=true
                    show(status,prompt,"听写只在本机进行    ·    最长 10 秒",green:true)
                    for _ in 0..<200 {
                        try await Task.sleep(for:.milliseconds(50))
                        if final != nil {break}
                    }
                    voice.stop()
                    listening=false
                    show(title+"    ·    已关麦，正在核对",prompt,"听到  "+String((final ?? partial).prefix(55)))
                    let text=(final ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
                    if VoiceIntent(text) == .stop {reply(["event":"stop"]);break}
                    reply(["event":"final","text":String(text.prefix(100))])
                    partial=""
                }
            }catch{reply(["event":"failed"])}
            voice.stop()
            exit(0)
        }
        app.run()
    }
}
