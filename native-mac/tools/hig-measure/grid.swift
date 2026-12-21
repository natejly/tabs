import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let dark = CommandLine.arguments.contains("dark")
let w = NSWindow(contentRect: NSRect(x:100,y:100,width:560,height:420), styleMask:[.titled,.closable], backing:.buffered, defer:false)
w.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
let v = w.contentView!
let sizes: [NSControl.ControlSize] = [.mini,.small,.regular,.large,.extraLarge]
var y: CGFloat = 380
var focusField: NSTextField!
for s in sizes {
  var x: CGFloat = 10
  func place(_ c: NSControl, _ wdt: CGFloat? = nil) { c.controlSize = s; c.sizeToFit(); var f = c.frame; if let wdt { f.size.width = wdt }; f.origin = NSPoint(x:x,y:y - f.height); c.frame = f; v.addSubview(c); x += f.width + 8 }
  let b = NSButton(title:"Button", target:nil, action:nil); b.bezelStyle = .push; place(b)
  let d = NSButton(title:"Default", target:nil, action:nil); d.bezelStyle = .push; d.keyEquivalent = "\r"; place(d)
  let r = NSButton(title:"Delete", target:nil, action:nil); r.bezelStyle = .push; if #available(macOS 26,*){ r.hasDestructiveAction = true }; place(r)
  let t = NSTextField(string:"Field"); t.isBezeled = true; t.isEditable = true; place(t, 70); if s == .regular { focusField = t }
  let sf = NSSearchField(string:""); sf.placeholderString = "Search"; place(sf, 90)
  let pu = NSPopUpButton(frame:.zero, pullsDown:false); pu.addItems(withTitles:["Popup"]); place(pu)
  let sg = NSSegmentedControl(labels:["A","B","C"], trackingMode:.selectOne, target:nil, action:nil); sg.selectedSegment = 0; place(sg)
  let sw = NSSwitch(); sw.state = .on; place(sw)
  let cb = NSButton(checkboxWithTitle:"", target:nil, action:nil); cb.state = .on; place(cb)
  y -= 56
}
w.makeKeyAndOrderFront(nil); app.activate(ignoringOtherApps: true)
w.makeFirstResponder(focusField)
RunLoop.current.run(until: Date().addingTimeInterval(1.2))
let p2 = Process(); p2.launchPath="/usr/sbin/screencapture"; p2.arguments=["-x","-o","-l","\(w.windowNumber)","/private/tmp/claude-501/s/466517303421/scratchpad/m/grid-\(dark ? "dark" : "light").png"]; try? p2.run(); p2.waitUntilExit()
