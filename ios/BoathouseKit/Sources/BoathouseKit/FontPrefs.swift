import Foundation

/// The desktop font settings (`fontFamily`, `monoFont`, `textSize`) as the phone applies them: a SwiftUI font design plus an optional installed family.
public enum FontDesign: String, Sendable { case standard, rounded, serif, monospaced }

public struct FontChoice: Equatable, Sendable {
    public var design: FontDesign
    /// Family to use when installed on the phone; nil = just the design.
    public var custom: String?
}

public enum FontPrefs {
    /// Bundled web fonts (Inter, Plex, ...) are not on the phone, so they fall back to the closest design.
    public static func choice(_ id: String?) -> FontChoice {
        switch id ?? "system" {
        case "rounded": return FontChoice(design: .rounded, custom: nil)
        case "serif": return FontChoice(design: .serif, custom: nil)
        case "mono": return FontChoice(design: .monospaced, custom: nil)
        case "inter": return FontChoice(design: .standard, custom: "Inter")
        case "plex": return FontChoice(design: .standard, custom: "IBM Plex Sans")
        case "atkinson": return FontChoice(design: .standard, custom: "Atkinson Hyperlegible")
        case "quattro": return FontChoice(design: .standard, custom: "iA Writer Quattro S")
        case let s where s.hasPrefix("local:"): return FontChoice(design: .standard, custom: String(s.dropFirst(6)))
        default: return FontChoice(design: .standard, custom: nil)
        }
    }

    /// Steps from the default (.large) Dynamic Type size, one per desktop px, clamped to xSmall...xxxLarge.
    public static func typeStep(_ textSize: Double?) -> Int { max(-3, min(3, Int((textSize ?? 0).rounded()))) }
}
