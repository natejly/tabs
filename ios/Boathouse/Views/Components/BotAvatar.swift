import BoathouseKit
import SwiftUI

/// Port of desktop lib/bean.ts + components/Pebble.tsx + BladePattern.tsx + RoleBadge.tsx.
enum Bean {
    static let colors: [(name: String, hex: UInt32)] = [
        ("teal", 0x2BB3A3), ("coral", 0xF07B6B), ("lilac", 0x9B8CF2), ("sage", 0x7FB685),
        ("sky", 0x5DA9E9), ("butter", 0xF2C14E), ("rose", 0xE58FB5), ("tangerine", 0xF39A4B),
    ]

    static func rgb(_ h: UInt32) -> (Double, Double, Double) { (Double((h >> 16) & 0xff), Double((h >> 8) & 0xff), Double(h & 0xff)) }
    static func lum(_ h: UInt32) -> Double {
        let c = [rgb(h).0, rgb(h).1, rgb(h).2].map { $0 / 255 }.map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }
    static func color(_ h: UInt32) -> Color { let c = rgb(h); return Color(red: c.0 / 255, green: c.1 / 255, blue: c.2 / 255) }
    static func mix(_ h: UInt32, to: Double, _ t: Double) -> Color {
        let c = rgb(h); return Color(red: (c.0 * (1 - t) + to * t) / 255, green: (c.1 * (1 - t) + to * t) / 255, blue: (c.2 * (1 - t) + to * t) / 255)
    }
    static func ink(_ h: UInt32) -> Color { lum(h) < 0.25 ? Color(red: 0xF7 / 255, green: 0xF5 / 255, blue: 0xEE / 255) : Color(red: 0x1B / 255, green: 0x1D / 255, blue: 0x22 / 255) }
    static func patternInk(_ h: UInt32) -> Color { lum(h) >= 0.2 ? mix(h, to: 0, 0.3) : mix(h, to: 255, 0.45) }

    /// The agent's palette color if it has one, else FNV-1a of the id.
    static func base(of a: Agent?) -> UInt32 {
        if let c = a?.color?.lowercased(), let hit = colors.first(where: { String(format: "#%06x", $0.hex).lowercased() == c }) { return hit.hex }
        var h: UInt32 = 2166136261
        for u in (a?.id ?? a?.name ?? "bot").unicodeScalars { h = (h ^ UInt32(u.value & 0xffff)) &* 16777619 }
        return colors[Int((h >> 4) % UInt32(colors.count))].hex
    }

    static let shape = "M50,6 C85,6 94,15 94,50 C94,85 85,94 50,94 C15,94 6,85 6,50 C6,15 15,6 50,6 Z"

    static func pattern(_ p: String) -> Path {
        var path = Path()
        func r(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) { path.addRect(CGRect(x: x, y: y, width: w, height: h)) }
        switch p {
        case "stripes": for x in [14, 34, 54, 74] { r(CGFloat(x), 0, 10, 100) }
        case "hoops": for y in [8, 66, 82] { r(0, CGFloat(y), 100, 10) }
        case "chevron": path = SVGPath.parse("M0,56 L50,82 L100,56 L100,70 L50,96 L0,70 Z")
        case "quarters": r(0, 0, 50, 50); r(50, 50, 50, 50)
        case "spots": for (x, y) in [(20, 22), (80, 22), (14, 70), (86, 70), (50, 80), (32, 92), (68, 92)] { path.addEllipse(in: CGRect(x: CGFloat(x) - 7, y: CGFloat(y) - 7, width: 14, height: 14)) }
        case "cross": r(44, 0, 12, 100); r(0, 68, 100, 12)
        case "diagonal": for x in [-40, -10, 20, 50, 80] { path.addPath(SVGPath.parse("M\(x),100 L\(x + 100),0 L\(x + 112),0 L\(x + 12),100 Z")) }
        case "checks": for row in 0..<8 { for col in 0..<8 where (row + col) % 2 == 1 { r(CGFloat(col) * 12.5, CGFloat(row) * 12.5, 12.5, 12.5) } }
        default: break
        }
        return path
    }
}

/// Pebble: a rounded square painted like the bot's blade, eyes showing its status.
struct Pebble: View {
    let agent: Agent?
    var status: AgentStatus = .idle
    var size: CGFloat = 36
    /// Vertical eye scale (1 open, ~0.1 shut); driven by AvatarMotion's blink.
    var eye: CGFloat = 1
    /// Eye (and eyewear) offset in 100-unit box coordinates: glances and the post-reply look.
    var look: CGSize = .zero

    var body: some View {
        let base = Bean.base(of: agent), pat = agent?.blade ?? "solid"
        let spec = agent?.avatar, big = size >= 22
        let ink = Bean.ink(base), baseC = Bean.color(base)
        Canvas { ctx, sz in
            ctx.scaleBy(x: sz.width / 100, y: sz.height / 100)
            let body = SVGPath.parse(Bean.shape)
            ctx.fill(body, with: .color(baseC))
            if pat != "solid" {
                ctx.drawLayer { l in
                    l.clip(to: body)
                    l.drawLayer { p in
                        p.fill(Bean.pattern(pat), with: .color(Bean.patternInk(base)))
                        p.drawLayer { e in
                            e.addFilter(.blur(radius: 2.5))
                            e.blendMode = .destinationOut
                            e.fill(Path(roundedRect: CGRect(x: 25, y: 31, width: 50, height: 30), cornerRadius: 15), with: .color(.black))
                        }
                    }
                }
            }
            ctx.fill(body, with: .linearGradient(Gradient(colors: [.white.opacity(0.14), .white.opacity(0)]), startPoint: .zero, endPoint: CGPoint(x: 0, y: 50)))
            ctx.stroke(body, with: .color(Bean.mix(base, to: 0, 0.2)), lineWidth: 1)
            if let spec, big { AvatarParts.chest(&ctx, spec, ink: ink, base: base) }
        }
        .overlay {
            Canvas { ctx, sz in
                ctx.scaleBy(x: sz.width / 100, y: sz.height / 100)
                ctx.translateBy(x: look.width, y: look.height)
                Self.eyes(&ctx, status, ink, baseC)
            }
            .scaleEffect(x: 1, y: eye, anchor: UnitPoint(x: 0.5, y: 0.46))
        }
        .overlay {
            if let spec, spec.eyewear != "none" || spec.hat != "none" {
                Canvas { ctx, sz in
                    ctx.scaleBy(x: sz.width / 100, y: sz.height / 100)
                    ctx.drawLayer { l in l.translateBy(x: look.width, y: look.height); AvatarParts.eyewear(&l, spec) }
                    AvatarParts.hat(&ctx, spec)
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityLabel(agent?.name ?? "Bot")
    }

    private static func eyes(_ ctx: inout GraphicsContext, _ st: AgentStatus, _ ink: Color, _ ring: Color) {
        let x = 50.0, y = 46.0, s = 1.25, d = 7.5 * s, r = 3.6 * s
        func dot(_ cx: Double, _ cy: Double, _ k: Double = 1) {
            let rect = CGRect(x: cx - r * k, y: cy - r * k, width: 2 * r * k, height: 2 * r * k)
            ctx.stroke(Path(ellipseIn: rect), with: .color(ring), lineWidth: 2.2 * s * 2)
            ctx.fill(Path(ellipseIn: rect), with: .color(ink))
        }
        switch st {
        case .idle:
            for cx in [x - d, x + d] {
                var p = Path(); p.move(to: CGPoint(x: cx - 3.6 * s, y: y)); p.addQuadCurve(to: CGPoint(x: cx + 3.6 * s, y: y), control: CGPoint(x: cx, y: y + 3 * s))
                ctx.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: 2.4 * s, lineCap: .round))
            }
        case .thinking: dot(x - d + 1.6 * s, y - 1.6 * s); dot(x + d + 1.6 * s, y - 1.6 * s)
        case .working:
            dot(x - d, y); dot(x + d, y)
            var p = Path()
            p.move(to: CGPoint(x: x - d - 4 * s, y: y - 7 * s)); p.addLine(to: CGPoint(x: x - d + 3 * s, y: y - 5.4 * s))
            p.move(to: CGPoint(x: x + d + 4 * s, y: y - 7 * s)); p.addLine(to: CGPoint(x: x + d - 3 * s, y: y - 5.4 * s))
            ctx.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: 2 * s, lineCap: .round))
        case .waiting: dot(x - d, y, 1.25); dot(x + d, y, 1.25)
        }
    }
}

/// The main Bot's mark: outline pebble in the accent color.
struct BoathouseMark: View {
    var size: CGFloat = 36
    var eye: CGFloat = 1
    var body: some View {
        ZStack {
            SVGShape(d: "M50,10 C82,10 90,18 90,50 C90,82 82,90 50,90 C18,90 10,82 10,50 C10,18 18,10 50,10 Z", box: 100).stroke(Theme.accent, style: StrokeStyle(lineWidth: size * 0.05, lineCap: .round))
            SVGShape(d: "M33 47q5-5 10 0M57 47q5-5 10 0", box: 100).stroke(Theme.accent, style: StrokeStyle(lineWidth: size * 0.05, lineCap: .round))
                .scaleEffect(x: 1, y: eye, anchor: UnitPoint(x: 0.5, y: 0.45))
        }
        .frame(width: size, height: size).accessibilityLabel("Boathouse")
    }
}

/// Expressive parts in the same 100-unit box as desktop's SVG. Layer order: body, glyph, accessory, eyes, eyewear, hat.
enum AvatarParts {
    static let stroke = StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round)
    static func accent(_ s: AvatarSpec) -> Color { Bean.color(AvatarSpec.accentHex(s.accent)) }

    /// Line glyphs on a 24 grid, drawn at 18 units at the lower chest.
    static let glyphs: [String: String] = [
        "briefcase": "M3 8h18v12H3z M9 8V5h6v3 M3 13h18", "envelope": "M3 5h18v14H3z M3 6l9 7 9-7", "terminal": "M4 6l6 6-6 6 M12 19h8",
        "cursor": "M5 3l14 7-6 2-2 6z", "calendar": "M4 5h16v15H4z M4 10h16 M8 3v4 M16 3v4", "chart": "M4 20V4 M4 20h16 M8 16v-4 M12 16V8 M16 16v-6",
        "book": "M4 5c4-1 6 0 8 2 2-2 4-3 8-2v14c-4-1-6 0-8 2-2-2-4-3-8-2z M12 7v14", "search": "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.5 15.5L21 21",
        "code": "M8 6l-6 6 6 6 M16 6l6 6-6 6", "camera": "M3 8h4l2-3h6l2 3h4v12H3z M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
        "music": "M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z", "heart": "M12 20C4 14 3 10 3 8a4.5 4.5 0 0 1 9-1.5A4.5 4.5 0 0 1 21 8c0 2-1 6-9 12z",
        "leaf": "M5 19C5 9 11 4 20 4c0 9-5 15-15 15z M5 19l8-8", "dollar": "M12 3v18 M16.5 7.5C15.5 6 14 5.5 12 5.5c-2.5 0-4.5 1.2-4.5 3.2 0 4.8 9 2.2 9 7 0 2-2 3.3-4.5 3.3-2 0-3.8-.7-4.8-2.2",
        "wrench": "M15 4a4.5 4.5 0 0 0-4 6L4 17l3 3 7-7a4.5 4.5 0 0 0 6-4l-3 3-3-1-1-3z", "chat": "M4 5h16v11H10l-5 4v-4H4z", "pen": "M4 20l1-5L16 4l4 4L9 19z M14 6l4 4",
        "globe": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18", "star": "M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.3L12 17l-5.6 3.2 1.2-6.3L3 9.6l6.3-.8z",
        "home": "M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6", "plane": "M21 3L3 11l7 3 3 7z M10 14l11-11", "cart": "M2 4h3l3 12h11l2-8H6 M9 20a1 1 0 1 0 0 .01 M17 20a1 1 0 1 0 0 .01",
        "shield": "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z",
    ]

    private static func fill(_ c: inout GraphicsContext, _ d: String, _ f: Color, _ line: Color, w: CGFloat = 1.5) {
        let p = SVGPath.parse(d)
        c.fill(p, with: .color(f)); c.stroke(p, with: .color(line), style: StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round))
    }
    private static func circle(_ c: inout GraphicsContext, _ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ f: Color?, _ line: Color?, w: CGFloat = 1.5) {
        let p = Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r))
        if let f { c.fill(p, with: .color(f)) }
        if let line { c.stroke(p, with: .color(line), style: StrokeStyle(lineWidth: w, lineCap: .round)) }
    }

    /// Glyph then accessory (dropped below 22pt by the caller).
    static func chest(_ c: inout GraphicsContext, _ s: AvatarSpec, ink: Color, base: UInt32) {
        let line = Bean.mix(base, to: 0, 0.35), a = accent(s), det = Bean.ink(AvatarSpec.accentHex(s.accent))
        if let d = glyphs[s.glyph] {
            c.drawLayer { l in
                l.translateBy(x: 41, y: 66); l.scaleBy(x: 0.75, y: 0.75)
                l.stroke(SVGPath.parse(d), with: .color(ink.opacity(0.6)), style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round))
            }
        }
        switch s.accessory {
        case "tie": fill(&c, "M46 56h8l-1 4h-6z", a, line); fill(&c, "M47 60h6l2.5 13L50 78l-5.5-5z", a, line)
        case "bowtie": fill(&c, "M50 60L39 54v12z M50 60l11-6v12z", a, line); circle(&c, 50, 60, 2.6, a, line)
        case "scarf": fill(&c, "M17 57Q50 70 83 57L84 65Q50 78 16 65Z", a, line); fill(&c, "M60 70l4 14 7-2-3-13z", a, line)
        case "badge": fill(&c, "M22 62h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H22a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z", a, line); c.stroke(SVGPath.parse("M24 67h9 M24 70.5h5"), with: .color(det), style: StrokeStyle(lineWidth: 1.4, lineCap: .round))
        case "pencil": fill(&c, "M74 62L88 46l4 4-14 16z", a, line); fill(&c, "M74 62l4 4-6 2z", Color(red: 0.96, green: 0.86, blue: 0.7), line, w: 1.2)
        case "mug": fill(&c, "M13 66h14v13a3 3 0 0 1-3 3H16a3 3 0 0 1-3-3z", a, line); c.stroke(SVGPath.parse("M27 69h2.5a3 3 0 0 1 0 7H27"), with: .color(line), style: StrokeStyle(lineWidth: 2, lineCap: .round))
        case "flower":
            for k in 0..<5 { let t = Double(k) * 2 * .pi / 5; circle(&c, 79 + 4.6 * cos(t), 70 + 4.6 * sin(t), 3.3, a, line, w: 1.2) }
            circle(&c, 79, 70, 2.6, Color(red: 0.94, green: 0.78, blue: 0.2), line, w: 1)
        case "lanyard": c.stroke(SVGPath.parse("M34 53L50 72L66 53"), with: .color(a), style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round)); fill(&c, "M45 72h10v9a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2z", .white.opacity(0.9), line)
        case "mic": circle(&c, 82, 64, 5.5, a, line); c.stroke(SVGPath.parse("M81 69.5L77 84"), with: .color(line), style: StrokeStyle(lineWidth: 3, lineCap: .round))
        default: break
        }
    }

    static func eyewear(_ c: inout GraphicsContext, _ s: AvatarSpec) {
        let ink = Color(red: 0x1B / 255, green: 0x1D / 255, blue: 0x22 / 255), a = accent(s), xs: [CGFloat] = [40.6, 59.4]
        let st = StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round)
        switch s.eyewear {
        case "round": for x in xs { circle(&c, x, 46, 7.2, nil, ink, w: 2.2) }; c.stroke(SVGPath.parse("M47.8 45.5Q50 43.8 52.2 45.5 M33.4 45L29 43.5 M66.6 45L71 43.5"), with: .color(ink), style: st)
        case "shades":
            for x in xs { let p = Path(roundedRect: CGRect(x: x - 8, y: 39.5, width: 16, height: 12), cornerRadius: 4); c.fill(p, with: .color(ink.opacity(0.9))); c.stroke(p, with: .color(ink), style: st) }
            c.stroke(SVGPath.parse("M48.6 43h2.8 M32.6 42L29 40.5 M67.4 42L71 40.5"), with: .color(ink), style: st)
        case "monocle": circle(&c, 59.4, 46, 8, nil, ink, w: 2.2); c.stroke(SVGPath.parse("M66 51.5Q72 60 68 70"), with: .color(ink.opacity(0.7)), style: StrokeStyle(lineWidth: 1.2, lineCap: .round))
        case "goggles":
            c.stroke(SVGPath.parse("M24 46H31.6 M68.4 46H76"), with: .color(a), style: StrokeStyle(lineWidth: 4, lineCap: .round))
            for x in xs { circle(&c, x, 46, 8.2, a.opacity(0.3), ink, w: 2.6) }; c.stroke(SVGPath.parse("M48.8 46h2.4"), with: .color(ink), style: st)
        case "square": for x in xs { c.stroke(Path(roundedRect: CGRect(x: x - 7.5, y: 40, width: 15, height: 12), cornerRadius: 2), with: .color(ink), style: st) }; c.stroke(SVGPath.parse("M48 44h4 M33 43L29 41.5 M67 43L71 41.5"), with: .color(ink), style: st)
        default: break
        }
    }

    static func hat(_ c: inout GraphicsContext, _ s: AvatarSpec) {
        let ink = Color(red: 0x1B / 255, green: 0x1D / 255, blue: 0x22 / 255), a = accent(s), det = Bean.ink(AvatarSpec.accentHex(s.accent))
        switch s.hat {
        case "cap": fill(&c, "M28 19Q29 3 50 3Q71 3 72 19z", a, ink); fill(&c, "M64 16h20a3 3 0 0 1 0 5H64z", a, ink)
        case "beanie": fill(&c, "M27 21Q27 5 50 5Q73 5 73 21z", a, ink); fill(&c, "M25 17h50a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H25a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z", a, ink); circle(&c, 50, 4, 4, a, ink)
        case "tophat": fill(&c, "M36 16V3a2 2 0 0 1 2-2h24a2 2 0 0 1 2 2v13z", a, ink); fill(&c, "M27 16h46a2.5 2.5 0 0 1 0 5H27a2.5 2.5 0 0 1 0-5z", a, ink); c.fill(Path(CGRect(x: 36.5, y: 11, width: 27, height: 4)), with: .color(det.opacity(0.7)))
        case "hardhat": fill(&c, "M28 20Q28 4 50 4Q72 4 72 20z", a, ink); fill(&c, "M23 17h54a2.5 2.5 0 0 1 0 5H23a2.5 2.5 0 0 1 0-5z", a, ink); fill(&c, "M46 4h8v14h-8z", a, ink, w: 1.2)
        case "chef":
            for (x, y, r) in [(38.0, 12.0, 8.0), (62.0, 12.0, 8.0), (50.0, 8.0, 9.0)] { circle(&c, x, y, r, a, ink) }
            fill(&c, "M38 14h24v9a2 2 0 0 1-2 2H40a2 2 0 0 1-2-2z", a, ink)
        case "gradcap": fill(&c, "M36 16v9q14 6 28 0v-9z", a, ink); fill(&c, "M50 3L82 13L50 23L18 13z", a, ink); c.stroke(SVGPath.parse("M78 14v10"), with: .color(det.opacity(0.8)), style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
        case "headphones":
            c.stroke(SVGPath.parse("M23 40Q22 5 50 5Q78 5 77 40"), with: .color(ink), style: StrokeStyle(lineWidth: 6, lineCap: .round)); c.stroke(SVGPath.parse("M23 40Q22 5 50 5Q78 5 77 40"), with: .color(a), style: StrokeStyle(lineWidth: 3.4, lineCap: .round))
            for x in [17.0, 74.0] { fill(&c, "M\(x) 36h9a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3V39a3 3 0 0 1 3-3z", a, ink) }
        case "beret": fill(&c, "M24 19Q21 6 46 4Q74 2 77 16Q58 24 24 19z", a, ink); c.stroke(SVGPath.parse("M46 4L46 1"), with: .color(ink), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
        case "crown": fill(&c, "M29 21L28 6L40 14L50 3L60 14L72 6L71 21z", a, ink); for x in [40.0, 50.0, 60.0] { circle(&c, x, 17, 1.7, det.opacity(0.85), nil) }
        case "party": fill(&c, "M35 20L50 1L65 20z", a, ink); c.stroke(SVGPath.parse("M42 12L58 15 M38.5 17L61 20"), with: .color(det.opacity(0.7)), style: StrokeStyle(lineWidth: 1.6, lineCap: .round)); circle(&c, 50, 2, 3, a, ink, w: 1.2)
        case "cowboy": fill(&c, "M33 17Q32 3 41 4Q50 9 59 4Q68 3 67 17z", a, ink); fill(&c, "M12 17Q30 24 50 19Q70 24 88 17Q89 13 82 14H18Q11 13 12 17z", a, ink)
        default: break
        }
    }
}

/// Which Bot's voice reply is playing right now (set by the call overlay), so its icon can pulse everywhere.
@MainActor @Observable
final class SpeakingNow {
    static let shared = SpeakingNow()
    var agentId: String?
}

/// One animated value set per icon; SwiftUI keyframes drive it, no per-icon timers.
struct AvatarPose {
    var y: CGFloat = 0
    var sx: CGFloat = 1
    var sy: CGFloat = 1
    var eye: CGFloat = 1
    var lx: CGFloat = 0
    var ly: CGFloat = 0
}

/// Bot avatar: Pebble (or the Boathouse mark for the main Bot), moving by state like desktop: idle blinks every 3–6s,
/// thinking bobs, working rows, waiting hops, talking pulses. Reduce Motion shows it still.
struct BotAvatar: View {
    let agent: Agent?
    var size: CGFloat = 32
    @Environment(\.accessibilityReduceMotion) private var reduce
    /// True for ~1.2s after busy -> idle: eyes glance down-right at the reply.
    @State private var replyLook = false
    /// Idle-only state: eyes shut for a blink, and the glance offset during the glance window.
    @State private var shut = false
    @State private var idleLook = CGSize.zero

    var body: some View {
        let status = agent?.status ?? .idle
        let talking = agent != nil && SpeakingNow.shared.agentId == agent?.id
        let anim = AvatarAnim.of(status, talking: talking, reduced: reduce)
        let seed = agent?.id ?? agent?.name ?? "bot"
        let period = AvatarAnim.blinkPeriod(seed: seed), glance = AvatarAnim.glance(seed: seed)
        Group {
            if anim == .none {
                face(AvatarPose())
            } else if anim == .blink {
                // Idle bots (most of a list) draw once and only re-render for the 0.2 s of each blink.
                face(AvatarPose(eye: shut ? 0.1 : 1, lx: idleLook.width, ly: idleLook.height))
                    .task(id: period) {
                        // Same beat as AvatarAnim.glance: blink, glance 0.5s later (~1.15s), closing blink at cycle end.
                        func blink() async { shut = true; try? await Task.sleep(for: .milliseconds(180)); shut = false }
                        while !Task.isCancelled {
                            try? await Task.sleep(for: .seconds(max(0.1, glance.blinkAt - 0.18)))
                            await blink()
                            try? await Task.sleep(for: .milliseconds(500))
                            withAnimation(.easeInOut(duration: 0.25)) { idleLook = CGSize(width: glance.dx, height: glance.dy) }
                            try? await Task.sleep(for: .milliseconds(1150))
                            withAnimation(.easeInOut(duration: 0.25)) { idleLook = .zero }
                            try? await Task.sleep(for: .seconds(max(0.1, glance.cycle - glance.blinkAt - 1.65 - 0.18)))
                            await blink()
                        }
                    }
            } else {
                Color.clear.keyframeAnimator(initialValue: AvatarPose(), repeating: true) { _, p in
                    face(p)
                } keyframes: { _ in
                    let k = Self.plan(anim, period: period, glance: glance, size: size)
                    KeyframeTrack(\.y) { CubicKeyframe(k.y[0].0, duration: k.y[0].1); CubicKeyframe(k.y[1].0, duration: k.y[1].1); CubicKeyframe(k.y[2].0, duration: k.y[2].1) }
                    KeyframeTrack(\.sx) { CubicKeyframe(k.sx[0].0, duration: k.sx[0].1); CubicKeyframe(k.sx[1].0, duration: k.sx[1].1); CubicKeyframe(k.sx[2].0, duration: k.sx[2].1) }
                    KeyframeTrack(\.sy) { CubicKeyframe(k.sy[0].0, duration: k.sy[0].1); CubicKeyframe(k.sy[1].0, duration: k.sy[1].1); CubicKeyframe(k.sy[2].0, duration: k.sy[2].1) }
                    KeyframeTrack(\.eye) { LinearKeyframe(k.eye[0].0, duration: k.eye[0].1); LinearKeyframe(k.eye[1].0, duration: k.eye[1].1); LinearKeyframe(k.eye[2].0, duration: k.eye[2].1); LinearKeyframe(k.eye[3].0, duration: k.eye[3].1); LinearKeyframe(k.eye[4].0, duration: k.eye[4].1); LinearKeyframe(k.eye[5].0, duration: k.eye[5].1) }
                    KeyframeTrack(\.lx) { CubicKeyframe(k.lx[0].0, duration: k.lx[0].1); CubicKeyframe(k.lx[1].0, duration: k.lx[1].1); CubicKeyframe(k.lx[2].0, duration: k.lx[2].1); CubicKeyframe(k.lx[3].0, duration: k.lx[3].1); CubicKeyframe(k.lx[4].0, duration: k.lx[4].1) }
                    KeyframeTrack(\.ly) { CubicKeyframe(k.ly[0].0, duration: k.ly[0].1); CubicKeyframe(k.ly[1].0, duration: k.ly[1].1); CubicKeyframe(k.ly[2].0, duration: k.ly[2].1); CubicKeyframe(k.ly[3].0, duration: k.ly[3].1); CubicKeyframe(k.ly[4].0, duration: k.ly[4].1) }
                }
                .id(anim)
            }
        }
        .frame(width: size, height: size)
        .onChange(of: status) { old, new in
            guard !reduce, AvatarAnim.finishedWork(from: old, to: new) else { return }
            replyLook = true
            Task { try? await Task.sleep(for: .seconds(AvatarAnim.afterReply.seconds)); replyLook = false }
        }
    }

    @ViewBuilder private func face(_ p: AvatarPose) -> some View {
        Group {
            if agent?.isMain == true { BoathouseMark(size: size, eye: p.eye) } else { Pebble(agent: agent, status: agent?.status ?? .idle, size: size, eye: p.eye, look: CGSize(width: p.lx + (replyLook ? AvatarAnim.afterReply.dx : 0), height: p.ly + (replyLook ? AvatarAnim.afterReply.dy : 0))).animation(.easeInOut(duration: 0.25), value: replyLook) }
        }
        .scaleEffect(x: p.sx, y: p.sy, anchor: .bottom)
        .offset(y: p.y)
    }

    /// Three (value, seconds) steps per motion channel (eye: six, lx/ly: five); a channel that stays at rest just holds its value.
    typealias Steps = [(CGFloat, Double)]
    static func plan(_ a: AvatarAnim, period: Double, glance g: AvatarAnim.Glance, size: CGFloat) -> (y: Steps, sx: Steps, sy: Steps, eye: Steps, lx: Steps, ly: Steps) {
        let u = size / 36, rest: Steps = [(0, 0.1), (0, 0.1), (0, 0.1)], one: Steps = [(1, 0.1), (1, 0.1), (1, 0.1)]
        let q = CGFloat(AvatarAnim.squint(a)), pad: Steps = [(q, 0.1), (q, 0.1), (q, 0.1), (q, 0.1), (q, 0.1), (q, 0.1)], still: Steps = [(0, 0.1), (0, 0.1), (0, 0.1), (0, 0.1), (0, 0.1)]
        switch a {
        case .blink:
            // blink at blinkAt, glance 0.5s later, closing blink at the end of the cycle.
            let b = g.blinkAt, gv = (CGFloat(g.dx), CGFloat(g.dy)), rest2 = g.cycle - b - 0.5 - 1.4 - 0.28
            let eye: Steps = [(1, b - 0.18), (0.1, 0.08), (1, 0.1 + 1.9 + rest2), (1, 0.01), (0.1, 0.08), (1, 0.1)]
            return (rest, one, one, eye, [(0, b + 0.5), (gv.0, 0.25), (gv.0, 0.9), (0, 0.25), (0, rest2 + 0.28 + 0.18)], [(0, b + 0.5), (gv.1, 0.25), (gv.1, 0.9), (0, 0.25), (0, rest2 + 0.28 + 0.18)])
        case .bob: return ([(-1.5 * u, 1.2), (0, 1.2), (0, 0.01)], one, one, pad, still, still)
        case .row: return (rest, [(1.06, 0.36), (0.97, 0.3), (1, 0.54)], [(0.92, 0.36), (1.04, 0.3), (1, 0.54)], pad, still, still)
        case .hop: return ([(-4 * u, 0.25), (0, 0.25), (0, 1.3)], one, one, pad, still, still)
        case .talk: return (rest, [(1.05, 0.45), (1, 0.45), (1, 0.01)], [(1.05, 0.45), (1, 0.45), (1, 0.01)], pad, still, still)
        case .none: return (rest, one, one, pad, still, still)
        }
    }
}

/// iPhone-folder style crew icon: frosted squircle with a 2x2 (up to 4) or 3x3 (5+, first 9) grid of member avatars; no members shows the group icon.
struct CrewAvatar: View {
    let members: [Agent]
    var size: CGFloat = 32

    var body: some View {
        let n = min(members.count, 9), cols = n > 4 ? 3 : 2, pad = size * 0.14, gap = size * 0.06
        let cell = (size - 2 * pad - CGFloat(cols - 1) * gap) / CGFloat(cols)
        let shape = RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
        ZStack {
            if n == 0 { BHIcon(name: "usersGroup", size: size * 0.5).foregroundStyle(Theme.text3) } else {
                VStack(spacing: gap) {
                    ForEach(0..<cols, id: \.self) { r in
                        HStack(spacing: gap) {
                            ForEach(0..<cols, id: \.self) { c in
                                let i = r * cols + c
                                if i < n { BotAvatar(agent: members[i], size: cell) } else { Color.clear.frame(width: cell, height: cell) }
                            }
                        }
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .background(Theme.surface2, in: shape)
        .overlay(shape.strokeBorder(Theme.text3.opacity(0.25), lineWidth: 0.5))
        .accessibilityHidden(true)
    }
}

/// Compact overlapping avatars of the bots in a group chat.
struct AvatarStack: View {
    let members: [Agent]
    var size: CGFloat = 20
    var limit = 4
    var body: some View {
        HStack(spacing: -size * 0.35) {
            ForEach(Array(members.prefix(limit))) { a in
                BotAvatar(agent: a, size: size)
                    .overlay(Circle().strokeBorder(Theme.bg, lineWidth: 1.5))
            }
            if members.count > limit {
                Text("+\(members.count - limit)").font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(Theme.text3)
                    .frame(width: size, height: size).background(Theme.surface2, in: Circle())
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(members.map(\.name).joined(separator: ", "))
        .accessibilityIdentifier("crewMemberStack")
    }
}
