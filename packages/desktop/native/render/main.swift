// Headless sandboxed page renderer: HTML on stdin -> PNG. No network, no profile, no file access.
// Usage: boathouse-render --width 640 --height 480 --out file.png [--wait 400]
import AppKit
import WebKit

var width = 640.0, height = 480.0, wait = 400.0, out = ""
var it = CommandLine.arguments.dropFirst().makeIterator()
while let a = it.next() {
  switch a {
  case "--width": width = Double(it.next() ?? "") ?? width
  case "--height": height = Double(it.next() ?? "") ?? height
  case "--wait": wait = Double(it.next() ?? "") ?? wait
  case "--out": out = it.next() ?? ""
  default: break
  }
}
width = min(max(width, 64), 2000); height = min(max(height, 64), 2000); wait = min(max(wait, 0), 5000)
guard !out.isEmpty else { FileHandle.standardError.write("missing --out\n".data(using: .utf8)!); exit(2) }
let html = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""

// Block every load except about:/data:/blob:.
let rules = """
[{"trigger":{"url-filter":".*"},"action":{"type":"block"}},
 {"trigger":{"url-filter":"^data:"},"action":{"type":"ignore-previous-rules"}},
 {"trigger":{"url-filter":"^blob:"},"action":{"type":"ignore-previous-rules"}},
 {"trigger":{"url-filter":"^about:"},"action":{"type":"ignore-previous-rules"}}]
"""

var nav: Nav!
var keep: (WKWebView, NSWindow)?
final class Nav: NSObject, WKNavigationDelegate {
  var loaded = false, done: (() -> Void)?
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    // Only the initial about:blank load; links, redirects, window.location all cancel.
    if !loaded, a.targetFrame?.isMainFrame ?? false, a.request.url?.absoluteString == "about:blank" { decisionHandler(.allow) } else { decisionHandler(.cancel) }
  }
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { if !loaded { loaded = true; done?() } }
  func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { exit(3) }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
DispatchQueue.main.asyncAfter(deadline: .now() + 8) { exit(4) } // hard timeout

WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "bh-block", encodedContentRuleList: rules) { list, err in
  guard let list = list else { FileHandle.standardError.write("rules: \(String(describing: err))\n".data(using: .utf8)!); exit(5) }
  let cfg = WKWebViewConfiguration()
  cfg.websiteDataStore = .nonPersistent()
  cfg.userContentController.add(list)
  cfg.defaultWebpagePreferences.allowsContentJavaScript = true
  cfg.suppressesIncrementalRendering = false
  let frame = NSRect(x: 0, y: 0, width: width, height: height)
  let view = WKWebView(frame: frame, configuration: cfg)
  let win = NSWindow(contentRect: NSRect(x: -10000, y: -10000, width: width, height: height), styleMask: [.borderless], backing: .buffered, defer: false)
  win.contentView = view
  win.orderBack(nil)
  keep = (view, win)
  nav = Nav()
  view.navigationDelegate = nav
  nav.done = {
    DispatchQueue.main.asyncAfter(deadline: .now() + wait / 1000) {
      let sc = WKSnapshotConfiguration()
      sc.rect = frame
      sc.snapshotWidth = NSNumber(value: width / Double(NSScreen.main?.backingScaleFactor ?? 1)) // output PNG is exactly --width px
      view.takeSnapshot(with: sc) { img, _ in
        guard let img = img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
              let png = rep.representation(using: .png, properties: [:]) else { exit(6) }
        do { try png.write(to: URL(fileURLWithPath: out)) } catch { exit(7) }
        exit(0)
      }
    }
  }
  view.loadHTMLString(html, baseURL: URL(string: "about:blank"))
}
app.run()
