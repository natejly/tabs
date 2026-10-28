import BoathouseKit
import SwiftUI
import UIKit

/// Desktop tokens (styles.css): `:root` is dark, `[data-theme='light']` is light. Colors follow the system appearance unless `Appearance` overrides it.
enum Theme {
    static let radiusSm: CGFloat = 4, radiusLg: CGFloat = 8, radiusBubble: CGFloat = 20
    private static func hex(_ v: UInt32, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: a)
    }
    private static func dyn(_ dark: UIColor, _ light: UIColor, cream: UIColor? = nil) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .light ? (Appearance.theme == .cream ? cream ?? light : light) : dark })
    }
    private static func dyn(_ dark: UInt32, _ light: UInt32, cream: UInt32) -> Color { dyn(hex(dark), hex(light), cream: hex(cream)) }
    private static func mix(_ a: UIColor, _ b: UIColor, _ t: CGFloat) -> UIColor {
        var (r1, g1, b1, r2, g2, b2) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0)), x = CGFloat(0)
        a.getRed(&r1, green: &g1, blue: &b1, alpha: &x); b.getRed(&r2, green: &g2, blue: &b2, alpha: &x)
        return UIColor(red: r2 + (r1 - r2) * t, green: g2 + (g1 - g2) * t, blue: b2 + (b1 - b2) * t, alpha: 1)
    }
    /// Accent for the current mode: a chosen swatch, else the theme's own.
    private static func accentUI(_ dark: Bool, _ cream: Bool) -> UIColor {
        if let (d, l) = Appearance.accent.pair { return hex(dark ? d : l) }
        return hex(dark ? 0x7c93f0 : cream ? 0xa8501f : 0x3a55c8)
    }
    private static func accentDyn(_ f: @escaping (UIColor, Bool) -> UIColor) -> Color {
        Color(UIColor { t in
            let dark = t.userInterfaceStyle != .light
            return f(accentUI(dark, !dark && Appearance.theme == .cream), dark)
        })
    }

    static let bg = dyn(0x0e0f11, 0xffffff, cream: 0xfaf6ee)
    static let surface = dyn(0x15171a, 0xf6f7f8, cream: 0xf3ede0)
    static let surface2 = dyn(0x1c1e22, 0xeff0f2, cream: 0xece4d3)
    static let surfaceHover = dyn(0x23262b, 0xe6e8eb, cream: 0xe3d9c4)
    static let border = dyn(0x25282d, 0xe3e5e8, cream: 0xe4dccb)
    static let borderStrong = dyn(0x363a41, 0xc9cdd3, cream: 0xcbbfa6)
    static let text = dyn(0xececee, 0x17181a, cream: 0x2b2218)
    static let text2 = dyn(0xb4b8bf, 0x45494f, cream: 0x55483a)
    static let text3 = dyn(0x8d929b, 0x636873, cream: 0x6b5d50)
    static let accent = accentDyn { c, _ in c }
    static let accentFg = dyn(0x0b0d18, 0xffffff, cream: 0xfffaf0)
    static let accentSoft = accentDyn { c, dark in c.withAlphaComponent(dark ? 0.14 : 0.11) }
    static let ok = dyn(0x4cc38a, 0x17794a, cream: 0x2f6f3e)
    static let warn = dyn(0xe5a93d, 0x8f5f00, cream: 0x8a5a00)
    static let bad = dyn(0xf2706b, 0xc62a30, cream: 0xb3261e)
    static let info = dyn(0x62a8ff, 0x0b62c4, cream: 0x1f5f99)
    /// Desktop `.bubbles .bub-user .bubble.user`: accent 22% over surface.
    static let userBubble = Color(UIColor { t in
        let dark = t.userInterfaceStyle != .light
        let cream = !dark && Appearance.theme == .cream
        return mix(accentUI(dark, cream), hex(dark ? 0x15171a : cream ? 0xf3ede0 : 0xf6f7f8), 0.22)
    })
}

/// Applies the synced font settings app-wide. Custom families only take effect where a view leaves the font unset.
struct FontLook: ViewModifier {
    @AppStorage(Appearance.fontKey) private var font = "system"
    @AppStorage(Appearance.textSizeKey) private var textSize = 0.0
    @ViewBuilder func body(content: Content) -> some View {
        let c = FontPrefs.choice(font)
        let design: Font.Design = switch c.design { case .standard: .default; case .rounded: .rounded; case .serif: .serif; case .monospaced: .monospaced }
        let steps: [DynamicTypeSize] = [.xSmall, .small, .medium, .large, .xLarge, .xxLarge, .xxxLarge]
        let installed = c.custom.map { !UIFont.fontNames(forFamilyName: $0).isEmpty || UIFont(name: $0, size: 17) != nil } ?? false
        let base = content.fontDesign(design).dynamicTypeSize(steps[3 + FontPrefs.typeStep(textSize)])
        if installed { base.font(.custom(c.custom!, size: 17, relativeTo: .body)) } else { base }
    }
}

/// Per-device appearance, stored in UserDefaults and read by the dynamic colors above.
enum Appearance {
    enum Mode: String, CaseIterable { case auto, light, dark, cream
        var label: String { rawValue.capitalized }
        var scheme: ColorScheme? { self == .auto ? nil : self == .dark ? .dark : .light }
    }
    enum Accent: String, CaseIterable { case `default`, blue, purple, pink, red, orange, green, graphite
        /// (dark, light) hex; nil = theme default.
        var pair: (UInt32, UInt32)? {
            switch self {
            case .default: nil
            case .blue: (0x62a8ff, 0x0a63d6)
            case .purple: (0xb48cff, 0x7b3fd0)
            case .pink: (0xff7ab8, 0xc42a76)
            case .red: (0xff7a74, 0xc62a30)
            case .orange: (0xf59e42, 0xb45309)
            case .green: (0x4cc38a, 0x17794a)
            case .graphite: (0xb4b8bf, 0x4b5563)
            }
        }
    }
    static let themeKey = "appearance.theme", accentKey = "appearance.accent"
    /// Synced from the server's settings in AppState.refresh(); read by BoathouseApp.
    static let fontKey = "appearance.fontFamily", monoFontKey = "appearance.monoFont", textSizeKey = "appearance.textSize"
    static var theme: Mode { Mode(rawValue: UserDefaults.standard.string(forKey: themeKey) ?? "") ?? .auto }
    static var accent: Accent { Accent(rawValue: UserDefaults.standard.string(forKey: accentKey) ?? "") ?? .default }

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
