import Foundation

/// Theme/accent as the server stores them (`dark` or `light`; `default` or an accent id). Only those two themes exist; anything else falls back to dark.
public enum ThemeSync {
    public static let fallback = "dark"
    public static func local(theme server: String?) -> String {
        guard let s = server, let t = ThemeCatalog.theme(s) else { return fallback }
        return t.id
    }
    public static func server(theme local: String) -> String { ThemeCatalog.theme(local)?.id ?? fallback }
    public static func local(accent server: String?) -> String { server.flatMap { ThemeCatalog.accent($0) }?.id ?? "default" }
    /// Readable text on an accent: the theme's preferred fg, else the other one.
    public static func accentFg(on accent: UInt32, preferDark: Bool) -> UInt32 {
        let (ink, white): (UInt32, UInt32) = (0x0b0d18, 0xffffff)
        let pref = preferDark ? ink : white
        return AgentBubble.contrast(pref, accent) >= 4.5 ? pref : (preferDark ? white : ink)
    }
}
