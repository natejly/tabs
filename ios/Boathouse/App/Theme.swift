import SwiftUI
import UIKit

/// Desktop tokens (styles.css): near-black, one accent, hairline borders.
enum Theme {
    static let bg = Color(red: 0x0e / 255, green: 0x0f / 255, blue: 0x11 / 255)
    static let surface = Color(red: 0x15 / 255, green: 0x17 / 255, blue: 0x1a / 255)
    static let surface2 = Color(red: 0x1c / 255, green: 0x1e / 255, blue: 0x22 / 255)
    static let border = Color(red: 0x25 / 255, green: 0x28 / 255, blue: 0x2d / 255)
    static let borderStrong = Color(red: 0x36 / 255, green: 0x3a / 255, blue: 0x41 / 255)
    static let text = Color(red: 0xec / 255, green: 0xec / 255, blue: 0xee / 255)
    static let text2 = Color(red: 0xb4 / 255, green: 0xb8 / 255, blue: 0xbf / 255)
    static let text3 = Color(red: 0x8d / 255, green: 0x92 / 255, blue: 0x9b / 255)
    static let accent = Color(red: 0x8b / 255, green: 0x9c / 255, blue: 0xff / 255)
    static let accentFg = Color(red: 0x0b / 255, green: 0x0d / 255, blue: 0x18 / 255)
    static let ok = Color(red: 0x4c / 255, green: 0xc3 / 255, blue: 0x8a / 255)
    static let warn = Color(red: 0xe5 / 255, green: 0xa9 / 255, blue: 0x3d / 255)
    static let bad = Color(red: 0xf2 / 255, green: 0x70 / 255, blue: 0x6b / 255)
    static let info = Color(red: 0x62 / 255, green: 0xa8 / 255, blue: 0xff / 255)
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
