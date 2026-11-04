// boathouse-act: the only helper that puts text into another app (Dictate anywhere). Needs Accessibility.
// JSON lines on stdin, one JSON reply per line on stdout; exits on stdin EOF. The op set is closed:
//   {"op":"capture"}            remember the focused element -> {"ok":true} | {"ok":false,"why":"accessibility"|"secure"}
//   {"op":"paste","text":…}     Cmd+V into the captured element -> {"did":"pasted"|"copied"|"refused", "why":…}
//   {"op":"copy","text":…}      pasteboard only -> {"did":"copied","why":"limit"} | {"did":"refused"}
// There is no shell, script, Return key or arbitrary key code here: the only key ever posted is Cmd+V.
import Foundation
import AppKit
import ApplicationServices
import Carbon.HIToolbox

let RESTORE_MS = 400 // calibration knob: apps read the pasteboard asynchronously, so restoring too early pastes the old clipboard
let MAX_CHARS = 20000
let V_KEY: CGKeyCode = 9
let TRANSIENT = NSPasteboard.PasteboardType("org.nspasteboard.TransientType") // clipboard managers skip items with this type

func emit(_ o: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
  FileHandle.standardOutput.write(d); FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

// Control characters and every kind of newline become spaces, so a pasted line can never run or submit by itself.
func clean(_ s: String) -> String {
  var out = String.UnicodeScalarView()
  var n = 0
  for u in s.unicodeScalars {
    out.append(u.properties.generalCategory == .control || u.value == 0x2028 || u.value == 0x2029 ? " " : u)
    n += 1
    if n >= MAX_CHARS { break }
  }
  return String(out)
}

func focused() -> AXUIElement? {
  let sys = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(sys, 0.5) // a hung app must not hang us
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(sys, kAXFocusedUIElementAttribute as CFString, &v) == .success, let e = v, CFGetTypeID(e) == AXUIElementGetTypeID() else { return nil }
  let el = e as! AXUIElement
  AXUIElementSetMessagingTimeout(el, 0.5)
  return el
}
func pid(_ e: AXUIElement) -> pid_t { var p: pid_t = 0; AXUIElementGetPid(e, &p); return p }
func secure(_ e: AXUIElement?) -> Bool {
  if IsSecureEventInputEnabled() { return true }
  guard let e else { return false }
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXSubroleAttribute as CFString, &v) == .success else { return false }
  return (v as? String) == (kAXSecureTextFieldSubrole as String)
}

// Posting Cmd+V is only right when virtual key 9 is "v" in the current layout (not on Dvorak, for one).
func keyIsV() -> Bool {
  guard let src = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
        let p = TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) else { return false }
  let data = Unmanaged<CFData>.fromOpaque(p).takeUnretainedValue()
  guard let bytes = CFDataGetBytePtr(data) else { return false }
  var dead: UInt32 = 0
  var len = 0
  var chars = [UniChar](repeating: 0, count: 4)
  let r = bytes.withMemoryRebound(to: UCKeyboardLayout.self, capacity: 1) {
    UCKeyTranslate($0, UInt16(V_KEY), UInt16(kUCKeyActionDown), 0, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, 4, &len, &chars)
  }
  return r == noErr && len == 1 && chars[0] == 0x76
}

func write(_ t: String) -> Int {
  let pb = NSPasteboard.general
  pb.clearContents()
  let item = NSPasteboardItem()
  item.setString(t, forType: .string)
  item.setData(Data(), forType: TRANSIENT)
  pb.writeObjects([item])
  return pb.changeCount
}

// ponytail: file promises and lazily provided data do not survive the snapshot (only types that hand over bytes now do); a per-app pasteboard strategy if that ever matters.
func snapshot() -> [[(NSPasteboard.PasteboardType, Data)]] {
  (NSPasteboard.general.pasteboardItems ?? []).map { item in item.types.compactMap { t in item.data(forType: t).map { (t, $0) } } }
}
func restore(_ snap: [[(NSPasteboard.PasteboardType, Data)]]) {
  let pb = NSPasteboard.general
  pb.clearContents()
  let items = snap.map { types -> NSPasteboardItem in
    let item = NSPasteboardItem()
    for (t, d) in types { item.setData(d, forType: t) }
    return item
  }
  if !items.isEmpty { pb.writeObjects(items) }
}

func pressV() {
  let src = CGEventSource(stateID: .combinedSessionState)
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: src, virtualKey: V_KEY, keyDown: down)
    e?.flags = .maskCommand
    e?.post(tap: .cghidEventTap)
  }
}

var busy = false // a paste's clipboard restore is pending: EOF must wait for it
var eof = false
var capEl: AXUIElement?
var capPid: pid_t = 0

func handle(_ o: [String: Any]) {
  switch o["op"] as? String {
  case "capture":
    let opts = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
    guard AXIsProcessTrustedWithOptions(opts) else { return emit(["ok": false, "why": "accessibility"]) }
    let el = focused()
    if secure(el) { return emit(["ok": false, "why": "secure"]) }
    capEl = el
    capPid = el.map(pid) ?? 0
    emit(["ok": true])
  case "copy":
    guard let raw = o["text"] as? String else { return emit(["ok": false, "why": "unknown"]) }
    if secure(focused()) { return emit(["did": "refused"]) }
    _ = write(clean(raw))
    emit(["did": "copied", "why": "limit"])
  case "paste":
    guard let raw = o["text"] as? String else { return emit(["ok": false, "why": "unknown"]) }
    let t = clean(raw)
    let cur = focused()
    // Checked again right before the paste event: password fields and a moved focus both refuse here.
    if secure(cur) { return emit(["did": "refused"]) }
    guard let cur, let cap = capEl, CFEqual(cur, cap), pid(cur) == capPid else {
      _ = write(t)
      return emit(["did": "copied", "why": "focus"])
    }
    guard keyIsV() else { _ = write(t); return emit(["did": "copied", "why": "layout"]) }
    let snap = snapshot()
    let mine = write(t)
    busy = true
    pressV()
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(RESTORE_MS)) {
      if NSPasteboard.general.changeCount == mine { restore(snap) } // the owner copied something meanwhile: leave it alone
      emit(["did": "pasted"])
      busy = false
      if eof { exit(0) }
    }
  default:
    emit(["ok": false, "why": "unknown"])
  }
}

let input = FileHandle.standardInput
var pending = Data()
DispatchQueue.global().async {
  while true {
    let chunk = input.availableData
    if chunk.isEmpty { DispatchQueue.main.async { eof = true; if !busy { exit(0) } }; return } // stdin EOF: main is done with us; queued ops reply first
    pending.append(chunk)
    while let nl = pending.firstIndex(of: 10) {
      let line = pending.prefix(upTo: nl)
      pending.removeSubrange(...nl)
      let obj = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
      DispatchQueue.main.async { handle(obj) }
    }
  }
}
dispatchMain()
