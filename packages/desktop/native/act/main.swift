// boathouse-act: the one helper that acts on the Mac for Boathouse: Dictate anywhere (text into another app) and instant voice commands.
// Spawned only by the desktop main process. Needs Accessibility (one grant covers both). Every field is validated here again.
// JSON lines on stdin, one JSON reply per line on stdout, in request order; exits on stdin EOF. "id" is echoed only when the request had one
// (instant commands match by id, Dictate anywhere matches positionally). The op set is closed.
// Dictate anywhere:
//   {"op":"capture"}            remember the focused element -> {"ok":true} | {"ok":false,"why":"accessibility"|"secure"}
//   {"op":"paste","text":…}     Cmd+V into the captured element -> {"did":"pasted"|"copied"|"refused", "why":…}
//   {"op":"copy","text":…}      pasteboard only -> {"did":"copied","why":"limit"} | {"did":"refused"}
// Instant commands:
//   trusted                 -> {"ok":true,"trusted":bool}           (no prompt)
//   apps                    -> {"ok":true,"apps":[{name,bundleId}]} (read only)
//   open{bundleId}          -> launch an installed app by bundle id (never a path or URL)
//   window{position}        -> left|right|top|bottom|center|maximize|next-display on the focused window
//   media{key}              -> play-pause|next|previous|volume-up|volume-down|mute
//   fn{on}                  -> start or stop watching the fn key; each change then prints {"event":"fn","down":bool} (no id). Needs Accessibility, refused while locked.
// open, window and media refuse with "locked" while the screen is locked; window and media need Accessibility.
// Anything else (or an unparsable line) -> {"ok":false,"error":"unknown op","why":"unknown"}.
// There is no shell, script, Return key or arbitrary key code here: the only keyboard key ever posted is Cmd+V;
// media ops post fixed system media keys.
import Foundation
import AppKit
import ApplicationServices
import Carbon.HIToolbox

let RESTORE_MS = 400 // calibration knob: apps read the pasteboard asynchronously, so restoring too early pastes the old clipboard
let MAX_CHARS = 20000
let V_KEY: CGKeyCode = 9
let TRANSIENT = NSPasteboard.PasteboardType("org.nspasteboard.TransientType") // clipboard managers skip items with this type

func emit(_ id: Any?, _ o: [String: Any]) {
  var m = o
  if let id { m["id"] = id }
  guard let d = try? JSONSerialization.data(withJSONObject: m) else { return }
  FileHandle.standardOutput.write(d); FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}
func fail(_ id: Any?, _ e: String) { emit(id, ["ok": false, "error": e]) }

func listApps() -> [[String: String]] {
  let fm = FileManager.default
  let home = fm.homeDirectoryForCurrentUser.path
  let dirs = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", home + "/Applications"]
  var seen = Set<String>()
  var apps: [[String: String]] = []
  for dir in dirs {
    guard let names = try? fm.contentsOfDirectory(atPath: dir) else { continue }
    for n in names where n.hasSuffix(".app") {
      let url = URL(fileURLWithPath: dir).appendingPathComponent(n)
      guard let b = Bundle(url: url), let id = b.bundleIdentifier, !id.isEmpty, !seen.contains(id) else { continue }
      seen.insert(id)
      let info = b.infoDictionary ?? [:]
      let name = (info["CFBundleDisplayName"] as? String) ?? (info["CFBundleName"] as? String) ?? String(n.dropLast(4))
      apps.append(["name": name, "bundleId": id])
    }
  }
  return apps
}

func openApp(_ id: Any?, _ bundleId: String) {
  guard bundleId.range(of: "^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$", options: .regularExpression) != nil,
        let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else { fail(id, "not found"); return }
  NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) { _, err in
    DispatchQueue.main.async { err == nil ? emit(id, ["ok": true]) : fail(id, "open failed") }
  }
}

let positions = ["left", "right", "top", "bottom", "center", "maximize", "next-display"]

// visibleFrame is bottom-left origin; the AX API is top-left from the primary screen's top edge.
func toAX(_ r: CGRect, _ primaryH: CGFloat) -> CGRect { CGRect(x: r.minX, y: primaryH - r.maxY, width: r.width, height: r.height) }
func fromAX(_ r: CGRect, _ primaryH: CGFloat) -> CGRect { CGRect(x: r.minX, y: primaryH - r.maxY, width: r.width, height: r.height) }

func moveWindow(_ id: Any?, _ pos: String) {
  guard positions.contains(pos) else { fail(id, "bad position"); return }
  guard let app = NSWorkspace.shared.frontmostApplication else { fail(id, "no window"); return }
  let ax = AXUIElementCreateApplication(app.processIdentifier)
  var w: CFTypeRef?
  guard AXUIElementCopyAttributeValue(ax, kAXFocusedWindowAttribute as CFString, &w) == .success, let win = w else { fail(id, "no window"); return }
  let el = win as! AXUIElement
  var pv: CFTypeRef?, sv: CFTypeRef?
  var p = CGPoint.zero, s = CGSize.zero
  guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &pv) == .success,
        AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sv) == .success,
        AXValueGetValue(pv as! AXValue, .cgPoint, &p), AXValueGetValue(sv as! AXValue, .cgSize, &s) else { fail(id, "no window"); return }
  let screens = NSScreen.screens
  guard let primary = screens.first else { fail(id, "no screen"); return }
  let ph = primary.frame.height
  let cur = fromAX(CGRect(origin: p, size: s), ph) // window in screen (bottom-left) coordinates
  let mid = CGPoint(x: cur.midX, y: cur.midY)
  let idx = screens.firstIndex(where: { $0.frame.contains(mid) }) ?? 0
  let vf = screens[idx].visibleFrame
  var target: CGRect
  switch pos {
  case "left": target = CGRect(x: vf.minX, y: vf.minY, width: vf.width / 2, height: vf.height)
  case "right": target = CGRect(x: vf.midX, y: vf.minY, width: vf.width / 2, height: vf.height)
  case "top": target = CGRect(x: vf.minX, y: vf.midY, width: vf.width, height: vf.height / 2)
  case "bottom": target = CGRect(x: vf.minX, y: vf.minY, width: vf.width, height: vf.height / 2)
  case "center": target = CGRect(x: vf.midX - cur.width / 2, y: vf.midY - cur.height / 2, width: cur.width, height: cur.height)
  case "maximize": target = vf
  default: // next-display: same relative rect on the next screen
    guard screens.count > 1 else { fail(id, "one display"); return }
    let nvf = screens[(idx + 1) % screens.count].visibleFrame
    let rx = (cur.minX - vf.minX) / vf.width, ry = (cur.minY - vf.minY) / vf.height
    target = CGRect(x: nvf.minX + rx * nvf.width, y: nvf.minY + ry * nvf.height, width: cur.width / vf.width * nvf.width, height: cur.height / vf.height * nvf.height)
  }
  let t = toAX(target, ph)
  var np = t.origin, ns = t.size
  guard let pval = AXValueCreate(.cgPoint, &np), let sval = AXValueCreate(.cgSize, &ns) else { fail(id, "failed"); return }
  // Size, position, size again: a window that must shrink first (or grow after a screen change) lands right.
  let r1 = AXUIElementSetAttributeValue(el, kAXSizeAttribute as CFString, sval)
  let r2 = AXUIElementSetAttributeValue(el, kAXPositionAttribute as CFString, pval)
  _ = AXUIElementSetAttributeValue(el, kAXSizeAttribute as CFString, sval)
  r1 == .success || r2 == .success ? emit(id, ["ok": true]) : fail(id, "failed")
}

let keycodes: [String: Int] = ["play-pause": 16, "next": 17, "previous": 18, "volume-up": 0, "volume-down": 1, "mute": 7]

func mediaKey(_ id: Any?, _ key: String) {
  guard let code = keycodes[key] else { fail(id, "bad key"); return }
  for down in [true, false] {
    let data1 = (code << 16) | ((down ? 0xA : 0xB) << 8)
    let ev = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: NSEvent.ModifierFlags(rawValue: down ? 0xA00 : 0xB00),
                                timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: data1, data2: -1)
    ev?.cgEvent?.post(tap: .cghidEventTap)
  }
  emit(id, ["ok": true])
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

// The fn key as a held modifier. A global flagsChanged monitor sees only the flag, never which other key was pressed.
var fnMonitor: Any?
var fnDown = false
func watchFn(_ id: Any?, _ on: Bool) {
  if !on {
    if let m = fnMonitor { NSEvent.removeMonitor(m); fnMonitor = nil }
    fnDown = false
    return emit(id, ["ok": true])
  }
  if screenLocked() { return fail(id, "locked") }
  guard AXIsProcessTrusted() else { return fail(id, "accessibility") }
  if fnMonitor == nil {
    fnMonitor = NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged) { e in
      let down = e.modifierFlags.contains(.function)
      guard down != fnDown else { return }
      fnDown = down
      if down && screenLocked() { fnDown = false; return }
      emit(nil, ["event": "fn", "down": down])
    }
  }
  emit(id, ["ok": true])
}

var busy = false // a paste's clipboard restore is pending: EOF must wait for it
var eof = false
var capEl: AXUIElement?
var capPid: pid_t = 0

func handle(_ m: [String: Any]) {
  let id = m["id"]
  switch m["op"] as? String {
  case "capture":
    let opts = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
    guard AXIsProcessTrustedWithOptions(opts) else { return emit(id, ["ok": false, "why": "accessibility"]) }
    let el = focused()
    if secure(el) { return emit(id, ["ok": false, "why": "secure"]) }
    capEl = el
    capPid = el.map(pid) ?? 0
    emit(id, ["ok": true])
  case "copy":
    guard let raw = m["text"] as? String else { return emit(id, ["ok": false, "why": "unknown"]) }
    if secure(focused()) { return emit(id, ["did": "refused"]) }
    _ = write(clean(raw))
    emit(id, ["did": "copied", "why": "limit"])
  case "paste":
    guard let raw = m["text"] as? String else { return emit(id, ["ok": false, "why": "unknown"]) }
    let t = clean(raw)
    let cur = focused()
    // Checked again right before the paste event: password fields and a moved focus both refuse here.
    if secure(cur) { return emit(id, ["did": "refused"]) }
    guard let cur, let cap = capEl, CFEqual(cur, cap), pid(cur) == capPid else {
      _ = write(t)
      return emit(id, ["did": "copied", "why": "focus"])
    }
    guard keyIsV() else { _ = write(t); return emit(id, ["did": "copied", "why": "layout"]) }
    let snap = snapshot()
    let mine = write(t)
    busy = true
    pressV()
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(RESTORE_MS)) {
      if NSPasteboard.general.changeCount == mine { restore(snap) } // the owner copied something meanwhile: leave it alone
      emit(id, ["did": "pasted"])
      busy = false
      if eof { exit(0) }
    }
  case "trusted": emit(id, ["ok": true, "trusted": AXIsProcessTrusted()])
  case "apps": emit(id, ["ok": true, "apps": listApps()])
  case "fn":
    guard let on = m["on"] as? Bool else { return fail(id, "bad request") }
    watchFn(id, on)
  case "open", "window", "media":
    let op = m["op"] as! String
    // Validate first so a bad request is refused the same way whatever the machine state.
    var arg = ""
    if op == "window" {
      guard let p = m["position"] as? String, positions.contains(p) else { fail(id, "bad position"); return }
      arg = p
    } else if op == "media" {
      guard let k = m["key"] as? String, keycodes[k] != nil else { fail(id, "bad key"); return }
      arg = k
    } else {
      guard let b = m["bundleId"] as? String, b.range(of: "^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$", options: .regularExpression) != nil else { fail(id, "bad bundle id"); return }
      arg = b
    }
    if screenLocked() { fail(id, "locked"); return }
    if op != "open" && !AXIsProcessTrusted() { fail(id, "accessibility"); return }
    if op == "open" { openApp(id, arg) } else if op == "window" { moveWindow(id, arg) } else { mediaKey(id, arg) }
  default:
    // Always reply, so the positional client stays aligned.
    emit(id, ["ok": false, "error": "unknown op", "why": "unknown"])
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
// NSScreen/NSWorkspace callbacks (window, open) need a running main loop, not dispatchMain.
NSApplication.shared.setActivationPolicy(.prohibited)
RunLoop.main.run()
