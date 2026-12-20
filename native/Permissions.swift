import AppKit
import AVFoundation
import Speech

// Only these four fixed destinations can be opened from the embedded panel.
enum PrivacyAccess: String, CaseIterable {
    case accessibility, screen, microphone, speech

    var pane: String {
        switch self {
        case .accessibility: return "Accessibility"
        case .screen: return "ScreenCapture"
        case .microphone: return "Microphone"
        case .speech: return "SpeechRecognition"
        }
    }

    var state: String {
        switch self {
        case .accessibility: return AXIsProcessTrusted() ? "allowed" : "missing"
        case .screen: return CGPreflightScreenCaptureAccess() ? "allowed" : "missing"
        case .microphone:
            switch AVCaptureDevice.authorizationStatus(for: .audio) {
            case .authorized: return "allowed"
            case .notDetermined: return "missing"
            case .restricted: return "restricted"
            default: return "denied"
            }
        case .speech:
            if SpeechSource.localAnalyzer {return "not-required"}
            switch SFSpeechRecognizer.authorizationStatus() {
            case .authorized: return "allowed"
            case .notDetermined: return "missing"
            case .restricted: return "restricted"
            default: return "denied"
            }
        }
    }

    @MainActor func prompt() async {
        guard state == "missing" else { return }
        switch self {
        case .accessibility:
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(options)
        case .screen: _ = CGRequestScreenCaptureAccess()
        case .microphone: _ = await AVCaptureDevice.requestAccess(for: .audio)
        case .speech: _ = await AppleOnDeviceSpeech().authorize()
        }
    }

    @MainActor static func handle(_ request: Request) async throws -> JSON {
        if request.op != "accessStatus" {
            guard let access = PrivacyAccess(rawValue: request.permission ?? "") else { throw Failure("未知权限") }
            switch request.op {
            case "accessPrompt": await access.prompt()
            case "accessSettings":
                guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_\(access.pane)"),
                      NSWorkspace.shared.open(url) else { throw Failure("请手动打开系统设置 → 隐私与安全性。") }
            default: throw Failure("未知权限操作")
            }
        }
        return Dictionary(uniqueKeysWithValues: allCases.map { ($0.rawValue, $0.state) })
    }
}

extension PrivacyAccess {
    var label: String {
        switch self {
        case .accessibility: return "辅助功能"
        case .screen: return "屏幕录制"
        case .microphone: return "麦克风"
        case .speech: return "语音识别"
        }
    }

    var explanation: String {
        switch self {
        case .accessibility: return "用于定位窗口控件、移动指针和输入文字。"
        case .screen: return "用于查看当前画面和核对操作结果。"
        case .microphone: return "用于接收你的语音指令。"
        case .speech: return "用于将语音转成文字指令。"
        }
    }

    @MainActor func openSettings() {
        if let url = URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_\(pane)") {
            NSWorkspace.shared.open(url)
        }
    }
}
