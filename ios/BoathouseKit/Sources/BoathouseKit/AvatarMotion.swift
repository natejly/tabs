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

    static func hash(_ seed: String) -> UInt32 {
        var h: UInt32 = 2166136261
        for u in seed.unicodeScalars { h = (h ^ UInt32(u.value & 0xffff)) &* 16777619 }
        return h
    }

    /// One idle loop per icon: a blink, a glance 0.5s later, and a closing blink at `cycle` (6-14s, so glances stay occasional).
    public struct Glance: Equatable, Sendable {
        public var cycle: Double, blinkAt: Double, glanceAt: Double
        /// Eye offset in the 100-unit avatar box.
        public var dx: Double, dy: Double
    }
    public static func glance(seed: String) -> Glance {
        let h = hash(seed + "#g")
        let cycle = 6 + 8 * Double(h % 1000) / 999
        let blink = min(blinkPeriod(seed: seed), cycle - 4)
        let dirs: [(Double, Double)] = [(-3, 0), (3, 0), (3, -1.5), (-3, -1.5), (0, 2)]
        let d = dirs[Int((h >> 10) % UInt32(dirs.count))]
        return Glance(cycle: cycle, blinkAt: blink, glanceAt: blink + 0.5, dx: d.0, dy: d.1)
    }

    /// Eyes squint while thinking or working.
    public static func squint(_ a: AvatarAnim) -> Double { a == .bob || a == .row ? 0.55 : 1 }
    /// Look down-right (units) for 1.2s after a busy -> idle change, else nil.
    public static let afterReply = (dx: 3.0, dy: 3.0, seconds: 1.2)
    public static func finishedWork(from old: AgentStatus, to new: AgentStatus) -> Bool { old != .idle && new == .idle }
}
