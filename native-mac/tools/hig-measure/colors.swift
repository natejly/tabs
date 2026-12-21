import AppKit
let app = NSApplication.shared
func hex(_ c: NSColor, _ ap: NSAppearance) -> String {
  var s = "?"
  ap.performAsCurrentDrawingAppearance {
    guard let r = c.usingColorSpace(.sRGB) else { s = "n/a"; return }
    let f = { (v: CGFloat) in Int((v*255).rounded()) }
    s = String(format:"#%02X%02X%02X a=%.3f", f(r.redComponent), f(r.greenComponent), f(r.blueComponent), r.alphaComponent)
  }
  return s
}
let aps: [(String, NSAppearance.Name)] = [("light",.aqua),("dark",.darkAqua),("light+IC",.accessibilityHighContrastAqua),("dark+IC",.accessibilityHighContrastDarkAqua)]
let colors: [(String, NSColor)] = [
("labelColor",.labelColor),("secondaryLabelColor",.secondaryLabelColor),("tertiaryLabelColor",.tertiaryLabelColor),("quaternaryLabelColor",.quaternaryLabelColor),("placeholderTextColor",.placeholderTextColor),("disabledControlTextColor",.disabledControlTextColor),("controlTextColor",.controlTextColor),("textColor",.textColor),("selectedTextColor",.selectedTextColor),("selectedControlTextColor",.selectedControlTextColor),("alternateSelectedControlTextColor",.alternateSelectedControlTextColor),("selectedMenuItemTextColor",.selectedMenuItemTextColor),("headerTextColor",.headerTextColor),("linkColor",.linkColor),("windowFrameTextColor",.windowFrameTextColor),
("separatorColor",.separatorColor),("gridColor",.gridColor),("shadowColor",.shadowColor),("highlightColor",.highlightColor),("findHighlightColor",.findHighlightColor),("keyboardFocusIndicatorColor",.keyboardFocusIndicatorColor),
("windowBackgroundColor",.windowBackgroundColor),("underPageBackgroundColor",.underPageBackgroundColor),("controlBackgroundColor",.controlBackgroundColor),("textBackgroundColor",.textBackgroundColor),("controlColor",.controlColor),("selectedControlColor",.selectedControlColor),("selectedContentBackgroundColor",.selectedContentBackgroundColor),("unemphasizedSelectedContentBackgroundColor",.unemphasizedSelectedContentBackgroundColor),("selectedTextBackgroundColor",.selectedTextBackgroundColor),("unemphasizedSelectedTextBackgroundColor",.unemphasizedSelectedTextBackgroundColor),("unemphasizedSelectedTextColor",.unemphasizedSelectedTextColor),("controlAccentColor",.controlAccentColor),
("fill",.systemFill),("secondaryFill",.secondarySystemFill),("tertiaryFill",.tertiarySystemFill),("quaternaryFill",.quaternarySystemFill),("quinaryFill",.quinarySystemFill),
("systemRed",.systemRed),("systemOrange",.systemOrange),("systemYellow",.systemYellow),("systemGreen",.systemGreen),("systemMint",.systemMint),("systemTeal",.systemTeal),("systemCyan",.systemCyan),("systemBlue",.systemBlue),("systemIndigo",.systemIndigo),("systemPurple",.systemPurple),("systemPink",.systemPink),("systemBrown",.systemBrown),("systemGray",.systemGray)]
for (n,c) in colors {
  var line = n
  for (an,a) in aps { line += " | \(an) " + hex(c, NSAppearance(named:a)!) }
  print(line)
}
print("--- ACCENT PARAM", CommandLine.arguments.dropFirst())
