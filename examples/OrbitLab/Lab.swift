import AppKit
import ScreenCaptureKit

@main @MainActor
final class Lab {
    let canvas = Canvas(frame: NSRect(x: 0, y: 0, width: 1440, height: 900))
    let recorder = Recorder()
    let window: NSWindow
    var frame = ""

    init() {
        window = NSWindow(contentRect: canvas.bounds, styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = canvas
        window.isMovableByWindowBackground = true
        window.center()
        canvas.install()
    }

    func render(_ phase: String, seconds: Double, move: CGPoint? = nil, ripple: Bool = false) async throws {
        canvas.phase = phase
        let origin = canvas.pointer ?? CGPoint(x: 550, y: 680)
        let start = ProcessInfo.processInfo.systemUptime
        while true {
            let t = min(1, (ProcessInfo.processInfo.systemUptime - start) / seconds)
            if let move {
                let k = t*t*(3-2*t)
                canvas.pointer = CGPoint(x: origin.x + (move.x-origin.x)*k, y: origin.y + (move.y-origin.y)*k)
            }
            canvas.pulse = ripple ? 1-t : 0
            canvas.needsDisplay = true
            if t >= 1 { break }
            try await Task.sleep(for: .milliseconds(25))
        }
    }

    func handle(_ message: Object) async throws -> Object {
        let op = message["op"] as? String
        if op == "start" {
            canvas.goal = message["goal"] as? String ?? ""
            window.orderFrontRegardless()
            try await Task.sleep(for: .milliseconds(350))
            let file = CommandLine.arguments.dropFirst().first.map { URL(fileURLWithPath:$0) }
            try await recorder.start(window, file: file)
            try await render("读取窗口", seconds: 1.1)
        } else if op == "act" {
            guard message["frame"] as? String == frame, let actions = message["actions"] as? [Object],
                  actions.count == 1, let click = actions.first, click["kind"] as? String == "click",
                  let x = click["x"] as? Int, let y = click["y"] as? Int,
                  let button = canvas.buttons.first(where: { $0.frame.contains(CGPoint(x:x, y:y)) })
            else { throw CocoaError(.validationMissingMandatoryProperty) }
            let point = CGPoint(x:button.frame.midX, y:button.frame.midY)
            try await render("定位控件", seconds: 0.68, move:point)
            button.performClick(nil)
            try await render("重绘图形", seconds: 0.78, ripple:true)
        } else if op == "finish" {
            canvas.finished = message["ok"] as? Bool == true && canvas.choices == [1,1,2]
            try await render("未完成", seconds: 2.4)
            try await recorder.stop()
            return ["ok": canvas.finished]
        } else { throw CocoaError(.featureUnsupported) }
        canvas.phase = "本地推理中"
        canvas.needsDisplay = true
        try await Task.sleep(for: .milliseconds(100))
        let image = try await SCScreenshotManager.captureImage(contentFilter: recorder.filter, configuration: recorder.settings)
        let data = NSBitmapImageRep(cgImage:image).representation(using:.jpeg,properties:[.compressionFactor:0.83])!
        frame = UUID().uuidString
        var controls: [Object] = canvas.buttons.map { button in
            ["text":button.title,"at":[Int(button.frame.midX),Int(button.frame.midY)],"selected":button.state == .on]
        }
        if canvas.choices == [1,1,2] { controls.append(["text":"orbit-ready"]) }
        return ["mode":"control","frame":frame,"app":"Orbit Lab","controls":controls,"jpeg":data.base64EncodedString(),
                "width":image.width,"height":image.height,"completed":op == "act" ? 1 : 0]
    }

    func listen() {
        DispatchQueue.global().async {
            guard let line = readLine() else { exit(0) }
            Task { @MainActor in
                do {
                    let request = try JSONSerialization.jsonObject(with:Data(line.utf8)) as! Object
                    let response = try await self.handle(request)
                    var bytes = try JSONSerialization.data(withJSONObject:response)
                    bytes.append(10)
                    FileHandle.standardOutput.write(bytes)
                } catch {
                    FileHandle.standardError.write(Data(error.localizedDescription.utf8))
                    print("{\"error\":\"demo stopped\"}")
                    fflush(stdout)
                }
                self.listen()
            }
        }
    }

    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let lab = Lab()
        lab.listen()
        withExtendedLifetime(lab) { app.run() }
    }
}
