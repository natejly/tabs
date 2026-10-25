import SwiftUI
import UIKit

/// Desktop tokens (styles.css): `:root` is dark, `[data-theme='light']` is light. Colors follow the system appearance.
enum Theme {
    private static func hex(_ v: UInt32, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: a)
    }
    private static func dyn(_ dark: UIColor, _ light: UIColor) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .light ? light : dark })
    }
    private static func dyn(_ dark: UInt32, _ light: UInt32) -> Color { dyn(hex(dark), hex(light)) }

    static let bg = dyn(0x0e0f11, 0xffffff)
    static let surface = dyn(0x15171a, 0xf6f7f8)
    static let surface2 = dyn(0x1c1e22, 0xeff0f2)
    static let surfaceHover = dyn(0x23262b, 0xe6e8eb)
    static let border = dyn(0x25282d, 0xe3e5e8)
    static let borderStrong = dyn(0x363a41, 0xc9cdd3)
    static let text = dyn(0xececee, 0x17181a)
    static let text2 = dyn(0xb4b8bf, 0x45494f)
    static let text3 = dyn(0x8d929b, 0x636873)
    static let accent = dyn(0x8b9cff, 0x4a56d6)
    static let accentFg = dyn(0x0b0d18, 0xffffff)
    static let accentSoft = dyn(hex(0x8b9cff, 0.14), hex(0x4a56d6, 0.10))
    static let ok = dyn(0x4cc38a, 0x17794a)
    static let warn = dyn(0xe5a93d, 0x8f5f00)
    static let bad = dyn(0xf2706b, 0xc62a30)
    static let info = dyn(0x62a8ff, 0x0b62c4)
    /// Desktop `.bubbles .bub-user .bubble.user`: accent 22% over surface.
    static let userBubble = dyn(0x2f344c, 0xd0d4f1)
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
            .padding(.horizontal, 14).padding(.vertical, 9)
            .foregroundStyle(filled ? fg : tone)
            .background(filled ? tone : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(filled ? Color.clear : Theme.borderStrong, lineWidth: 0.5))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
