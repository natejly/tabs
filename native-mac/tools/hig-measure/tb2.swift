import AppKit
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
func p(_ s:String){print(s);fflush(stdout)}
final class D: NSObject, NSToolbarDelegate {
  func toolbarAllowedItemIdentifiers(_ t: NSToolbar) -> [NSToolbarItem.Identifier] { [.init("a"),.init("b"),.init("s"),.flexibleSpace,.sidebarTrackingSeparator, .toggleSidebar] }
  func toolbarDefaultItemIdentifiers(_ t: NSToolbar) -> [NSToolbarItem.Identifier] { [.toggleSidebar,.sidebarTrackingSeparator,.init("a"),.init("b"),.flexibleSpace,.init("s")] }
  func toolbar(_ t: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar f: Bool) -> NSToolbarItem? {
    switch id.rawValue {
    case "a","b": let i = NSToolbarItem(itemIdentifier:id); i.image = NSImage(systemSymbolName:"square.and.pencil", accessibilityDescription:nil); i.label = id.rawValue; return i
    case "s": return NSSearchToolbarItem(itemIdentifier:id)
    default: return nil }
  }
}
let d = D()
let vc = NSSplitViewController()
let a = NSViewController(); a.view = NSView(frame:NSRect(x:0,y:0,width:220,height:300))
let b = NSViewController(); b.view = NSView(frame:NSRect(x:0,y:0,width:500,height:300))
vc.addSplitViewItem(NSSplitViewItem(sidebarWithViewController:a)); vc.addSplitViewItem(NSSplitViewItem(contentListWithViewController:b))
let w = NSWindow(contentViewController: vc); w.setContentSize(NSSize(width:800,height:400)); w.title="Title"; w.subtitle=""
let tb = NSToolbar(identifier:"main"); tb.delegate = d; tb.displayMode = .iconOnly; w.toolbar = tb; w.makeKeyAndOrderFront(nil)
RunLoop.current.run(until: Date().addingTimeInterval(1.0))
func dump(_ v: NSView, _ depth: Int) {
  let cn = String(describing: type(of: v))
  if depth < 9 && (cn.contains("Toolbar") || cn.contains("Button") || cn.contains("Search") || cn.contains("Item") || cn.contains("Title") || cn.contains("TextField") || cn.contains("Label")) { let r = v.convert(v.bounds, to: nil); p(String(repeating:"  ", count: depth) + "\(cn) frame in window x=\(r.minX) yFromTop=\(w.frame.height - r.maxY) size=\(r.size.width)x\(r.size.height)") }
  for s in v.subviews { dump(s, depth+1) }
}
if let sup = w.contentView?.superview { dump(sup, 0) }
p("window frame \(w.frame) contentLayoutRect \(w.contentLayoutRect)")
p("sidebar width \(a.view.frame.width)")
for t in [NSWindow.ToolbarStyle.unifiedCompact, .expanded] { w.toolbarStyle = t; RunLoop.current.run(until: Date().addingTimeInterval(0.4)); p("style \(t.rawValue) frame-contentLayout = \(w.frame.height - w.contentLayoutRect.height)"); if let sup = w.contentView?.superview { dump(sup,0) } }
