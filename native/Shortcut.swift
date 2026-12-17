import Carbon
import AppKit

// Register a single chord. No global keyboard listener is needed.
@MainActor
final class Shortcut {
    private var key:EventHotKeyRef?
    private var handler:EventHandlerRef?
    let show:()->Void
    init(show:@escaping ()->Void) { self.show = show }
    func install() -> Bool {
        var event = EventTypeSpec(eventClass:OSType(kEventClassKeyboard),eventKind:UInt32(kEventHotKeyPressed))
        let result = InstallEventHandler(GetApplicationEventTarget(), { _,_,context in
            guard let context else { return OSStatus(eventNotHandledErr) }
            let owner = Unmanaged<Shortcut>.fromOpaque(context).takeUnretainedValue()
            MainActor.assumeIsolated { owner.show() }
            return noErr
        },1,&event,Unmanaged.passUnretained(self).toOpaque(),&handler)
        guard result == noErr else { return false }
        return RegisterEventHotKey(UInt32(kVK_Space),UInt32(controlKey | optionKey),
                  EventHotKeyID(signature:0x4F534B59,id:1),GetApplicationEventTarget(),0,&key) == noErr
    }
    deinit {
        if let key { UnregisterEventHotKey(key) }
        if let handler { RemoveEventHandler(handler) }
    }
}
