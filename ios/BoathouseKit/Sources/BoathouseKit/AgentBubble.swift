import Foundation

/// Port of protocol botid.ts bubbleTone: the owner's bubble fill from a Bot color (OKLab L clamped per theme) plus AA text on it.
public enum AgentBubble {
    static func lin(_ h: UInt32) -> [Double] {
        let shifts: [UInt32] = [16, 8, 0]
        return shifts.map { (sh: UInt32) -> Double in
            let v: Double = Double((h >> sh) & 0xff) / 255
            return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
    }
    static func lum(_ h: UInt32) -> Double { let c = lin(h); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
    public static func contrast(_ a: UInt32, _ b: UInt32) -> Double { let (x, y) = (max(lum(a), lum(b)), min(lum(a), lum(b))); return (x + 0.05) / (y + 0.05) }

    static func oklab(_ h: UInt32) -> (Double, Double, Double) {
        let c = lin(h)
        let l = cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2])
        let m = cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2])
        let s = cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2])
        return (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)
    }
    /// OKLab -> sRGB, scaling chroma down until in gamut.
    static func fromLab(_ L: Double, _ a: Double, _ b: Double) -> UInt32 {
        var k = 1.0
        while true {
            let l = pow(L + 0.3963377774 * a * k + 0.2158037573 * b * k, 3), m = pow(L - 0.1055613458 * a * k - 0.0638541728 * b * k, 3), s = pow(L - 0.0894841775 * a * k - 1.291485548 * b * k, 3)
            let r: Double = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
            let g: Double = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
            let bl: Double = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
            let c: [Double] = [r, g, bl]
            if k > 0.001 && c.contains(where: { $0 < -0.0005 || $0 > 1.0005 }) { k -= 0.02; continue }
            let q: [UInt32] = c.map { (x: Double) -> UInt32 in
                let e: Double = x <= 0.0031308 ? 12.92 * x : 1.055 * pow(max(x, 0), 1 / 2.4) - 0.055
                return UInt32(max(0, min(255, (255 * e).rounded())))
            }
            return q[0] << 16 | q[1] << 8 | q[2]
        }
    }
    /// (bubble fill, text) for "#rrggbb" in a light or dark theme; nil if unparseable.
    public static func tone(_ hex: String?, dark: Bool) -> (bg: UInt32, fg: UInt32)? {
        guard let h = hex, h.count == 7, h.hasPrefix("#"), let v = UInt32(h.dropFirst(), radix: 16) else { return nil }
        let (L, a, b) = oklab(v)
        let (lo, hi, ch) = dark ? (0.42, 0.62, 0.9) : (0.55, 0.80, 1.0)
        let bg = fromLab(min(hi, max(lo, L)), a * ch, b * ch)
        let fg: UInt32 = contrast(bg, 0xffffff) >= 4.5 ? 0xffffff : contrast(bg, 0x14161a) >= 4.5 ? 0x14161a : 0
        return (bg, fg)
    }
}
