// boathouse-snap: SnapShots helper (macOS).
//   boathouse-snap windows               -> JSON array of on-screen app windows, front to back
//   boathouse-snap text <pid> <windowId> -> the window's accessibility text, one line per element, never a secure (password) field (exit 3 = no Accessibility)
import Cocoa
import ApplicationServices

@_silgen_name("_AXUIElementGetWindow") func axWindowId(_ e: AXUIElement, _ out: UnsafeMutablePointer<CGWindowID>) -> AXError

let MAX_NODES = 10_000, MAX_CHARS = 32_000

func windows() {
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  let list = (CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]]) ?? []
  var out: [[String: Any]] = []
  for w in list {
    guard (w[kCGWindowLayer as String] as? Int) == 0,
          let id = w[kCGWindowNumber as String] as? Int, let pid = w[kCGWindowOwnerPID as String] as? Int,
          let b = w[kCGWindowBounds as String] as? [String: Any],
          let width = b["Width"] as? Double, let height = b["Height"] as? Double, width >= 60, height >= 40,
          (w[kCGWindowAlpha as String] as? Double ?? 1) > 0 else { continue }
    let app = NSRunningApplication(processIdentifier: pid_t(pid))
    out.append([
      "id": id, "pid": pid, "app": (w[kCGWindowOwnerName as String] as? String) ?? "",
      "title": (w[kCGWindowName as String] as? String) ?? "", "bundlePath": app?.bundleURL?.path ?? "",
      "x": b["X"] as? Double ?? 0, "y": b["Y"] as? Double ?? 0, "w": width, "h": height,
    ])
  }
  let data = try! JSONSerialization.data(withJSONObject: out)
  print(String(data: data, encoding: .utf8)!)
}

func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}

func text(pid: pid_t, windowId: CGWindowID) {
  guard AXIsProcessTrusted() else { FileHandle.standardError.write("ERR accessibility\n".data(using: .utf8)!); exit(3) }
  let app = AXUIElementCreateApplication(pid)
  AXUIElementSetMessagingTimeout(app, 1.0)
  let wins = (attr(app, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
  var target: AXUIElement? = nil
  for w in wins { var id: CGWindowID = 0; if axWindowId(w, &id) == .success && id == windowId { target = w; break } }
  guard let root = target ?? wins.first else { exit(0) }
  var nodes = 0, chars = 0
  func walk(_ e: AXUIElement, _ depth: Int) {
    if nodes >= MAX_NODES || chars >= MAX_CHARS { return }
    nodes += 1
    // A password field's text is never read, and nothing under it is walked. Native secure fields have the AXSecureTextField subrole; other toolkits say it in the role or its description.
    let kind = [kAXRoleAttribute, kAXSubroleAttribute, kAXRoleDescriptionAttribute].compactMap { attr(e, $0 as String) as? String }.joined(separator: " ").lowercased()
    if kind.contains("securetext") || kind.contains("secure text") || kind.contains("password") { return }
    let role = (attr(e, kAXRoleAttribute as String) as? String ?? "").replacingOccurrences(of: "AX", with: "")
    var parts: [String] = []
    for a in [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute] {
      if let s = attr(e, a as String) as? String, !s.isEmpty, !parts.contains(s) { parts.append(s) }
    }
    if !parts.isEmpty {
      let line = String(repeating: " ", count: min(depth, 12)) + role + ": " + parts.joined(separator: " | ").replacingOccurrences(of: "\n", with: " ")
      print(line); chars += line.count + 1
    }
    for c in (attr(e, kAXChildrenAttribute as String) as? [AXUIElement]) ?? [] { walk(c, depth + 1) }
  }
  walk(root, 0)
}

let a = CommandLine.arguments
if a.count >= 2 && a[1] == "windows" { windows() }
else if a.count >= 4 && a[1] == "text", let p = Int32(a[2]), let w = UInt32(a[3]) { text(pid: p, windowId: w) }
else { FileHandle.standardError.write("usage: boathouse-snap windows | text <pid> <windowId>\n".data(using: .utf8)!); exit(2) }
