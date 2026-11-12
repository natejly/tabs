import Foundation

/// Expressive avatar parts, mirroring packages/protocol avatar.ts. Ids are lenient strings: an unknown id just draws nothing.
public struct AvatarSpec: Codable, Equatable, Hashable, Sendable {
    public var glyph = "none", hat = "none", eyewear = "none", accessory = "none", accent = "ink"
    public var shape = "pebble", expression = "auto", outfit = "none", prop = "none", badge = "none", background = "none"
    public var blush = true
    public var archetype: String?
    /// Crewmate look; nil on specs saved before Crewmates (`Mate.for` derives one from the Bot id).
    public var mate: MateSpec?
    /// Owner photo as a small image data URL (png/jpeg/webp); shown clipped to the body instead of the drawn character.
    public var photo: String?
    public init(glyph: String = "none", hat: String = "none", eyewear: String = "none", accessory: String = "none", accent: String = "ink") {
        self.glyph = glyph; self.hat = hat; self.eyewear = eyewear; self.accessory = accessory; self.accent = accent
    }
    private enum CodingKeys: String, CodingKey { case glyph, hat, eyewear, accessory, colors, shape, expression, blush, outfit, prop, badge, background, archetype, mate, photo }
    private enum ColorKeys: String, CodingKey { case accent }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func s(_ k: CodingKeys, _ d: String) -> String { (try? c.decodeIfPresent(String.self, forKey: k)) ?? d }
        glyph = s(.glyph, "none"); hat = s(.hat, "none"); eyewear = s(.eyewear, "none"); accessory = s(.accessory, "none")
        shape = s(.shape, "pebble"); expression = s(.expression, "auto"); outfit = s(.outfit, "none"); prop = s(.prop, "none"); badge = s(.badge, "none"); background = s(.background, "none")
        blush = (try? c.decodeIfPresent(Bool.self, forKey: .blush)) ?? true
        archetype = try? c.decodeIfPresent(String.self, forKey: .archetype)
        // cleanAvatar: an unknown shape or color inside a stored mate falls back to squircle / lavender.
        if let m = try? c.decodeIfPresent([String: String].self, forKey: .mate) {
            mate = MateSpec(shape: Mate.shapes.contains(m["shape"] ?? "") ? m["shape"]! : "squircle", color: Mate.colors.contains { $0.id == m["color"] } ? m["color"]! : "lavender")
        }
        photo = try? c.decodeIfPresent(String.self, forKey: .photo)
        accent = (try? c.nestedContainer(keyedBy: ColorKeys.self, forKey: .colors).decodeIfPresent(String.self, forKey: .accent)) ?? "ink"
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(glyph, forKey: .glyph); try c.encode(hat, forKey: .hat); try c.encode(eyewear, forKey: .eyewear); try c.encode(accessory, forKey: .accessory)
        try c.encode(shape, forKey: .shape); try c.encode(expression, forKey: .expression); try c.encode(blush, forKey: .blush)
        try c.encode(outfit, forKey: .outfit); try c.encode(prop, forKey: .prop); try c.encode(badge, forKey: .badge); try c.encode(background, forKey: .background)
        try c.encodeIfPresent(archetype, forKey: .archetype); try c.encodeIfPresent(mate, forKey: .mate); try c.encodeIfPresent(photo, forKey: .photo)
        var k = c.nestedContainer(keyedBy: ColorKeys.self, forKey: .colors); try k.encode(accent, forKey: .accent)
    }

    public static let glyphs = ["none", "briefcase", "envelope", "terminal", "cursor", "calendar", "chart", "book", "search", "code", "camera", "music", "heart", "leaf", "dollar", "wrench", "chat", "pen", "globe", "star", "home", "plane", "cart", "shield"]
    public static let hats = ["none", "cap", "beanie", "tophat", "hardhat", "chef", "gradcap", "headphones", "beret", "crown", "party", "cowboy", "visor", "headset", "hood"]
    public static let eyewears = ["none", "round", "shades", "monocle", "goggles", "square"]
    public static let accessories = ["none", "tie", "bowtie", "scarf", "badge", "pencil", "mug", "flower", "lanyard", "mic"]
    public static let shapes = ["pebble", "round", "bean", "blob"]
    public static let expressions = ["auto", "smile", "grin", "wink", "sleepy", "surprised", "determined", "starry"]
    public static let outfits = ["none", "hoodie", "labcoat", "apron", "vest"]
    public static let props = ["none", "laptop", "clipboard", "magnifier", "calculator", "quill", "planner", "palette", "wrench", "lightbulb", "envelope", "clock", "book", "mic"]
    public static let badges = ["none", "star", "check", "heart", "bolt", "sparkle"]
    public static let backgrounds = ["none", "dots", "sparkles", "stripes", "halo", "waves"]
    /// Archetype picker options (ids and labels from packages/protocol archetypes.ts); the server applies the preset.
    public static let archetypes: [(id: String, label: String)] = [("recruiter", "Recruiter"), ("coder", "Coder"), ("inbox", "Inbox"), ("scheduler", "Scheduler"), ("finance", "Finance"), ("researcher", "Researcher"), ("writer", "Writer"), ("designer", "Designer"), ("ops", "Ops"), ("ideas", "Ideas"), ("chef", "Chef"), ("tutor", "Tutor"), ("music", "Music"), ("support", "Support"), ("travel", "Travel"), ("wellness", "Wellness"), ("gardener", "Gardener"), ("shopper", "Shopper"), ("guard", "Guard"), ("photographer", "Photographer"), ("homebody", "Homebody"), ("generalist", "Generalist")]
    /// Accent id -> hex, in picker order.
    public static let accents: [(id: String, hex: UInt32)] = [("ink", 0x1b1d22), ("red", 0xd9534f), ("blue", 0x3b7dd8), ("green", 0x3f9b5a), ("gold", 0xe0a526), ("purple", 0x7a5cc7), ("white", 0xf7f5ee), ("brown", 0x8a5a3b)]
    public static func accentHex(_ id: String) -> UInt32 { accents.first { $0.id == id }?.hex ?? 0x1b1d22 }

    public static let labels: [String: String] = [
        "none": "None", "briefcase": "Briefcase", "envelope": "Envelope", "terminal": "Terminal", "cursor": "Cursor", "calendar": "Calendar", "chart": "Chart", "book": "Book", "search": "Search", "code": "Code", "camera": "Camera", "music": "Music", "heart": "Heart", "leaf": "Leaf", "dollar": "Dollar", "wrench": "Wrench", "chat": "Chat", "pen": "Pen", "globe": "Globe", "star": "Star", "home": "Home", "plane": "Plane", "cart": "Cart", "shield": "Shield",
        "cap": "Cap", "beanie": "Beanie", "tophat": "Top hat", "hardhat": "Hard hat", "chef": "Chef hat", "gradcap": "Grad cap", "headphones": "Headphones", "beret": "Beret", "crown": "Crown", "party": "Party hat", "cowboy": "Cowboy hat", "visor": "Visor", "headset": "Headset", "hood": "Hood",
        "pebble": "Pebble", "bean": "Bean", "blob": "Blob", "auto": "Auto", "smile": "Smile", "grin": "Grin", "wink": "Wink", "sleepy": "Sleepy", "surprised": "Surprised", "determined": "Determined", "starry": "Starry-eyed",
        "hoodie": "Hoodie", "labcoat": "Lab coat", "apron": "Apron", "vest": "Vest",
        "laptop": "Laptop", "clipboard": "Clipboard", "magnifier": "Magnifier", "calculator": "Calculator", "quill": "Quill", "planner": "Planner", "palette": "Palette", "lightbulb": "Light bulb", "clock": "Clock",
        "check": "Check", "bolt": "Bolt", "sparkle": "Sparkle", "dots": "Dots", "sparkles": "Sparkles", "stripes": "Stripes", "halo": "Halo", "waves": "Waves",
        "round": "Round glasses", "shades": "Sunglasses", "monocle": "Monocle", "goggles": "Goggles", "square": "Square glasses",
        "tie": "Tie", "bowtie": "Bow tie", "scarf": "Scarf", "badge": "Badge", "pencil": "Pencil", "mug": "Mug", "flower": "Flower", "lanyard": "Lanyard", "mic": "Microphone",
        "ink": "Ink", "red": "Red", "blue": "Blue", "green": "Green", "gold": "Gold", "purple": "Purple", "white": "White", "brown": "Brown",
    ]
    public static func label(_ id: String) -> String { labels[id] ?? id.capitalized }
}
