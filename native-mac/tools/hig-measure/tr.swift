import AppKit
let s = "The quick brown fox jumps over the lazy dog 0123456789"
for sz in [10,11,12,13,15,17,22,26] { let f = NSFont.systemFont(ofSize: CGFloat(sz)); let w = (s as NSString).size(withAttributes:[.font:f]).width; print("\(sz) \(w)") }
