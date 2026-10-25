import Foundation

/// State-based motion for Bot icons, matching desktop lib/avatarAnim.ts: idle blinks, thinking bobs,
/// working rows, waiting hops, speaking pulses; Reduce Motion stills everything.
public enum AvatarAnim: String, Equatable, Sendable {
    case blink, bob, row, hop, talk, none

    public static func of(_ status: AgentStatus, talking: Bool = false, reduced: Bool = false) -> AvatarAnim {
        if reduced { return .none }
        if talking { return .talk }
        switch status {
        case .idle: return .blink
        case .thinking: return .bob
        case .working: return .row
        case .waiting: return .hop
        }
    }

    /// Seconds between blinks: 3–6s, picked per icon from a stable seed so a list never blinks in unison.
    public static func blinkPeriod(seed: String) -> Double {
        var h: UInt32 = 2166136261
        for u in seed.unicodeScalars { h = (h ^ UInt32(u.value & 0xffff)) &* 16777619 }
        return 3 + 3 * Double(h % 1000) / 999
    }
}
