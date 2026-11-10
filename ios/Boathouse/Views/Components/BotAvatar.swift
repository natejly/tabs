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

/// Pebble: the Bot's character, drawn from the same SVG parts as desktop (AvatarArt is generated from them). Mirrors components/Pebble.tsx.
struct Pebble: View {
    let agent: Agent?
    var status: AgentStatus = .idle
    var size: CGFloat = 36
    /// Vertical eye scale (1 open, ~0.1 shut); driven by AvatarMotion's blink.
    var eye: CGFloat = 1
    /// Eye (and eyewear) offset in 100-unit box coordinates: glances and the post-reply look.
    var look: CGSize = .zero

    var body: some View {
        let base = Bean.base(of: agent), pat = agent?.blade ?? "solid", spec = agent?.avatar ?? AvatarSpec()
        let big = size >= 22, status = status, eye = eye, look = look
        Canvas { ctx, sz in
            ctx.scaleBy(x: sz.width / 100, y: sz.height / 100)
            PebbleArt.draw(&ctx, spec, base: base, pattern: pat, status: status, detail: big, eye: eye, look: look)
        }
        .frame(width: size, height: size)
        .accessibilityLabel(agent?.name ?? "Bot")
    }
}

/// Colors a part's placeholders resolve to.
private struct PartColors: Hashable {
    let ac, ink, ring, hi, base, deco: String
    init(_ s: AvatarSpec, base b: UInt32) {
        let inkH = Bean.lum(b) < 0.25 ? UInt32(0xF7F5EE) : UInt32(0x1B1D22)
        ac = SVGScene.hex(AvatarSpec.accentHex(s.accent)); ink = SVGScene.hex(inkH); ring = SVGScene.hex(b); base = ring
        hi = inkH == 0xF7F5EE ? ring : "#ffffff"
        let c = Bean.rgb(b); deco = SVGScene.hex((UInt32(c.0 * 0.7) << 16) | (UInt32(c.1 * 0.7) << 8) | UInt32(c.2 * 0.7))
    }
    func apply(_ t: String) -> String {
        t.replacingOccurrences(of: "@AC@", with: ac).replacingOccurrences(of: "@INK@", with: ink).replacingOccurrences(of: "@RING@", with: ring)
            .replacingOccurrences(of: "@HI@", with: hi).replacingOccurrences(of: "@BASE@", with: base).replacingOccurrences(of: "@DECO@", with: deco)
    }
}

/// The 100-unit drawing: layer order is background tile, hood back, body, pattern, outfit, glyph, accessory, blush, face, eyewear, hat, prop, badge.
enum PebbleArt {
    static let shapes: [String: Path] = [
        "pebble": SVGPath.parse("M50,6 C80,6 94,18 94,50 C94,82 80,94 50,94 C20,94 6,82 6,50 C6,18 20,6 50,6 Z"),
        "round": SVGPath.parse("M50,6 C74.3,6 94,25.7 94,50 C94,74.3 74.3,94 50,94 C25.7,94 6,74.3 6,50 C6,25.7 25.7,6 50,6 Z"),
        "bean": SVGPath.parse("M50,6 C72,6 84,16 85,38 C86,50 94,58 94,72 C94,87 78,94 50,94 C22,94 6,87 6,72 C6,58 14,50 15,38 C16,16 28,6 50,6 Z"),
        "blob": SVGPath.parse("M52,6 C82,7 95,24 93,52 C91,81 77,94 47,94 C17,94 5,79 7,48 C9,19 24,5 52,6 Z"),
    ]
    private static let bgScale = CGAffineTransform(translationX: 50, y: 53).scaledBy(x: 0.84, y: 0.84).translatedBy(x: -50, y: -53)
    private static let rightSide: Set<String> = ["badge", "lanyard", "pencil", "mug", "scarf"]
    private static let photos = NSCache<NSString, UIImage>()

    private static func part(_ table: String, _ id: String, _ src: [String: String], _ c: PartColors) -> [SVGNode] {
        guard let t = src[id] else { return [] }
        return SVGScene.nodes(key: "\(table):\(id)|\(c.hashValue)", c.apply(t))
    }
    private static func glyphSpot(_ acc: String, _ prop: String) -> (Double, Double, Double)? {
        if prop != "none" { return ["none", "bowtie", "scarf", "pencil", "mug"].contains(acc) ? (37, 77, 0.8) : nil }
        return acc == "tie" ? (69, 75, 0.78) : acc == "badge" || acc == "lanyard" ? (31, 75, 0.78) : (50, 74, 1)
    }

    static func photo(_ url: String) -> UIImage? {
        let key = "\(url.count)-\(url.hashValue)" as NSString
        if let hit = photos.object(forKey: key) { return hit }
        guard let comma = url.firstIndex(of: ","), let d = Data(base64Encoded: String(url[url.index(after: comma)...])), let img = UIImage(data: d) else { return nil }
        photos.setObject(img, forKey: key)
        return img
    }

    static func draw(_ ctx: inout GraphicsContext, _ av: AvatarSpec, base: UInt32, pattern pat: String, status: AgentStatus, detail: Bool, eye: CGFloat, look: CGSize) {
        let c = PartColors(av, base: base), baseC = Bean.color(base)
        let body = shapes[av.shape] ?? shapes["pebble"]!
        let env = SVGDrawEnv(eye: eye, look: look, body: body)
        let hasPhoto = av.photo != nil, photo = av.photo.flatMap(Self.photo)
        let bg = detail && av.background != "none" && !hasPhoto
        if bg {
            SVGScene.draw(part("bg", av.background, AvatarArt.backgrounds, c), &ctx, env)
            ctx.concatenate(bgScale)
        }
        if av.hat == "hood" && !hasPhoto { SVGScene.draw(SVGScene.nodes(key: "hoodBack|\(c.hashValue)", c.apply(AvatarArt.hoodBack)), &ctx, env) }
        ctx.fill(body, with: .color(baseC))
        let edge = Bean.mix(base, to: 0, 0.2)
        if let photo {
            ctx.drawLayer { l in
                l.clip(to: body)
                if let img = Optional(l.resolve(Image(uiImage: photo))) {
                    let k = max(88 / photo.size.width, 88 / photo.size.height), w = photo.size.width * k, h = photo.size.height * k
                    l.draw(img, in: CGRect(x: 50 - w / 2, y: 50 - h / 2, width: w, height: h))
                }
            }
            if status != .idle { ctx.stroke(body, with: .color((status == .waiting ? Theme.warn : Theme.accent).opacity(0.95)), lineWidth: 5) }
            ctx.stroke(body, with: .color(edge), lineWidth: 1)
            if detail { SVGScene.draw(part("badge", av.badge, AvatarArt.badges, c), &ctx, env) }
            return
        }
        if pat != "solid" {
            ctx.drawLayer { l in
                l.clip(to: body)
                l.drawLayer { p in
                    p.fill(Bean.pattern(pat), with: .color(Bean.patternInk(base)))
                    p.drawLayer { e in
                        e.addFilter(.blur(radius: 2.5))
                        e.blendMode = .destinationOut
                        e.fill(Path(roundedRect: CGRect(x: 22, y: 33, width: 56, height: 34), cornerRadius: 17), with: .color(.black))
                    }
                }
            }
        }
        ctx.fill(body, with: .linearGradient(Gradient(colors: [.white.opacity(0.16), .white.opacity(0)]), startPoint: CGPoint(x: 0, y: 6), endPoint: CGPoint(x: 0, y: 50)))
        ctx.stroke(body, with: .color(edge), lineWidth: 1)
        if detail {
            if av.outfit != "none" { ctx.drawLayer { l in l.clip(to: body); SVGScene.draw(part("outfit", av.outfit, AvatarArt.outfits, c), &l, env) } }
            if let g = AvatarArt.glyphs[av.glyph], let (x, y, k) = glyphSpot(av.accessory, av.prop) {
                let svg = "<g transform=\"translate(\(x) \(y)) scale(\(k))\" stroke=\"@INK@\" stroke-width=\"2.3\" opacity=\".62\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\">\(g)</g>"
                SVGScene.draw(SVGScene.nodes(key: "glyph:\(av.glyph):\(x)|\(c.hashValue)", c.apply(svg)), &ctx, env)
            }
            let mirrored = av.prop != "none" && rightSide.contains(av.accessory)
            SVGScene.draw(part(mirrored ? "accM" : "acc", av.accessory, mirrored ? AvatarArt.accessoriesMirrored : AvatarArt.accessories, c), &ctx, env)
            if av.blush {
                var bl = ctx; bl.opacity = 0.5
                let pink = Color(red: 1, green: 0x6F / 255, blue: 0x8F / 255)
                for x in [30.5, 69.5] { bl.fill(Path(ellipseIn: CGRect(x: x - 5.6, y: 56 - 3.4, width: 11.2, height: 6.8)), with: .color(pink)) }
            }
        }
        let fk = status == .idle ? "idle:" + (AvatarSpec.expressions.contains(av.expression) ? av.expression : "auto") : status.rawValue
        let key = (detail ? "" : "nd:") + fk
        SVGScene.draw(part("face", key, AvatarArt.faces, c), &ctx, env)
        if av.eyewear == "monocle" && av.accent == "white" { SVGScene.draw(SVGScene.nodes(key: "monocleW|\(c.hashValue)", c.apply(AvatarArt.monocleWhite)), &ctx, env) }
        else { SVGScene.draw(part("eyewear", av.eyewear, AvatarArt.eyewear, c), &ctx, env) }
        SVGScene.draw(part("hat", av.hat, AvatarArt.hats, c), &ctx, env)
        if detail {
            SVGScene.draw(part("prop", av.prop, AvatarArt.props, c), &ctx, env)
            SVGScene.draw(part("badge", av.badge, AvatarArt.badges, c), &ctx, env)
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
    /// Idle bob (desktop pb-bob: up 3 units and back every ~4s); only big icons bob, a list of tiny ones stays still.
    @State private var bobUp = false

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
                face(AvatarPose(y: bobUp ? -min(3, size * 0.08) : 0, eye: shut ? 0.1 : 1, lx: idleLook.width, ly: idleLook.height))
                    .task(id: period) {
                        guard size >= 40 else { return }
                        let half = period * 0.85 / 2
                        while !Task.isCancelled {
                            withAnimation(.easeInOut(duration: half)) { bobUp.toggle() }
                            try? await Task.sleep(for: .seconds(half))
                        }
                    }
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

/// Presence avatar: the Pebble posed by `AvatarMood`, with volume shading, a slow head turn and a symbol mark for moods that
/// have no face of their own. Still under Reduce Motion. Display only.
/// The animated-avatar preference: on unless the owner turned it off on this phone.
enum PresencePref { static let key = "avatar.presence"; static let on = true }

struct MoodAvatar: View {
    let agent: Agent?
    var size: CGFloat = 32
    var entries: [Entry] = []
    var needsApproval = false
    /// Pins the mood (gallery); otherwise it is derived from the transcript and status.
    var fixed: AvatarMood?
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var turn = false
    @State private var tick = false
    @State private var finishedAt: Date?

    private static let marks: [AvatarMood: (symbol: String, label: String)] = [
        .error: ("exclamationmark.triangle.fill", "hit an error"), .sad: ("cloud.rain.fill", "a step was declined or failed"),
        .approval: ("hand.raised.fill", "waiting for your approval"), .listening: ("ear.fill", "listening"), .speaking: ("speaker.wave.2.fill", "speaking"),
    ]
    private static let labels: [AvatarMood: String] = [
        .idle: "idle", .thinking: "thinking", .working: "working", .celebrating: "finished the task", .surprised: "surprised", .sleeping: "asleep",
    ]

    /// Existing AvatarSpec expressions stand in for moods without a status face.
    private static func posed(_ agent: Agent?, _ mood: AvatarMood) -> Agent? {
        guard var a = agent, let x = [AvatarMood.sleeping: "sleepy", .surprised: "surprised", .celebrating: "starry"][mood] else { return agent }
        var av = a.avatar ?? AvatarSpec(); av.expression = x; a.avatar = av; return a
    }

    var body: some View {
        let _ = tick
        let status = agent?.status ?? .idle
        let res = fixed.map { AvatarMood.Result(mood: $0, until: nil) }
            ?? AvatarMood.of(status: status, needsApproval: needsApproval, entries: entries, talking: agent != nil && SpeakingNow.shared.agentId == agent?.id, finishedAt: finishedAt)
        let mood = res.mood
        let a = Self.posed(agent, mood)
        let face: AgentStatus = mood == .approval ? .waiting : mood == .working ? .working : mood == .thinking ? .thinking : .idle
        let body = PebbleArt.shapes[a?.avatar?.shape ?? "pebble"] ?? PebbleArt.shapes["pebble"]!
        let still = reduce || mood == .sleeping
        ZStack(alignment: .bottomTrailing) {
            Group {
                if a?.isMain == true { BoathouseMark(size: size, eye: 1) } else { Pebble(agent: a, status: face, size: size) }
            }
            .overlay {
                Canvas { ctx, sz in
                    ctx.scaleBy(x: sz.width / 100, y: sz.height / 100)
                    ctx.clip(to: body)
                    ctx.fill(body, with: .radialGradient(Gradient(colors: [.clear, .black.opacity(0.22)]), center: CGPoint(x: 38, y: 34), startRadius: 20, endRadius: 80))
                    ctx.fill(Path(ellipseIn: CGRect(x: 24, y: 18, width: 26, height: 14)), with: .color(.white.opacity(0.28)))
                }
            }
            .rotation3DEffect(.degrees(still ? 0 : turn ? 8 : -8), axis: (x: 0, y: 1, z: 0))
            if let m = Self.marks[mood] {
                Image(systemName: m.symbol).font(.system(size: size * 0.2, weight: .bold)).foregroundStyle(.white)
                    .frame(width: size * 0.4, height: size * 0.4).background(mood == .error ? Theme.bad : mood == .approval ? Theme.warn : Theme.accent, in: Circle())
            }
        }
        .frame(width: size, height: size)
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(agent?.name ?? "Bot"): \(Self.marks[mood]?.label ?? Self.labels[mood] ?? "idle")")
        .onAppear { if !reduce { withAnimation(.easeInOut(duration: 3).repeatForever(autoreverses: true)) { turn = true } } }
        .onChange(of: status) { old, new in if AvatarAnim.finishedWork(from: old, to: new) { finishedAt = Date() } }
        // One wake-up when a time window ends, no polling.
        .task(id: res.until) {
            guard let u = res.until, u > Date() else { return }
            try? await Task.sleep(for: .seconds(u.timeIntervalSinceNow + 0.05))
            if !Task.isCancelled { tick.toggle() }
        }
    }
}

#if DEBUG
/// Launch with `-avatarGallery` to see every avatar part (compare with docs/branding/avatar-archetypes.png).
struct AvatarGallery: View {
    private func bot(_ i: Int, _ f: (inout AvatarSpec) -> Void) -> Agent {
        var s = AvatarSpec(accent: "gold"); f(&s)
        let colors = Bean.colors.map { String(format: "#%06X", $0.hex) }
        var a = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"g\#(i)","name":"G","color":"\#(colors[i % colors.count])"}"#.utf8))
        a.avatar = s; return a
    }
    private func row(_ title: String, _ ids: [String], size: CGFloat = 56, _ f: @escaping (inout AvatarSpec, String) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption.bold())
            LazyVGrid(columns: [GridItem(.adaptive(minimum: size + 6))], alignment: .leading, spacing: 8) { ForEach(Array(ids.enumerated()), id: \.offset) { i, id in BotAvatar(agent: bot(i) { f(&$0, id) }, size: size) } }
        }
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                row("Hats", Array(AvatarSpec.hats.dropFirst())) { $0.hat = $1 }
                row("Expressions", AvatarSpec.expressions) { $0.expression = $1; $0.accent = "blue" }
                row("Shapes", AvatarSpec.shapes) { $0.shape = $1; $0.hat = "beret"; $0.eyewear = "round" }
                row("Eyewear", Array(AvatarSpec.eyewears.dropFirst())) { $0.eyewear = $1 }
                row("Props", Array(AvatarSpec.props.dropFirst())) { $0.prop = $1 }
                row("Outfits", Array(AvatarSpec.outfits.dropFirst())) { $0.outfit = $1; $0.accessory = "bowtie" }
                row("Accessories", Array(AvatarSpec.accessories.dropFirst())) { $0.accessory = $1; $0.glyph = "code" }
                row("Badges", Array(AvatarSpec.badges.dropFirst())) { $0.badge = $1 }
                row("Backgrounds", Array(AvatarSpec.backgrounds.dropFirst())) { $0.background = $1; $0.outfit = "labcoat"; $0.prop = "magnifier"; $0.eyewear = "square" }
                row("Looks (coder, researcher, chef, ops)", ["a", "b", "c", "d"]) { s, id in
                    switch id {
                    case "a": s = AvatarSpec(glyph: "code", hat: "none", eyewear: "round", accessory: "none", accent: "purple"); s.outfit = "hoodie"; s.prop = "laptop"
                    case "b": s = AvatarSpec(glyph: "search", hat: "none", eyewear: "square", accessory: "none", accent: "blue"); s.outfit = "labcoat"; s.prop = "magnifier"
                    case "c": s = AvatarSpec(glyph: "heart", hat: "chef", eyewear: "none", accessory: "none", accent: "red"); s.outfit = "apron"
                    default: s = AvatarSpec(glyph: "wrench", hat: "hardhat", eyewear: "none", accessory: "none", accent: "gold"); s.outfit = "vest"; s.prop = "wrench"
                    }
                }
                row("Same at 28 / 18pt", ["a", "b", "c", "d"], size: 28) { s, id in s.hat = id == "a" ? "hood" : "crown"; s.eyewear = "round"; s.prop = "laptop" }
                row("Status faces", ["thinking", "working", "waiting"], size: 56) { _, _ in }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Moods").font(.caption.bold())
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 62))], alignment: .leading, spacing: 8) {
                        ForEach(Array(AvatarMood.allCases.enumerated()), id: \.offset) { i, m in
                            VStack(spacing: 2) { MoodAvatar(agent: bot(i) { _ in }, size: 56, fixed: m); Text(m.rawValue).font(.system(size: 9)) }
                        }
                    }
                }
            }.padding()
        }
        .background(Color(red: 0.96, green: 0.95, blue: 0.92)).preferredColorScheme(.light)
    }
}
#endif
