import Foundation

// Execution helpers launched inside Desktop read the same presentation preferences.
let sharedDefaults = Bundle.main.bundleIdentifier == desktopBundle
    ? (UserDefaults(suiteName:sharedBundle) ?? .standard) : .standard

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
                "float.style","float.shortcut","float.closed","edgeGlowEnabled"] {
        if existing[key] == nil, let value = legacy[key] { defaults.set(value,forKey:key) }
    }
    for (key,value) in legacy where key.hasPrefix("float.position.") && existing[key] == nil {
        defaults.set(value,forKey:key)
    }
    defaults.set(true,forKey:"sharedUI.imported.v1")
}
