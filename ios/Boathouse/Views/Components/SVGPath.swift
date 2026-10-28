import SwiftUI

/// Minimal SVG path-data parser (M L H V C S Q T A Z, absolute and relative) so the desktop's own icon and avatar paths are used verbatim.
enum SVGPath {
    static func parse(_ d: String) -> Path {
        var p = Path()
        let s = Array(d.unicodeScalars)
        var i = 0
        var cmd: Character = " "
        var cur = CGPoint.zero, start = CGPoint.zero, lastC: CGPoint? = nil, lastQ: CGPoint? = nil

        func skip() { while i < s.count, s[i] == " " || s[i] == "," || s[i] == "\n" { i += 1 } }
        func num() -> CGFloat? {
            skip()
            let b = i
            if i < s.count, s[i] == "-" || s[i] == "+" { i += 1 }
            var dot = false
            while i < s.count {
                if s[i].value >= 48, s[i].value <= 57 { i += 1 }
                else if s[i] == ".", !dot { dot = true; i += 1 }
                else { break }
            }
            if i < s.count, s[i] == "e" || s[i] == "E" { i += 1; if s[i] == "-" || s[i] == "+" { i += 1 }; while i < s.count, s[i].value >= 48, s[i].value <= 57 { i += 1 } }
            guard i > b, let v = Double(String(String.UnicodeScalarView(s[b..<i]))) else { return nil }
            return CGFloat(v)
        }
        func flag() -> Bool? { skip(); guard i < s.count, s[i] == "0" || s[i] == "1" else { return nil }; defer { i += 1 }; return s[i] == "1" }

        while true {
            skip()
            guard i < s.count else { break }
            let c = Character(s[i])
            if c.isLetter { cmd = c; i += 1 } else if cmd == "M" { cmd = "L" } else if cmd == "m" { cmd = "l" }
            let rel = cmd.isLowercase
            let o = rel ? cur : .zero
            switch cmd.uppercased() {
            case "M":
                guard let x = num(), let y = num() else { return p }
                cur = CGPoint(x: o.x + x, y: o.y + y); start = cur; p.move(to: cur); lastC = nil; lastQ = nil
                cmd = rel ? "l" : "L"
            case "L":
                guard let x = num(), let y = num() else { return p }
                cur = CGPoint(x: o.x + x, y: o.y + y); p.addLine(to: cur); lastC = nil; lastQ = nil
            case "H":
                guard let x = num() else { return p }
                cur = CGPoint(x: o.x + x, y: cur.y); p.addLine(to: cur); lastC = nil; lastQ = nil
            case "V":
                guard let y = num() else { return p }
                cur = CGPoint(x: cur.x, y: o.y + y); p.addLine(to: cur); lastC = nil; lastQ = nil
            case "C":
                guard let a = num(), let b = num(), let c1 = num(), let d1 = num(), let x = num(), let y = num() else { return p }
                let c1p = CGPoint(x: o.x + a, y: o.y + b), c2p = CGPoint(x: o.x + c1, y: o.y + d1)
                cur = CGPoint(x: o.x + x, y: o.y + y); p.addCurve(to: cur, control1: c1p, control2: c2p); lastC = c2p; lastQ = nil
            case "S":
                guard let c1 = num(), let d1 = num(), let x = num(), let y = num() else { return p }
                let c1p = lastC.map { CGPoint(x: 2 * cur.x - $0.x, y: 2 * cur.y - $0.y) } ?? cur
                let c2p = CGPoint(x: o.x + c1, y: o.y + d1)
                cur = CGPoint(x: o.x + x, y: o.y + y); p.addCurve(to: cur, control1: c1p, control2: c2p); lastC = c2p; lastQ = nil
            case "Q":
                guard let a = num(), let b = num(), let x = num(), let y = num() else { return p }
                let q = CGPoint(x: o.x + a, y: o.y + b)
                cur = CGPoint(x: o.x + x, y: o.y + y); p.addQuadCurve(to: cur, control: q); lastQ = q; lastC = nil
            case "T":
                guard let x = num(), let y = num() else { return p }
                let q = lastQ.map { CGPoint(x: 2 * cur.x - $0.x, y: 2 * cur.y - $0.y) } ?? cur
                cur = CGPoint(x: o.x + x, y: o.y + y); p.addQuadCurve(to: cur, control: q); lastQ = q; lastC = nil
            case "A":
                guard let rx = num(), let ry = num(), let rot = num(), let large = flag(), let sweep = flag(), let x = num(), let y = num() else { return p }
                let end = CGPoint(x: o.x + x, y: o.y + y)
                arc(&p, from: cur, to: end, rx: rx, ry: ry, rotation: rot, large: large, sweep: sweep)
                cur = end; lastC = nil; lastQ = nil
            case "Z":
                p.closeSubpath(); cur = start; lastC = nil; lastQ = nil
            default: return p
            }
        }
        return p
    }

    /// SVG endpoint arc -> cubic segments (W3C implementation notes F.6).
    private static func arc(_ p: inout Path, from a: CGPoint, to b: CGPoint, rx rx0: CGFloat, ry ry0: CGFloat, rotation: CGFloat, large: Bool, sweep: Bool) {
        var rx = abs(rx0), ry = abs(ry0)
        if rx == 0 || ry == 0 || a == b { p.addLine(to: b); return }
        let phi = rotation * .pi / 180, cp = cos(phi), sp = sin(phi)
        let dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2
        let x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy
        let lam = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry)
        if lam > 1 { rx *= sqrt(lam); ry *= sqrt(lam) }
        let num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
        let den = rx * rx * y1 * y1 + ry * ry * x1 * x1
        var co = sqrt(max(0, num / den)); if large == sweep { co = -co }
        let cxp = co * rx * y1 / ry, cyp = -co * ry * x1 / rx
        let cx = cp * cxp - sp * cyp + (a.x + b.x) / 2, cy = sp * cxp + cp * cyp + (a.y + b.y) / 2
        func ang(_ ux: CGFloat, _ uy: CGFloat, _ vx: CGFloat, _ vy: CGFloat) -> CGFloat {
            let d = atan2(ux * vy - uy * vx, ux * vx + uy * vy); return d
        }
        let th1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
        var dth = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
        if !sweep, dth > 0 { dth -= 2 * .pi } else if sweep, dth < 0 { dth += 2 * .pi }
        let n = max(1, Int(ceil(abs(dth) / (.pi / 2))))
        let step = dth / CGFloat(n), t = 4 / 3 * tan(step / 4)
        func pt(_ th: CGFloat) -> CGPoint { CGPoint(x: cx + rx * cos(th) * cp - ry * sin(th) * sp, y: cy + rx * cos(th) * sp + ry * sin(th) * cp) }
        func dv(_ th: CGFloat) -> CGPoint { CGPoint(x: -rx * sin(th) * cp - ry * cos(th) * sp, y: -rx * sin(th) * sp + ry * cos(th) * cp) }
        var t0 = th1
        for _ in 0..<n {
            let t1 = t0 + step
            let p0 = pt(t0), p1 = pt(t1), d0 = dv(t0), d1 = dv(t1)
            p.addCurve(to: p1, control1: CGPoint(x: p0.x + t * d0.x, y: p0.y + t * d0.y), control2: CGPoint(x: p1.x - t * d1.x, y: p1.y - t * d1.y))
            t0 = t1
        }
    }
}

/// A path-data string scaled from its `box` (square viewBox side) into the rect.
struct SVGShape: Shape {
    let d: String
    var box: CGFloat = 16
    func path(in r: CGRect) -> Path {
        let k = min(r.width, r.height) / box
        return SVGPath.parse(d).applying(CGAffineTransform(scaleX: k, y: k)).offsetBy(dx: r.minX, dy: r.minY)
    }
}

/// Boathouse's own icon set (desktop icons.tsx): 16-unit grid, 1.4 stroke, round caps and joins.
struct BHIcon: View {
    let name: String
    var size: CGFloat = 20
    var body: some View {
        SVGShape(d: BHIconPaths.all[name] ?? "")
            .stroke(style: StrokeStyle(lineWidth: 1.4 * size / 16, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

// MARK: - SVG fragments

/// One parsed SVG element (g, path, rect, circle, ellipse, polygon) with its style resolved against its parents.
struct SVGNode {
    var path: Path?
    var fill: Color?
    var stroke: Color?
    var strokeWidth: CGFloat = 1
    var cap: CGLineCap = .butt
    var join: CGLineJoin = .miter
    var opacity: Double = 1, fillOpacity: Double = 1, strokeOpacity: Double = 1
    var transform: CGAffineTransform = .identity
    var cls = ""
    var clipToBody = false
    var strokeFirst = false
    var children: [SVGNode] = []
}

/// Per-draw state for the animated parts of a fragment: `.eyes` scale vertically (blink), `.look`/`.av-eyewear` shift (glances).
struct SVGDrawEnv {
    var eye: CGFloat = 1
    var look: CGSize = .zero
    var body: Path?
}

/// Minimal SVG fragment parser/renderer for the avatar art (AvatarArt.swift is generated from the desktop parts), fragments are parsed once and cached.
enum SVGScene {
    private static var cache: [String: [SVGNode]] = [:]
    private static let lock = NSLock()

    /// Parsed nodes for `key`, building the SVG text (placeholders substituted) only on a miss.
    static func nodes(key: String, _ svg: @autoclosure () -> String) -> [SVGNode] {
        lock.lock(); defer { lock.unlock() }
        if let hit = cache[key] { return hit }
        let parsed = Parser().parse(svg())
        cache[key] = parsed
        return parsed
    }

    static func hex(_ h: UInt32) -> String { String(format: "#%06x", h) }

    static func draw(_ nodes: [SVGNode], _ ctx: inout GraphicsContext, _ env: SVGDrawEnv = SVGDrawEnv()) {
        for n in nodes { draw(n, ctx, env) }
    }

    private static func draw(_ n: SVGNode, _ parent: GraphicsContext, _ env: SVGDrawEnv) {
        var c = parent
        if n.transform != .identity { c.concatenate(n.transform) }
        if n.opacity < 1 { c.opacity *= n.opacity }
        if n.clipToBody, let b = env.body { c.clip(to: b) }
        if n.cls.contains("eyes") { c.concatenate(CGAffineTransform(translationX: 0, y: 48).scaledBy(x: 1, y: env.eye).translatedBy(x: 0, y: -48)) }
        if n.cls == "look" || n.cls.contains("av-eyewear") { c.translateBy(x: env.look.width, y: env.look.height) }
        if let p = n.path {
            let st = StrokeStyle(lineWidth: n.strokeWidth, lineCap: n.cap, lineJoin: n.join)
            func fill() { if let f = n.fill { c.fill(p, with: .color(f.opacity(n.fillOpacity))) } }
            func stroke() { if let s = n.stroke { c.stroke(p, with: .color(s.opacity(n.strokeOpacity)), style: st) } }
            if n.strokeFirst { stroke(); fill() } else { fill(); stroke() }
        }
        for k in n.children { draw(k, c, env) }
    }

    private final class Parser: NSObject, XMLParserDelegate {
        var stack: [SVGNode] = [SVGNode()]
        var styles: [SVGNode] = []

        func parse(_ svg: String) -> [SVGNode] {
            let x = XMLParser(data: Data("<r>\(svg)</r>".utf8)); x.delegate = self; x.parse()
            return stack.first?.children.first?.children ?? []
        }

        static func color(_ s: String) -> Color? {
            guard s.hasPrefix("#") else { return nil }
            var h = String(s.dropFirst())
            if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
            guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
            return Color(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
        }

        static func transform(_ s: String) -> CGAffineTransform {
            var t = CGAffineTransform.identity
            let parts = s.components(separatedBy: ")")
            for part in parts {
                let bits = part.split(separator: "(")
                guard bits.count == 2 else { continue }
                let name = bits[0].trimmingCharacters(in: .whitespaces)
                let v = bits[1].split(whereSeparator: { $0 == " " || $0 == "," }).compactMap { Double($0) }.map { CGFloat($0) }
                switch name {
                case "translate": t = t.translatedBy(x: v.first ?? 0, y: v.count > 1 ? v[1] : 0)
                case "scale": t = t.scaledBy(x: v.first ?? 1, y: v.count > 1 ? v[1] : (v.first ?? 1))
                case "rotate": t = t.rotated(by: (v.first ?? 0) * .pi / 180)
                default: break
                }
            }
            return t
        }

        func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) {
            var n = stack.last!
            n.path = nil; n.children = []; n.transform = .identity; n.cls = a["class"] ?? ""; n.clipToBody = a["clip-path"] != nil
            n.strokeFirst = a["paint-order"] == "stroke"
            n.opacity = Double(a["opacity"] ?? "") ?? 1 // opacity is not inherited as a style, only applied once per node
            if let f = a["fill"] { n.fill = f == "none" ? nil : Self.color(f) }
            if let s = a["stroke"] { n.stroke = s == "none" ? nil : Self.color(s) }
            if let w = a["stroke-width"].flatMap(Double.init) { n.strokeWidth = CGFloat(w) }
            if let c = a["stroke-linecap"] { n.cap = c == "round" ? .round : c == "square" ? .square : .butt }
            if let j = a["stroke-linejoin"] { n.join = j == "round" ? .round : j == "bevel" ? .bevel : .miter }
            if let o = a["fill-opacity"].flatMap(Double.init) { n.fillOpacity = o }
            if let o = a["stroke-opacity"].flatMap(Double.init) { n.strokeOpacity = o }
            if let t = a["transform"] { n.transform = Self.transform(t) }
            func d(_ k: String) -> CGFloat { CGFloat(Double(a[k] ?? "") ?? 0) }
            switch name {
            case "path": n.path = SVGPath.parse(a["d"] ?? "")
            case "rect":
                let r = CGRect(x: d("x"), y: d("y"), width: d("width"), height: d("height")), rx = d("rx")
                n.path = rx > 0 ? Path(roundedRect: r, cornerRadius: rx) : Path(r)
            case "circle": n.path = Path(ellipseIn: CGRect(x: d("cx") - d("r"), y: d("cy") - d("r"), width: 2 * d("r"), height: 2 * d("r")))
            case "ellipse": n.path = Path(ellipseIn: CGRect(x: d("cx") - d("rx"), y: d("cy") - d("ry"), width: 2 * d("rx"), height: 2 * d("ry")))
            case "polygon":
                let v = (a["points"] ?? "").split(whereSeparator: { $0 == " " || $0 == "," }).compactMap { Double($0) }.map { CGFloat($0) }
                var p = Path(); var i = 0
                while i + 1 < v.count { i == 0 ? p.move(to: CGPoint(x: v[0], y: v[1])) : p.addLine(to: CGPoint(x: v[i], y: v[i + 1])); i += 2 }
                p.closeSubpath(); n.path = p
            default: break
            }
            // Per SVG: an element with no fill attribute anywhere above it fills black; our parts always set fill on shapes, so only default the root.
            if name == "r" { n.fill = Color.black }
            stack.append(n)
        }

        func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
            let done = stack.removeLast()
            stack[stack.count - 1].children.append(done)
        }
    }
}
