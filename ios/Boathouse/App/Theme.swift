import SwiftUI
import UIKit

import BoathouseKit

/// Desktop tokens (ThemeTokens.swift, generated from protocol themes.ts). The chosen theme wins; Auto follows the system between `light` and `dark`.
enum Theme {
    static let radiusSm: CGFloat = 4, radiusLg: CGFloat = 8, radiusBubble = Metrics.bubbleRadius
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
    static let card = Color(UIColor { let t = tokens($0); return hex(t.id == "light" ? 0xFFFFFF : t.surface) })
    /// Text on a Bot-colored fill (the mockups' #0B0B10).
    static let onMate = Color(UIColor(red: 0x0B / 255, green: 0x0B / 255, blue: 0x10 / 255, alpha: 1))
    static let surface = dyn(\.surface)
    static let surface2 = dyn(\.surface2)
    /// A grey that reads against `bg` in every theme: dark themes need the lighter surface, light ones the darker.
    static let agentBubble = Color(UIColor { let t = tokens($0); return hex(t.dark ? t.surface2 : t.surface) })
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

/// One spacing and size scale for every screen. `tap` is Apple's smallest touch target.
enum Metrics {
    static let tight: CGFloat = 4, gap: CGFloat = 8, inner: CGFloat = 12, gutter: CGFloat = 16
    static let cardRadius: CGFloat = 16, bubbleRadius: CGFloat = 20
    static let tap: CGFloat = 44, rowAvatar: CGFloat = 44, headerAvatar: CGFloat = 28, heroAvatar: CGFloat = 96
    /// A bubble's widest share of the message column.
    static let bubbleWidth: CGFloat = 0.8
}

extension View {
    /// A small control keeps its drawn size but takes touches over the full target.
    func tapTarget() -> some View { frame(minWidth: Metrics.tap, minHeight: Metrics.tap).contentShape(Rectangle()) }

    /// Hairline-bordered surface.
    func card(_ fill: Color = Theme.card, radius: CGFloat = Metrics.cardRadius) -> some View {
        background(fill, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(Theme.border, lineWidth: 0.5))
    }
}

// MARK: - Motion (desktop packages/desktop/src/renderer/src/motion.css and styles.css)

/// Desktop motion tokens. Chat motion reads only these, so a change on desktop is a change here.
/// Reduce Motion: desktop's `prefers-reduced-motion` rule drops every animation and transition, so `Motion.run` and `Entrance` apply changes at once.
enum Motion {
    /// Seconds. --dur-hover, --dur-snap (disclosures, chevrons), --dur-spring (message and card entrances), --dur-reveal (an answered approval).
    static let hover = 0.14, snap = 0.16, spring = 0.28, reveal = 0.24
    /// .status-flip: a new status word flips in.
    static let statusFlip = 0.12
    /// .shimmer: one sweep of the status text.
    static let shimmerPeriod = 2.0
    /// .typing-bubble i: one dot cycle, and each later dot's delay.
    static let typingPeriod = 1.2, typingStagger = 0.15
    /// .entry-flash: a linked or quoted message holds the accent tint for 60%, then fades.
    static let entryFlash = 2.2
    /// .tool-group-body rows: 30ms apart, capped at the sixth row.
    static let rowStagger = 0.03, rowStaggerCap = 5

    /// Points. msg-rise, card-rise, row-in; tick-pop's starting scale.
    static let msgRise: CGFloat = 10, cardRise: CGFloat = 6, rowRise: CGFloat = 4
    static let tickScale: CGFloat = 0.94

    /// --ease-out: cubic-bezier(0.2, 0.8, 0.2, 1).
    static func easeOut(_ d: Double) -> Animation { .timingCurve(0.2, 0.8, 0.2, 1, duration: d) }
    /// CSS `ease-out` keyword: cubic-bezier(0, 0, 0.58, 1).
    static func cssEaseOut(_ d: Double) -> Animation { .timingCurve(0, 0, 0.58, 1, duration: d) }
    /// --spring-snappy: damped spring, zeta 0.85 (0.6% overshoot), sampled exactly as desktop's linear().
    static func snappy(_ d: Double) -> Animation { Animation(SampledCurve(samples: snappySamples, duration: d)) }
    /// --spring-bouncy: damped spring, zeta 0.7 (4.6% overshoot).
    static func bouncy(_ d: Double) -> Animation { Animation(SampledCurve(samples: bouncySamples, duration: d)) }

    static let snappySamples: [Double] = [0, 0.041, 0.138, 0.26, 0.388, 0.509, 0.618, 0.71, 0.786, 0.847, 0.895, 0.93, 0.956, 0.975, 0.988, 0.996, 1.002, 1.005, 1.006, 1.006, 1.006, 1.005, 1]
    static let bouncySamples: [Double] = [0, 0.043, 0.146, 0.28, 0.423, 0.561, 0.685, 0.79, 0.874, 0.938, 0.984, 1.015, 1.034, 1.043, 1.046, 1.044, 1.039, 1.033, 1.027, 1.02, 1.014, 1.01, 1]

    /// A state change with `animation`, or instantly under Reduce Motion.
    static func run(_ animation: Animation, reduce: Bool, _ change: () -> Void) {
        if reduce { change() } else { withAnimation(animation) { change() } }
    }
}

/// A CSS `linear()` easing with evenly spaced points: straight lines between samples over `duration`.
struct SampledCurve: CustomAnimation {
    let samples: [Double]
    let duration: TimeInterval

    func animate<V: VectorArithmetic>(value: V, time: TimeInterval, context: inout AnimationContext<V>) -> V? {
        guard time < duration else { return nil }
        let x = max(0, time / duration) * Double(samples.count - 1)
        let i = min(Int(x), samples.count - 2)
        return value.scaled(by: samples[i] + (samples[i + 1] - samples[i]) * (x - Double(i)))
    }
}

/// A one-shot entrance (desktop msg-rise, card-rise, row-in, tick-pop): from transparent, `y` lower and `scale` smaller to rest, on first appear.
/// `play` is read when the view is created; `once` keys a mount that should not replay when LazyVStack rebuilds a row scrolled back into view.
struct Entrance: ViewModifier {
    var y: CGFloat = 0
    var scale: CGFloat = 1
    var anchor: UnitPoint = .center
    var animation: Animation
    var once: String?
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var hidden: Bool
    private static var played = Set<String>()

    init(play: Bool, y: CGFloat = 0, scale: CGFloat = 1, anchor: UnitPoint = .center, animation: Animation, once: String? = nil) {
        self.y = y; self.scale = scale; self.anchor = anchor; self.animation = animation; self.once = once
        _hidden = State(initialValue: play && !(once.map { Self.played.contains($0) } ?? false))
    }

    func body(content: Content) -> some View {
        let from = hidden && !reduce
        content
            .opacity(from ? 0 : 1)
            .scaleEffect(from ? scale : 1, anchor: anchor)
            .offset(y: from ? y : 0)
            .onAppear {
                guard hidden else { return }
                if let once { Self.played.insert(once) }
                Motion.run(animation, reduce: reduce) { hidden = false }
            }
    }
}

extension View {
    func entrance(_ play: Bool, y: CGFloat = 0, scale: CGFloat = 1, anchor: UnitPoint = .center, animation: Animation, once: String? = nil) -> some View {
        modifier(Entrance(play: play, y: y, scale: scale, anchor: anchor, animation: animation, once: once))
    }

    /// Desktop .entry-flash: the accent tint behind a message the owner jumped to, held then faded. None under Reduce Motion (desktop drops the animation).
    func entryFlash(_ on: Bool) -> some View {
        background(Theme.accentSoft.opacity(on ? 1 : 0), in: RoundedRectangle(cornerRadius: 16)) // --radius-lg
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
            .font(.body.weight(.semibold))
            .padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: Metrics.tap)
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
    /// Sheets get the system's glass on iOS 26 (no painted background); older systems get the themed page color.
    @ViewBuilder func glassSheet() -> some View {
        if #available(iOS 26, *) { scrollContentBackground(.hidden) } else { scrollContentBackground(.hidden).background(Theme.bg) }
    }
}
