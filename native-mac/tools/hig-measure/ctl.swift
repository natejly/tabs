import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let sizes: [(String,NSControl.ControlSize)] = [("mini",.mini),("small",.small),("regular/medium",.regular),("large",.large),("extraLarge",.extraLarge)]
func p(_ s: String){ print(s) }
p("== fonts")
for (n,s) in sizes { p("systemFontSize(for:\(n)) = \(NSFont.systemFontSize(for: s))") }
p("systemFontSize \(NSFont.systemFontSize) small \(NSFont.smallSystemFontSize) label \(NSFont.labelFontSize)")
for (n,f) in [("systemFont13",NSFont.systemFont(ofSize:13)),("menuFont",NSFont.menuFont(ofSize:0)),("menuBarFont",NSFont.menuBarFont(ofSize:0)),("messageFont",NSFont.messageFont(ofSize:0)),("titleBarFont",NSFont.titleBarFont(ofSize:0)),("toolTipsFont",NSFont.toolTipsFont(ofSize:0)),("paletteFont",NSFont.paletteFont(ofSize:0)),("labelFont",NSFont.labelFont(ofSize:0)),("controlContentFont",NSFont.controlContentFont(ofSize:0)),("userFont",NSFont.userFont(ofSize:0)!),("userFixedPitch",NSFont.userFixedPitchFont(ofSize:0)!),("monoSystem13",NSFont.monospacedSystemFont(ofSize:13,weight:.regular)),("boldSystem",NSFont.boldSystemFont(ofSize:0))] {
  p("\(n): \(f.fontName) size=\(f.pointSize) asc=\(f.ascender) desc=\(f.descender) lead=\(f.leading) lineH=\(f.ascender - f.descender + f.leading)")
}
for st in [NSFont.TextStyle.largeTitle,.title1,.title2,.title3,.headline,.subheadline,.body,.callout,.footnote,.caption1,.caption2] {
  let f = NSFont.preferredFont(forTextStyle: st)
  p("preferredFont \(st.rawValue): \(f.fontName) \(f.pointSize) lineH=\(f.ascender - f.descender + f.leading)")
}
p("== controls (frame height from fittingSize / intrinsic; alignment height)")
// NM-066: drawn size = the bounding box of non-transparent pixels after cacheDisplay (2x backing), in points; fitting/alignRect stay as before
func drawn(_ v: NSView) -> String {
  var fs = v.fittingSize; if fs.width < 1 { fs.width = 80 }; if fs.height < 1 { return "drawn=n/a" }
  let pad: CGFloat = 8; v.frame = NSRect(x: pad, y: pad, width: fs.width, height: fs.height)
  let host = NSView(frame: NSRect(x: 0, y: 0, width: fs.width + 2 * pad, height: fs.height + 2 * pad)); host.addSubview(v)
  guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return "drawn=n/a" }
  host.cacheDisplay(in: host.bounds, to: rep)
  var minX = rep.pixelsWide, minY = rep.pixelsHigh, maxX = -1, maxY = -1
  for y in 0..<rep.pixelsHigh { for x in 0..<rep.pixelsWide { if let c = rep.colorAt(x: x, y: y), c.alphaComponent > 0.05 { minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y) } } }
  v.removeFromSuperview()
  if maxX < 0 { return "drawn=empty" }
  let sx = CGFloat(rep.pixelsWide) / host.bounds.width, sy = CGFloat(rep.pixelsHigh) / host.bounds.height
  return "drawn=\(CGFloat(maxX - minX + 1) / sx)x\(CGFloat(maxY - minY + 1) / sy)"
}
func rep(_ name:String,_ v: NSView,_ n:String){ v.layoutSubtreeIfNeeded(); let fs=v.fittingSize; let ar = v.alignmentRect(forFrame: NSRect(origin:.zero,size:fs)); p("\(name) [\(n)] fitting=\(fs.width)x\(fs.height) alignRect h=\(ar.height) intrinsic=\(v.intrinsicContentSize) \(drawn(v))") }
for (n,s) in sizes {
  let b = NSButton(title:"Button", target:nil, action:nil); b.bezelStyle = .push; b.controlSize = s; b.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("push",b,n)
  let b2 = NSButton(title:"Button", target:nil, action:nil); b2.bezelStyle = .push; b2.controlSize = s; b2.keyEquivalent="\r"; b2.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("push default",b2,n)
  let g = NSButton(title:"Button", target:nil, action:nil); if #available(macOS 26.0,*){ g.bezelStyle = .glass }; g.controlSize = s; g.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("glass",g,n)
  let r = NSButton(title:"Button", target:nil, action:nil); r.bezelStyle = .rounded; r.controlSize = s; rep("rounded",r,n)
  let c = NSButton(checkboxWithTitle:"Check", target:nil, action:nil); c.controlSize = s; c.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("checkbox",c,n)
  let ra = NSButton(radioButtonWithTitle:"Radio", target:nil, action:nil); ra.controlSize = s; ra.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("radio",ra,n)
  let sw = NSSwitch(); sw.controlSize = s; rep("switch",sw,n)
  let tf = NSTextField(string:"Text"); tf.isEditable=true; tf.isBezeled=true; tf.controlSize = s; tf.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("textfield",tf,n)
  let sf = NSSearchField(string:""); sf.controlSize = s; sf.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("searchfield",sf,n)
  let pu = NSPopUpButton(frame:.zero, pullsDown:false); pu.addItems(withTitles:["One","Two"]); pu.controlSize = s; pu.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("popup",pu,n)
  let pd = NSPopUpButton(frame:.zero, pullsDown:true); pd.addItems(withTitles:["Action","Two"]); pd.controlSize = s; pd.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("pulldown",pd,n)
  let sg = NSSegmentedControl(labels:["One","Two","Three"], trackingMode:.selectOne, target:nil, action:nil); sg.controlSize = s; sg.font = NSFont.systemFont(ofSize: NSFont.systemFontSize(for:s)); rep("segmented",sg,n)
  let sl = NSSlider(value:50,minValue:0,maxValue:100,target:nil,action:nil); sl.controlSize = s; rep("slider",sl,n)
  let st = NSStepper(); st.controlSize = s; rep("stepper",st,n)
  let pi = NSProgressIndicator(); pi.style = .bar; pi.isIndeterminate = false; pi.controlSize = s; rep("progress bar",pi,n)
  let sp = NSProgressIndicator(); sp.style = .spinning; sp.controlSize = s; rep("spinner",sp,n)
  let cb = NSComboBox(); cb.controlSize = s; rep("combo",cb,n)
}
p("== cells")
for (n,s) in sizes { let c = NSButtonCell(textCell:"B"); c.bezelStyle = .push; c.controlSize = s; p("buttonCell \(n) cellSize=\(c.cellSize)") }
