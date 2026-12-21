import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
func p(_ s: String){ print(s); fflush(stdout) }
func metrics(_ w: NSWindow, _ n: String) {
  let f = w.frame; let cl = w.contentLayoutRect; let cv = w.contentView!.frame
  p("[\(n)] frame=\(f.size) contentView=\(cv.size) contentLayoutRect=\(cl) -> titlebar+toolbar height (frame-contentLayout)=\(f.height - cl.height) frameForContent titlebar=\(NSWindow.frameRect(forContentRect: NSRect(x:0,y:0,width:100,height:100), styleMask: w.styleMask).height-100)")
  for (nm,t) in [("close",NSWindow.ButtonType.closeButton),("mini",.miniaturizeButton),("zoom",.zoomButton)] {
    if let b = w.standardWindowButton(t), let sv = b.superview { 
      let r = b.convert(b.bounds, to: nil)
      let fr = b.frame
      p("   \(nm) button frame in superview=\(fr) superviewH=\(sv.frame.height) origin top-left in window coords: x=\(r.minX) yFromTop=\(f.height - r.maxY) size=\(r.size)")
    }
  }
}
let st: NSWindow.StyleMask = [.titled,.closable,.miniaturizable,.resizable]
let w1 = NSWindow(contentRect: NSRect(x:200,y:300,width:600,height:400), styleMask: st, backing:.buffered, defer:false); w1.title="Plain"; w1.makeKeyAndOrderFront(nil)
metrics(w1,"titled no toolbar")
let w2 = NSWindow(contentRect: NSRect(x:300,y:300,width:600,height:400), styleMask: st, backing:.buffered, defer:false)
let tb = NSToolbar(identifier:"t"); w2.toolbar = tb; w2.title="Toolbar"; w2.makeKeyAndOrderFront(nil)
metrics(w2,"unified toolbar (default style)")
for (nm,sty) in [("expanded",NSWindow.ToolbarStyle.expanded),("preference",.preference),("automatic",.automatic),("unified",.unified),("unifiedCompact",.unifiedCompact)] {
  w2.toolbarStyle = sty; w2.subtitle = nm=="unified" ? "Subtitle": ""; RunLoop.current.run(until: Date().addingTimeInterval(0.2)); metrics(w2,"toolbarStyle=\(nm)")
}
let w3 = NSWindow(contentRect: NSRect(x:400,y:300,width:600,height:400), styleMask: st.union(.fullSizeContentView), backing:.buffered, defer:false); w3.titlebarAppearsTransparent=true; w3.titleVisibility = .hidden; w3.makeKeyAndOrderFront(nil)
metrics(w3,"fullSizeContent, hidden title")
// split view sidebar
let vc = NSSplitViewController()
let a = NSViewController(); a.view = NSView(frame:NSRect(x:0,y:0,width:200,height:300))
let b = NSViewController(); b.view = NSView(frame:NSRect(x:0,y:0,width:300,height:300))
let c = NSViewController(); c.view = NSView(frame:NSRect(x:0,y:0,width:200,height:300))
let si = NSSplitViewItem(sidebarWithViewController: a); let ci = NSSplitViewItem(contentListWithViewController: b); let ii = NSSplitViewItem(inspectorWithViewController: c)
p("sidebar item min=\(si.minimumThickness) max=\(si.maximumThickness) canCollapse=\(si.canCollapse) behavior=\(si.behavior.rawValue)")
p("contentList item min=\(ci.minimumThickness) max=\(ci.maximumThickness)")
p("inspector item min=\(ii.minimumThickness) max=\(ii.maximumThickness) behavior=\(ii.behavior.rawValue)")
vc.addSplitViewItem(si); vc.addSplitViewItem(ci); vc.addSplitViewItem(ii)
let w4 = NSWindow(contentViewController: vc); w4.setContentSize(NSSize(width:900,height:500)); w4.toolbar = NSToolbar(identifier:"x"); w4.makeKeyAndOrderFront(nil)
RunLoop.current.run(until: Date().addingTimeInterval(0.3))
p("split dividerThickness=\(vc.splitView.dividerThickness) style=\(vc.splitView.dividerStyle.rawValue) sidebar width=\(a.view.frame.width) content=\(b.view.frame.width) inspector=\(c.view.frame.width)")
metrics(w4,"split window w/ toolbar")
// table row heights
for (n,rs) in [("small",NSTableView.RowSizeStyle.small),("medium",.medium),("large",.large),("default",.default)] {
  let t = NSTableView(); t.style = .sourceList; t.rowSizeStyle = rs
  let col = NSTableColumn(identifier:.init("c")); t.addTableColumn(col)
  p("sourceList rowSizeStyle=\(n) rowHeight=\(t.rowHeight) effective=\(t.effectiveRowSizeStyle.rawValue)")
}
for (n,sty) in [("automatic",NSTableView.Style.automatic),("fullWidth",.fullWidth),("inset",.inset),("plain",.plain)] { let t = NSTableView(); t.style = sty; t.addTableColumn(NSTableColumn(identifier:.init("c"))); p("tableview style \(n) rowHeight=\(t.rowHeight) intercell=\(t.intercellSpacing)") }
let ov = NSOutlineView(); ov.style = .sourceList; p("outline sourceList indentation=\(ov.indentationPerLevel) rowHeight=\(ov.rowHeight)")
// menu
let m = NSMenu(); for t in ["Item One","Item Two"] { m.addItem(withTitle:t, action:nil, keyEquivalent:"") }
m.addItem(.separator()); m.addItem(withTitle:"Three", action:nil, keyEquivalent:"")
p("menu size 3 items+sep = \(m.size) ; menuBarHeight=\(NSMenu.menuBarVisible() ? app.mainMenu?.menuBarHeight ?? -1 : -2) statusBar thickness=\(NSStatusBar.system.thickness)")
let m1 = NSMenu(); m1.addItem(withTitle:"Item One", action:nil, keyEquivalent:""); p("menu size 1 item = \(m1.size)")
let m2 = NSMenu(); m2.addItem(withTitle:"Item One", action:nil, keyEquivalent:""); m2.addItem(withTitle:"Item Two", action:nil, keyEquivalent:""); p("menu size 2 items = \(m2.size)")
let m3 = NSMenu(); m3.addItem(withTitle:"Item One", action:nil, keyEquivalent:""); m3.addItem(.separator()); p("menu 1 item+sep = \(m3.size)")
let mi = NSMenu(); let it = mi.addItem(withTitle:"With icon", action:nil, keyEquivalent:"k"); it.image = NSImage(systemSymbolName:"star", accessibilityDescription:nil); p("menu 1 icon item = \(mi.size)")
p("scroller: legacy width=\(NSScroller.scrollerWidth(for:.regular, scrollerStyle:.legacy)) overlay=\(NSScroller.scrollerWidth(for:.regular, scrollerStyle:.overlay)) small legacy=\(NSScroller.scrollerWidth(for:.small, scrollerStyle:.legacy))")
p("focusRing: NSFocusRingType default=\(NSView().focusRingType.rawValue) maskBounds?")
p("toolbar items: NSToolbarItem minSize default; NSToolbar sizeMode")
p("windows ids:"); for w in [w1,w2,w3,w4] { p("  \(w.windowNumber) \(w.title)") }
// capture w1 for corner radius
RunLoop.current.run(until: Date().addingTimeInterval(0.8))
for (i,w) in [w1,w2,w4].enumerated() { let p2 = Process(); p2.launchPath="/usr/sbin/screencapture"; p2.arguments=["-x","-o","-l","\(w.windowNumber)","/private/tmp/claude-501/s/466517303421/scratchpad/m/win\(i).png"]; try? p2.run(); p2.waitUntilExit(); p("screencapture \(i) status=\(p2.terminationStatus)") }
