import SwiftUI
import UIKit

import BoathouseKit

/// Desktop tokens (ThemeTokens.swift, generated from protocol themes.ts). The chosen theme wins; Auto follows the system between `light` and `dark`.
enum Theme {
    static let radiusSm: CGFloat = 4, radiusLg: CGFloat = 8, radiusBubble: CGFloat = 20
    private static func hex(_ v: UInt32, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: a)
    }
    private static func tokens(_ t: UITraitCollection) -> ThemeTokens { Appearance.resolved(dark: t.userInterfaceStyle != .light) }
    private static func dyn(_ f: @escaping (ThemeTokens) -> UInt32) -> Color { Color(UIColor { hex(f(tokens($0))) }) }
    private static func mix(_ a: UIColor, _ b: UIColor, _ t: CGFloat) -> UIColor {
        var (r1, g1, b1, r2, g2, b2) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0)), x = CGFloat(0)
        a.getRed(&r1, green: &g1, blue: &b1, alpha: &x); b.getRed(&r2, green: &g2, blue: &b2, alpha: &x)
        return UIColor(red: r2 + (r1 - r2) * t, green: g2 + (g1 - g2) * t, blue: b2 + (b1 - b2) * t, alpha: 1)
    }
    /// Accent hex: a chosen swatch (variant for the theme's base), else the theme's own.
    private static func accentHex(_ t: ThemeTokens) -> UInt32 {
        guard let a = ThemeCatalog.accent(Appearance.accent) else { return t.accent }
        return t.dark ? a.dark : a.light
    }
    private static func accentDyn(_ f: @escaping (UIColor, ThemeTokens) -> UIColor) -> Color {
        Color(UIColor { let t = tokens($0); return f(hex(accentHex(t)), t) })
    }

    static let bg = dyn(\.bg)
    /// Home and Chat (iOS redesign mockups): the page sits behind cards. Dark #101010 under #1E1E1E; Light #F6F5F2 under #FFFFFF. 
    static let page = Color(UIColor { let t = tokens($0); return hex(t.id == "dark" ? 0x101010 : 0xF6F5F2) })
    static let card = Color(UIColor { let t = tokens($0); return hex(t.id == "light" ? 0xFFFFFF : t.surface) })
    /// Text on a Bot-colored fill (the mockups' #0B0B10).
    static let onMate = Color(UIColor(red: 0x0B / 255, green: 0x0B / 255, blue: 0x10 / 255, alpha: 1))
    static let surface = dyn(\.surface)
    static let surface2 = dyn(\.surface2)
    /// Desktop `.bubbles .bub-agent .assistant`: the raised surface (light: #F3F1EC).
    static let agentBubble = Color(UIColor { let t = tokens($0); return hex(t.id == "light" ? t.surface2 : t.surface) })
    static let surfaceHover = dyn(\.surfaceHover)
    static let border = dyn(\.border)
    static let borderStrong = dyn(\.borderStrong)
    static let text = dyn(\.text)
    static let text2 = dyn(\.text2)
    static let text3 = dyn(\.text3)
    static let accent = accentDyn { c, _ in c }
    static let accentFg = Color(UIColor { trait in
        let t = tokens(trait)
        return Appearance.accent == "default" ? hex(t.accentFg) : hex(ThemeSync.accentFg(on: accentHex(t), preferDark: t.dark))
    })
    static let accentSoft = accentDyn { c, t in c.withAlphaComponent(0.09) }
    static let ok = dyn(\.ok)
    static let warn = dyn(\.warn)
    static let bad = dyn(\.bad)
    static let info = dyn(\.info)
    /// Alpha of a status color behind its own text (banners). Keep equal to IOS_TINT in packages/protocol/src/themes.test.ts, which checks 4.5:1 in every theme.
    static let statusTint = 0.08
    /// Desktop `.bubbles .bub-user .bubble.user`: accent 22% over surface.
    static let userBubble = Color(UIColor { trait in
        let t = tokens(trait)
        return mix(hex(accentHex(t)), hex(t.surface), 0.22)
    })
}

/// Per-device appearance in UserDefaults (synced with the server's theme/accent settings), read by the dynamic colors above.
enum Appearance {
    /// A ThemeCatalog id: "dark" or "light".
    static let themeKey = "appearance.theme", accentKey = "appearance.accent"
    static var theme: String { ThemeCatalog.theme(UserDefaults.standard.string(forKey: themeKey) ?? "") != nil ? UserDefaults.standard.string(forKey: themeKey)! : ThemeSync.fallback }
    /// "default" or a ThemeCatalog accent id.
    static var accent: String { ThemeSync.local(accent: UserDefaults.standard.string(forKey: accentKey)) }
    /// The ids the pickers list.
    static let themeIds = ThemeCatalog.themes.map(\.id)
    static let accentIds = ["default"] + ThemeCatalog.accents.map(\.id)

    static func scheme(_ raw: String) -> ColorScheme? { ThemeCatalog.theme(raw).map { $0.dark ? .dark : .light } }
    static func label(_ id: String) -> String { ThemeCatalog.theme(id)?.label ?? "Dark" }
    /// The tokens for a trait: the chosen theme (the trait only matters before a theme is stored).
    static func resolved(dark: Bool) -> ThemeTokens {
        ThemeCatalog.theme(theme) ?? ThemeCatalog.theme(dark ? "dark" : "light")!
    }

    /// Mirror the server's theme/accent into this device (launch / foreground), repainting only on a change.
    static func apply(server settings: JSONValue) {
        let (t, a) = (ThemeSync.local(theme: settings["theme"]?.stringValue), ThemeSync.local(accent: settings["accent"]?.stringValue))
        let d = UserDefaults.standard
        guard d.string(forKey: themeKey) != t || d.string(forKey: accentKey) != a else { return }
        d.set(t, forKey: themeKey); d.set(a, forKey: accentKey)
        refresh()
    }

    /// Dynamic colors only re-resolve on a trait change, so flip the windows' style for a tick.
    static func refresh() {
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows }.flatMap { $0 }
        let flip: UIUserInterfaceStyle = windows.first?.traitCollection.userInterfaceStyle == .dark ? .light : .dark
        windows.forEach { $0.overrideUserInterfaceStyle = flip }
        DispatchQueue.main.async { windows.forEach { $0.overrideUserInterfaceStyle = .unspecified } }
    }
}

extension View {
    /// Hairline-bordered surface.
    func card(_ fill: Color = Theme.surface, radius: CGFloat = 12) -> some View {
        background(fill, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(Theme.border, lineWidth: 0.5))
    }
}

enum Haptics {
    static func nudge() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
}

struct AccentButtonStyle: ButtonStyle {
    var tone: Color = Theme.accent
    var fg: Color = Theme.accentFg
    var filled = true
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 16).padding(.vertical, 8)
            .foregroundStyle(filled ? fg : tone)
            .background(filled ? tone : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(filled ? Color.clear : Theme.borderStrong, lineWidth: 0.5))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}


/// Liquid Glass for floating chrome only (controls, composer, bars). Content stays on Theme.bg.
/// iOS 26: system glass. Older: ultraThinMaterial. Reduce Transparency: opaque surface. Increase Contrast: hairline stroke.
private struct GlassSurface<S: InsettableShape>: ViewModifier {
    let shape: S
    let interactive: Bool
    let tint: Color?
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    @ViewBuilder func body(content: Content) -> some View {
        let stroke = shape.strokeBorder(contrast == .increased || reduceTransparency ? Theme.borderStrong : Color.clear, lineWidth: 1)
        if reduceTransparency {
            content.background(tint ?? Theme.surface2, in: shape).overlay(stroke)
        } else if #available(iOS 26, *) {
            content.glassEffect(glass, in: shape).overlay(stroke)
        } else {
            content.background(tint?.opacity(0.9) ?? Color.clear, in: shape).background(.ultraThinMaterial, in: shape).overlay(stroke)
        }
    }

    @available(iOS 26, *) private var glass: Glass {
        var g = Glass.regular
        if let tint { g = g.tint(tint) }
        return interactive ? g.interactive() : g
    }
}

extension View {
    func glassSurface<S: InsettableShape>(_ shape: S, interactive: Bool = false, tint: Color? = nil) -> some View {
        modifier(GlassSurface(shape: shape, interactive: interactive, tint: tint))
    }
}

// MARK: - One glass style for all floating chrome

/// Neighbouring glass shapes blend and morph inside one container (iOS 26 `GlassEffectContainer`); a plain container before.
struct GlassGroup<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder var content: Content
    var body: some View {
        if #available(iOS 26, *) { GlassEffectContainer(spacing: spacing) { content } } else { content }
    }
}

extension View {
    /// A 44 pt (or `size`) glass circle: back, ⋯, +, avatar, grid.
    func glassCircle(_ size: CGFloat = 44) -> some View { frame(width: size, height: size).glassSurface(Circle(), interactive: true) }
    /// A glass capsule: the Bot pill, the Search pill.
    func glassPill(height: CGFloat = 44) -> some View { frame(minHeight: height).glassSurface(Capsule(), interactive: true) }
    /// Sheets get the system's glass on iOS 26 (no painted background); older systems get the themed page color.
    @ViewBuilder func glassSheet() -> some View {
        if #available(iOS 26, *) { scrollContentBackground(.hidden) } else { scrollContentBackground(.hidden).background(Theme.bg) }
    }
}
