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
        }
        .overlay {
            Canvas { ctx, sz in
                ctx.scaleBy(x: sz.width / 100, y: sz.height / 100)
                Self.eyes(&ctx, status, ink, baseC)
            }
            .scaleEffect(x: 1, y: eye, anchor: UnitPoint(x: 0.5, y: 0.46))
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
}

/// Bot avatar: Pebble (or the Boathouse mark for the main Bot), moving by state like desktop: idle blinks every 3–6s,
/// thinking bobs, working rows, waiting hops, talking pulses. Reduce Motion shows it still.
struct BotAvatar: View {
    let agent: Agent?
    var size: CGFloat = 32
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var shut = false

    var body: some View {
        let status = agent?.status ?? .idle
        let talking = agent != nil && SpeakingNow.shared.agentId == agent?.id
        let anim = AvatarAnim.of(status, talking: talking, reduced: reduce)
        let period = AvatarAnim.blinkPeriod(seed: agent?.id ?? agent?.name ?? "bot")
        Group {
            if anim == .none {
                face(AvatarPose())
            } else if anim == .blink {
                // Idle bots (most of a list) draw once and only re-render for the 0.2 s of each blink.
                face(AvatarPose(eye: shut ? 0.1 : 1))
                    .task(id: period) {
                        while !Task.isCancelled {
                            try? await Task.sleep(for: .seconds(period - 0.18))
                            shut = true
                            try? await Task.sleep(for: .milliseconds(180))
                            shut = false
                        }
                    }
            } else {
                Color.clear.keyframeAnimator(initialValue: AvatarPose(), repeating: true) { _, p in
                    face(p)
                } keyframes: { _ in
                    let k = Self.plan(anim, period: period, size: size)
                    KeyframeTrack(\.y) { CubicKeyframe(k.y[0].0, duration: k.y[0].1); CubicKeyframe(k.y[1].0, duration: k.y[1].1); CubicKeyframe(k.y[2].0, duration: k.y[2].1) }
                    KeyframeTrack(\.sx) { CubicKeyframe(k.sx[0].0, duration: k.sx[0].1); CubicKeyframe(k.sx[1].0, duration: k.sx[1].1); CubicKeyframe(k.sx[2].0, duration: k.sx[2].1) }
                    KeyframeTrack(\.sy) { CubicKeyframe(k.sy[0].0, duration: k.sy[0].1); CubicKeyframe(k.sy[1].0, duration: k.sy[1].1); CubicKeyframe(k.sy[2].0, duration: k.sy[2].1) }
                    KeyframeTrack(\.eye) { LinearKeyframe(k.eye[0].0, duration: k.eye[0].1); LinearKeyframe(k.eye[1].0, duration: k.eye[1].1); LinearKeyframe(k.eye[2].0, duration: k.eye[2].1) }
                }
                .id(anim)
            }
        }
        .frame(width: size, height: size)
    }

    @ViewBuilder private func face(_ p: AvatarPose) -> some View {
        Group {
            if agent?.isMain == true { BoathouseMark(size: size, eye: p.eye) } else { Pebble(agent: agent, status: agent?.status ?? .idle, size: size, eye: p.eye) }
        }
        .scaleEffect(x: p.sx, y: p.sy, anchor: .bottom)
        .offset(y: p.y)
    }

    /// Three (value, seconds) steps per channel; a channel that stays at rest just holds its value.
    typealias Steps = [(CGFloat, Double)]
    static func plan(_ a: AvatarAnim, period: Double, size: CGFloat) -> (y: Steps, sx: Steps, sy: Steps, eye: Steps) {
        let u = size / 36, rest: Steps = [(0, 0.1), (0, 0.1), (0, 0.1)], one: Steps = [(1, 0.1), (1, 0.1), (1, 0.1)]
        switch a {
        case .blink: return (rest, one, one, [(1, period - 0.18), (0.1, 0.08), (1, 0.1)])
        case .bob: return ([(-1.5 * u, 1.2), (0, 1.2), (0, 0.01)], one, one, one)
        case .row: return (rest, [(1.06, 0.36), (0.97, 0.3), (1, 0.54)], [(0.92, 0.36), (1.04, 0.3), (1, 0.54)], one)
        case .hop: return ([(-4 * u, 0.25), (0, 0.25), (0, 1.3)], one, one, one)
        case .talk: return (rest, [(1.05, 0.45), (1, 0.45), (1, 0.01)], [(1.05, 0.45), (1, 0.45), (1, 0.01)], one)
        case .none: return (rest, one, one, one)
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
