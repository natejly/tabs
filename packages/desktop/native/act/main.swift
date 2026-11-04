// boathouse-act: a fixed set of Mac actions for instant voice commands. Spawned only by the desktop main process.
// Enumerated operations only: no shell, no script, no arbitrary key combos. Every field is validated here again.
// It is a separate binary so boathouse-ptt stays listen-only; only this one needs Accessibility.
// stdin: one JSON object per line, {"id":n,"op":…}. stdout: one JSON line per request, echoing "id". Exits on stdin EOF.
//   trusted                 -> {"ok":true,"trusted":bool}           (no prompt)
//   apps                    -> {"ok":true,"apps":[{name,bundleId}]} (read only)
//   open{bundleId}          -> launch an installed app by bundle id (never a path or URL)
//   window{position}        -> left|right|top|bottom|center|maximize|next-display on the focused window
//   media{key}              -> play-pause|next|previous|volume-up|volume-down|mute
// open, window and media refuse with "locked" while the screen is locked; window and media need Accessibility.
import Foundation
import AppKit
import ApplicationServices

let out = FileHandle.standardOutput
func reply(_ id: Any?, _ o: [String: Any]) {
  var m = o
  if let id { m["id"] = id }
  guard let d = try? JSONSerialization.data(withJSONObject: m) else { return }
  out.write(d); out.write("\n".data(using: .utf8)!)
}
func fail(_ id: Any?, _ e: String) { reply(id, ["ok": false, "error": e]) }

func screenLocked() -> Bool {
  guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
  return (d["CGSSessionScreenIsLocked"] as? Bool) == true || (d["CGSSessionScreenIsLocked"] as? Int) == 1
}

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
    DispatchQueue.main.async { err == nil ? reply(id, ["ok": true]) : fail(id, "open failed") }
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
  r1 == .success || r2 == .success ? reply(id, ["ok": true]) : fail(id, "failed")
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
  reply(id, ["ok": true])
}

func handle(_ line: String) {
  guard let data = line.data(using: .utf8), let m = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
  let id = m["id"]
  guard let op = m["op"] as? String else { fail(id, "unknown op"); return }
  switch op {
  case "trusted": reply(id, ["ok": true, "trusted": AXIsProcessTrusted()])
  case "apps": reply(id, ["ok": true, "apps": listApps()])
  case "open", "window", "media":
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
  default: fail(id, "unknown op")
  }
}

let input = FileHandle.standardInput
DispatchQueue.global().async {
  var buf = Data()
  while true {
    let chunk = input.availableData
    if chunk.isEmpty { DispatchQueue.main.async { exit(0) } } // queued after any pending requests
    if chunk.isEmpty { return }
    buf.append(chunk)
    while let nl = buf.firstIndex(of: 10) {
      let line = String(decoding: buf[buf.startIndex..<nl], as: UTF8.self)
      buf.removeSubrange(buf.startIndex...nl)
      DispatchQueue.main.async { handle(line) }
    }
  }
}
NSApplication.shared.setActivationPolicy(.prohibited)
RunLoop.main.run()
