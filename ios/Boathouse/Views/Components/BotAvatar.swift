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

    static let shape = "M50,6 C70,6 94,30 94,50 C94,70 70,94 50,94 C30,94 6,70 6,50 C6,30 30,6 50,6 Z"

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

    var body: some View {
        let base = Bean.base(of: agent), pat = agent?.blade ?? "solid"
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
            Self.eyes(&ctx, status, ink, baseC)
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
    var body: some View {
        ZStack {
            SVGShape(d: "M50,10 C68,10 90,32 90,50 C90,68 68,90 50,90 C32,90 10,68 10,50 C10,32 32,10 50,10 Z", box: 100).stroke(Theme.accent, style: StrokeStyle(lineWidth: size * 0.05, lineCap: .round))
            SVGShape(d: "M33 47q5-5 10 0M57 47q5-5 10 0", box: 100).stroke(Theme.accent, style: StrokeStyle(lineWidth: size * 0.05, lineCap: .round))
        }
        .frame(width: size, height: size).accessibilityLabel("Boathouse")
    }
}

/// Port of botid.ts `badgeFor` (override, then name/role keywords, then plugins, then instruction keywords).
enum RoleBadgeID {
    static let table: [(id: String, plugins: [String], re: String, icon: String)] = [
        ("money", [], "\\b(invoices?|budgets?|bank(ing)?|money|financ\\w*|expenses?|payments?|accounting|bookkeeping|taxes)\\b", "money"),
        ("meetings", ["voice"], "\\b(meetings?|minutes|transcripts?|standups?)\\b", "mic"),
        ("imessage", [], "\\b(imessage|text messages?|sms|texts)\\b", "chat"),
        ("mail", ["google"], "\\b(e-?mails?|inbox|gmail|newsletters?)\\b", "mail"),
        ("calendar", ["google"], "\\b(calendar|schedul\\w*|appointments?|agenda)\\b", "calendar"),
        ("research", ["web"], "\\b(research\\w*|web search|look ?up)\\b", "search"),
        ("code", ["code"], "\\b(code|coding|programming|developer|typescript|python|bugs?)\\b", "code"),
        ("files", ["files"], "\\b(files?|documents?|spreadsheets?|pdfs?)\\b", "folder"),
        ("computer", ["computer", "mac"], "\\b(computer|terminal|shell)\\b", "computer"),
    ]
    private static func hit(_ re: String, _ s: String) -> Bool { s.range(of: re, options: [.regularExpression, .caseInsensitive]) != nil }

    /// Icon name for the corner badge, or nil.
    static func icon(for a: Agent) -> String? {
        if a.badge == "none" || a.isMain == true { return nil }
        if let b = a.badge, let t = table.first(where: { $0.id == b }) { return t.icon }
        let head = "\(a.name) \(a.role ?? "")", plugins = a.plugins ?? []
        return (table.first { hit($0.re, head) } ?? table.first { $0.plugins.contains { plugins.contains($0) } } ?? table.first { hit($0.re, a.instructions ?? "") })?.icon
    }
}

/// Bot avatar: Pebble (or the Boathouse mark for the main Bot) with its corner role badge at 24pt and up.
struct BotAvatar: View {
    let agent: Agent?
    var size: CGFloat = 32
    var badge = true

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            if agent?.isMain == true { BoathouseMark(size: size) } else { Pebble(agent: agent, status: agent?.status ?? .idle, size: size) }
            if badge, size >= 24, let a = agent, let icon = RoleBadgeID.icon(for: a) {
                let d = min(22, max(14, (size * 0.42).rounded()))
                ZStack {
                    Circle().fill(Theme.surface2)
                    Circle().strokeBorder(Theme.borderStrong, lineWidth: 1)
                    BHIcon(name: icon, size: (d * 0.68).rounded()).foregroundStyle(Theme.text2)
                }
                .frame(width: d, height: d).offset(x: -3, y: 3)
            }
        }
        .frame(width: size, height: size)
    }
}
