import AppKit
import Security
import SwiftUI

@MainActor
enum WindowLoader {
  // Only load the nested UI of the app launched by the user. A card, MCP
  // payload or saved setting cannot select a library or class name.
  static func load(_ path: String) throws -> WindowExtension.Type {
    let root = URL(fileURLWithPath: path).resolvingSymlinksInPath()
    let app = root.deletingLastPathComponent()
    let url = root.appendingPathComponent("PlugIns/DesktopUI.bundle")
    let error = Failure("Desktop 界面缺失或版本不兼容，请重新打开匹配的 Desktop。")
    guard root.lastPathComponent == "Contents",
      app.lastPathComponent == "OpenSkydive Desktop.app",
      Bundle(url: app)?.bundleIdentifier == desktopBundle,
      url.resolvingSymlinksInPath().path == url.path,
      let bundle = Bundle(url: url), bundle.bundleIdentifier == desktopBundle + ".ui",
      bundle.object(forInfoDictionaryKey: "WindowAPI") as? Int == 2,
      let binary = bundle.executableURL, binary.resolvingSymlinksInPath().path == binary.path
    else { throw error }
    var code: SecStaticCode?
    guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess,
      let code, SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess,
      let factory = bundle.principalClass as? WindowExtension.Type
    else { throw error }
    return factory
  }
}

extension AssistantModel {
  @ViewBuilder func widget(_ name: String, _ options: JSON = [:]) -> some View {
    if let content = extra?.view(name, options) as? AnyView { content }
  }

  func detachExtension() {
    guard let previous = extra else { return }
    if previous.pages.contains(where: { $0.first == section }) { section = "settings" }
    previous.detach()
    pendingPermission?.cancel()
    stream.stop()
    extra = nil
    if mode == "read" { mode = "guide" }
  }

  // The host retains ownership of the existing window, audio, panel and board.
  func service(_ key: String, _ args: JSON) -> Any? {
    switch key {
    case "invalidate": objectWillChange.send()
    case "section":
      if let page = args["value"] as? String { section = page }
      return section
    case "notice":
      if let text = args["value"] as? String { notice = text }
      return notice
    case "online": return online?.fields
    case "local": online = nil
    case "show": show()
    case "hide": hide()
    case "reveal": revealMini()
    case "dismiss": dismissMini()
    case "visible": return miniVisible
    case "transcript": return transcript
    case "recording": return voice.recordingCloud
    case "dictate": voice.toggle()
    case "speak": if let text = args["text"] as? String { speak(text) }
    case "silence": reader.stop()
    case "permissions": permissions = true
    case "speech": speechSettings = true
    case "settings": settings = true
    case "boardActive": return boardActive
    case "board":
      if let kind = args["kind"] as? String {
        if kind == "save" { ScreenInk.shared.save("") } else { showInk(InkPlan(kind)) }
      }
    case "interrupt": ScreenInk.shared.interrupt()
    case "panel": return panelJob
    case "paused": return panelPaused
    case "waiting": return panelQuestion
    case "panelAction":
      if let action = args["action"] as? String {
        panelAction(action, note: args["note"] as? String ?? "")
      }
    case "card":
      if let title = args["title"] as? String, let text = args["text"] as? String {
        revealCard(FloatingCard(title: title, summary: text))
      }
    case "canSee":
      return library.models.contains { $0.id == library.vision && $0.ready && $0.vision == true }
    case "cancelVoice":
      pendingPermission?.cancel()
      stream.stop()
    case "listen": requestInput(args["screen"] as? Bool == true)
    case "emit": output(args)
    default: break
    }
    return nil
  }

  private func requestInput(_ screen: Bool) {
    pendingPermission?.cancel()
    pendingPermission = Task { [weak self] in
      guard let self else { return }
      for permission in [PrivacyAccess.microphone, .speech] {
        await permission.prompt()
        guard !Task.isCancelled else { return }
      }
      let allowed = screen ? PrivacyAccess.allCases : [.microphone, .speech]
      guard allowed.allSatisfy({ $0.state == "allowed" || $0.state == "not-required" }) else {
        permissions = true
        _ = extra?.perform("inputFailed", [:])
        return
      }
      if screen {
        _ = extra?.perform("authorized", [:])
        return
      }
      stream.onset = { [weak self] in
        guard let self else { return }
        _ = self.extra?.perform(
          "onset", ["overlap": self.reader.recentlySpeaking || ScreenInk.shared.audible])
      }
      stream.words = { [weak self] text, final in
        _ = self?.extra?.perform("words", ["text": text, "final": final])
      }
      stream.failed = { [weak self] in _ = self?.extra?.perform("inputFailed", [:]) }
      do {
        try stream.start()
        _ = extra?.perform("listening", [:])
      } catch { _ = extra?.perform("inputFailed", ["text": error.localizedDescription]) }
    }
  }
}
