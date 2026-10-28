import Foundation

/// Port of protocol botid.ts readableInk/inkPair: a Bot's color re-lit (OKLab L only) to reach WCAG AA on every theme surface.
public enum AgentInk {
    public static let light: [UInt32] = [0xffffff, 0xf6f7f8, 0xeff0f2, 0xe6e8eb, 0xfaf6ee, 0xf3ede0, 0xece4d3, 0xe3d9c4]
    public static let dark: [UInt32] = [0x0e0f11, 0x15171a, 0x1c1e22, 0x23262b]

    static func lin(_ h: UInt32) -> [Double] { [16, 8, 0].map { Double((h >> UInt32($0)) & 0xff) / 255 }.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) } }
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
            let c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
            if k > 0.001 && c.contains(where: { $0 < -0.0005 || $0 > 1.0005 }) { k -= 0.02; continue }
            let q = c.map { UInt32(max(0, min(255, (255 * ($0 <= 0.0031308 ? 12.92 * $0 : 1.055 * pow(max($0, 0), 1 / 2.4) - 0.055)).rounded()))) }
            return q[0] << 16 | q[1] << 8 | q[2]
        }
    }
    public static func readable(_ hex: UInt32, on bgs: [UInt32]) -> UInt32 {
        let dark = lum(bgs[0]) < 0.5, (L, a, b) = oklab(hex)
        var l = L
        while l >= 0 && l <= 1 {
            let c = fromLab(l, a, b)
            if bgs.allSatisfy({ contrast(c, $0) >= 4.5 }) { return c }
            l += dark ? 0.01 : -0.01
        }
        return dark ? 0xffffff : 0
    }
    /// (light-theme ink, dark-theme ink) for "#rrggbb"; nil if unparseable.
    public static func pair(_ hex: String?) -> (light: UInt32, dark: UInt32)? {
        guard let h = hex, h.count == 7, h.hasPrefix("#"), let v = UInt32(h.dropFirst(), radix: 16) else { return nil }
        return (readable(v, on: light), readable(v, on: dark))
    }
}
