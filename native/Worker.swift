import Foundation

let sharedBundle = "io.github.aninstein.openskydive"
let desktopBundle = sharedBundle + ".desktop"
// Execution helpers launched inside Desktop read the same presentation preferences.
let sharedDefaults = Bundle.main.bundleIdentifier == desktopBundle
    ? (UserDefaults(suiteName:sharedBundle) ?? .standard) : .standard
let appDisplayName = Bundle.main.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String ?? "OpenSkydive"

// Desktop is a launcher and an execution helper. Only the base app owns windows.
func launchDesktop() throws {
    let contents = Bundle.main.bundleURL.appendingPathComponent("Contents")
    let process = Process()
    process.executableURL = contents.appendingPathComponent("Helpers/node")
    process.arguments = ["--no-warnings", contents.appendingPathComponent("Resources/activate.mjs").path]
    process.environment = ProcessInfo.processInfo.environment.filter {
        ["HOME","USER","PATH","LANG","TMPDIR","LC_ALL","TZ","KRB5CCNAME","KRB5_CONFIG","OPENSKYDIVE_NO_LOG"].contains($0.key)
    }
    try process.run()
    process.waitUntilExit()
    if process.terminationStatus != 0 { throw Failure("无法启动共享界面，请检查 OpenSkydive 基础包及安装目录。") }
}

func importPreferences() {
    let defaults = UserDefaults.standard
    guard !defaults.bool(forKey:"sharedUI.imported.v1") else { return }
    let existing = defaults.persistentDomain(forName:sharedBundle) ?? [:]
    var legacy = defaults.persistentDomain(forName:desktopBundle) ?? [:]
    legacy.merge(defaults.persistentDomain(forName:sharedBundle+".personal") ?? [:]) { current,_ in current }
    for (key,old) in [("speech.input","cloudASR"),("speech.output","cloudTTS")] where legacy[key] == nil {
        if let cloud = legacy[old] as? Bool { legacy[key] = cloud ? "doubao" : "system" }
    }
    for key in ["autoSpeak","speaker","moss.voice","speech.input","speech.output","speech.board",
                "float.style","float.shortcut","float.closed","edgeGlowEnabled","openskydive.accounts"] {
        if existing[key] == nil, let value = legacy[key] { defaults.set(value,forKey:key) }
    }
    if existing["float.agent"] == nil && FileManager.default.fileExists(atPath:
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/OpenSkydive/Core/desktop-first").path) {
        defaults.set(true,forKey:"float.agent")
    }
    for (key,value) in legacy where key.hasPrefix("float.position.") && existing[key] == nil {
        defaults.set(value,forKey:key)
    }
    defaults.set(true,forKey:"sharedUI.imported.v1")
}
