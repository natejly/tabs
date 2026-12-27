import Foundation

/// The Crewmate look of a Bot: `avatar.mate {shape,color}` in the protocol (packages/protocol/src/avatar.ts), with `Mate.for` as its `mateFor`.
public struct MateSpec: Codable, Equatable, Hashable, Sendable {
    public var shape: String, color: String
    public init(shape: String, color: String) { self.shape = shape; self.color = color }
    public var mateShape: MateShape { MateShape(rawValue: shape) ?? .squircle }
    public var hex: String { Mate.colors.first { $0.id == color }?.hex ?? "#8E8CF8" }
}

public enum Mate {
    /// MATE_COLORS in avatar.ts, in its key order (the derivation indexes into it).
    public static let colors: [(id: String, hex: String)] = [("lavender", "#8E8CF8"), ("mint", "#5ED3A6"), ("coral", "#FF8A6B"), ("butter", "#F4C64E"), ("sky", "#5DB4F6"), ("pink", "#F38DC2")]
    /// MATE_SHAPES in avatar.ts, in its order.
    public static let shapes = ["squircle", "circle", "pebble", "triangle", "drop", "flower", "hex", "blob"]

    /// FNV-1a over UTF-16 code units (`hash` in avatar.ts: `Math.imul(h ^ charCodeAt, 0x01000193)`, then `>>> 0`).
    static func hash(_ s: String) -> UInt32 {
        var h: UInt32 = 0x811c9dc5
        for u in s.utf16 { h = (h ^ UInt32(u)) &* 0x01000193 }
        return h
    }

    /// `mateFor(id, avatar, isMain)`: the stored look, else a deterministic shape and color from the Bot id, so iOS and desktop draw the same character. The main Bot is the lavender squircle.
    public static func `for`(id: String?, avatar: AvatarSpec? = nil, isMain: Bool = false) -> MateSpec {
        if isMain { return MateSpec(shape: "squircle", color: "lavender") }
        if let m = avatar?.mate { return m }
        let h = hash(id ?? "")
        return MateSpec(shape: shapes[Int(h % UInt32(shapes.count))], color: colors[Int(h / UInt32(shapes.count)) % colors.count].id)
    }

    public static func `for`(_ a: Agent?) -> MateSpec { `for`(id: a?.id, avatar: a?.avatar, isMain: a?.isMain == true) }
}

public extension MateMood {
    /// The engine mood for the app's presence mood (`MOOD_TO_ENGINE` in geometry.ts, limited to the seven moods the Crewmate draws here).
    init(_ m: AvatarMood) {
        switch m {
        case .thinking, .listening: self = .thinking
        case .working: self = .working
        case .approval: self = .waiting
        case .error: self = .error
        case .celebrating: self = .done
        case .sleeping: self = .sleepy
        case .idle, .speaking, .surprised, .sad: self = .idle
        }
    }
}
