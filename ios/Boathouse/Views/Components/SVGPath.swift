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
