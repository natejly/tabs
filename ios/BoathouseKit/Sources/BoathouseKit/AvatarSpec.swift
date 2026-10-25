import Foundation

/// Expressive avatar parts, mirroring packages/protocol avatar.ts. Ids are lenient strings: an unknown id just draws nothing.
public struct AvatarSpec: Codable, Equatable, Hashable, Sendable {
    public var glyph = "none", hat = "none", eyewear = "none", accessory = "none", accent = "ink"
    public init(glyph: String = "none", hat: String = "none", eyewear: String = "none", accessory: String = "none", accent: String = "ink") {
        self.glyph = glyph; self.hat = hat; self.eyewear = eyewear; self.accessory = accessory; self.accent = accent
    }
    private enum CodingKeys: String, CodingKey { case glyph, hat, eyewear, accessory, colors }
    private enum ColorKeys: String, CodingKey { case accent }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        glyph = (try? c.decodeIfPresent(String.self, forKey: .glyph)) ?? "none"
        hat = (try? c.decodeIfPresent(String.self, forKey: .hat)) ?? "none"
        eyewear = (try? c.decodeIfPresent(String.self, forKey: .eyewear)) ?? "none"
        accessory = (try? c.decodeIfPresent(String.self, forKey: .accessory)) ?? "none"
        accent = (try? c.nestedContainer(keyedBy: ColorKeys.self, forKey: .colors).decodeIfPresent(String.self, forKey: .accent)) ?? "ink"
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(glyph, forKey: .glyph); try c.encode(hat, forKey: .hat); try c.encode(eyewear, forKey: .eyewear); try c.encode(accessory, forKey: .accessory)
        var k = c.nestedContainer(keyedBy: ColorKeys.self, forKey: .colors); try k.encode(accent, forKey: .accent)
    }

    public static let glyphs = ["none", "briefcase", "envelope", "terminal", "cursor", "calendar", "chart", "book", "search", "code", "camera", "music", "heart", "leaf", "dollar", "wrench", "chat", "pen", "globe", "star", "home", "plane", "cart", "shield"]
    public static let hats = ["none", "cap", "beanie", "tophat", "hardhat", "chef", "gradcap", "headphones", "beret", "crown", "party", "cowboy"]
    public static let eyewears = ["none", "round", "shades", "monocle", "goggles", "square"]
    public static let accessories = ["none", "tie", "bowtie", "scarf", "badge", "pencil", "mug", "flower", "lanyard", "mic"]
    /// Accent id -> hex, in picker order.
    public static let accents: [(id: String, hex: UInt32)] = [("ink", 0x1b1d22), ("red", 0xd9534f), ("blue", 0x3b7dd8), ("green", 0x3f9b5a), ("gold", 0xe0a526), ("purple", 0x7a5cc7), ("white", 0xf7f5ee), ("brown", 0x8a5a3b)]
    public static func accentHex(_ id: String) -> UInt32 { accents.first { $0.id == id }?.hex ?? 0x1b1d22 }

    public static let labels: [String: String] = [
        "none": "None", "briefcase": "Briefcase", "envelope": "Envelope", "terminal": "Terminal", "cursor": "Cursor", "calendar": "Calendar", "chart": "Chart", "book": "Book", "search": "Search", "code": "Code", "camera": "Camera", "music": "Music", "heart": "Heart", "leaf": "Leaf", "dollar": "Dollar", "wrench": "Wrench", "chat": "Chat", "pen": "Pen", "globe": "Globe", "star": "Star", "home": "Home", "plane": "Plane", "cart": "Cart", "shield": "Shield",
        "cap": "Cap", "beanie": "Beanie", "tophat": "Top hat", "hardhat": "Hard hat", "chef": "Chef hat", "gradcap": "Grad cap", "headphones": "Headphones", "beret": "Beret", "crown": "Crown", "party": "Party hat", "cowboy": "Cowboy hat",
        "round": "Round glasses", "shades": "Sunglasses", "monocle": "Monocle", "goggles": "Goggles", "square": "Square glasses",
        "tie": "Tie", "bowtie": "Bow tie", "scarf": "Scarf", "badge": "Badge", "pencil": "Pencil", "mug": "Mug", "flower": "Flower", "lanyard": "Lanyard", "mic": "Microphone",
        "ink": "Ink", "red": "Red", "blue": "Blue", "green": "Green", "gold": "Gold", "purple": "Purple", "white": "White", "brown": "Brown",
    ]
    public static func label(_ id: String) -> String { labels[id] ?? id.capitalized }
}
