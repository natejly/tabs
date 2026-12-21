import AppKit
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
func p(_ s:String){print(s);fflush(stdout)}
let a = NSAlert(); a.messageText = "Delete this item?"; a.informativeText = "This can't be undone."; a.addButton(withTitle:"Delete"); a.addButton(withTitle:"Cancel")
a.layout()
let w = a.window
p("alert window frame \(w.frame.size) styleMask=\(w.styleMask.rawValue)")
func dump(_ v: NSView,_ d:Int){ let cn = String(describing: type(of: v)); if d<8 { let r=v.convert(v.bounds,to:nil); p(String(repeating:"  ",count:d)+"\(cn) x=\(r.minX) yTop=\(w.frame.height-r.maxY) \(r.width)x\(r.height)" + ((v as? NSTextField).map{" font=\($0.font?.pointSize ?? 0) \($0.font?.fontName ?? "")"} ?? "")) }; for s in v.subviews { dump(s,d+1) } }
if let cv = w.contentView { dump(cv,0) }
let pop = NSPopover(); p("popover default behavior \(pop.behavior.rawValue)")
