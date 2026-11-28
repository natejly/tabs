// The Crewmate: a shape with eyes, drawn small for the notch (black background, so the OUTLINE variant: dark body, colored rim, colored eyes).
// Port of the app's crewmate engine (renderer/components/crewmate/geometry.ts) at its smallest detail tier: a polar-radius body sampled at 28 points,
// Catmull-Rom to cubic Bezier, per-mood eye shapes as filled paths. Differences, all for cost: no spring morphing between moods (a mood change is a cut),
// no wobble or particles, and motion is closed-form in time (nothing to simulate, so a paused timeline costs nothing).
// The first half is pure geometry (tested in CrewmateTests); the second is the SwiftUI view.
// SINGLE SOURCE OF TRUTH: the iOS app (ios/BoathouseKit/Sources/BoathouseKit/Crewmate.swift) is a symlink to this file, so edit it here only.
// Keep it free of anything macOS-only, and additive for the notch (it uses the outline variant and the five original moods).
import CoreGraphics
import Foundation
import SwiftUI

public enum MateShape: String, CaseIterable, Sendable { case squircle, circle, pebble, triangle, drop, flower, hex, blob }
public enum MateMood: String, CaseIterable, Sendable { case idle, working, waiting, error, done, thinking, sleepy, happy }

// MARK: pure geometry

public enum CrewGeo {
  /// Detail tier 0 of the engine (<= 24 pt).
  static let n = 28
  static let en = 20
  static let tau = Double.pi * 2

  private static func mod(_ a: Double, _ b: Double) -> Double { ((a.truncatingRemainder(dividingBy: b)) + b).truncatingRemainder(dividingBy: b) }
  private static func clamp(_ v: Double, _ a: Double, _ b: Double) -> Double { v < a ? a : (v > b ? b : v) }

  static let theta: [Double] = (0..<n).map { -Double.pi / 2 + tau * Double($0) / Double(n) }

  /// The heart outline the eyes morph toward (unused by these five moods, kept so `he` means what it does in the app).
  static let heart: [(Double, Double)] = {
    var raw: [(Double, Double)] = []
    for i in 0..<en {
      let a = tau * Double(i) / Double(en)
      raw.append((16 * pow(sin(a), 3), -(13 * cos(a) - 5 * cos(2 * a) - 2 * cos(3 * a) - cos(4 * a))))
    }
    let xs = raw.map(\.0), ys = raw.map(\.1)
    let cx = (xs.min()! + xs.max()!) / 2, cy = (ys.min()! + ys.max()!) / 2, hw = (xs.max()! - xs.min()!) / 2, hh = (ys.max()! - ys.min()!) / 2
    return raw.map { (($0.0 - cx) / hw, ($0.1 - cy) / hh) }
  }()

  private static func polyR(_ th: Double, _ m: Double, _ va: Double) -> Double {
    let u = mod(th - va + Double.pi / m, tau / m) - Double.pi / m
    return cos(Double.pi / m) / cos(Double.pi / m - abs(u))
  }

  private static func shapeR(_ s: MateShape, _ th: Double) -> Double {
    switch s {
    case .circle: return 80
    case .squircle:
      let nn = 4.5, c = abs(cos(th)), sn = abs(sin(th))
      return 74 * pow(pow(c, nn) + pow(sn, nn), -1 / nn)
    case .pebble:
      let a = 88.0, b = 70.0, c = cos(th), sn = sin(th)
      var r = (a * b) / (b * b * c * c + a * a * sn * sn).squareRoot()
      if sn > 0 { r *= 1 - 0.13 * sn * sn }
      return r
    case .triangle: return 98 * polyR(th, 3, -Double.pi / 2)
    case .drop:
      let c = 64.0, d = 110.0, al = acos(c / d), dl = abs(mod(th + Double.pi / 2 + Double.pi, tau) - Double.pi)
      return dl < al ? c / cos(al - dl) : c
    case .flower: return 72 * (1 + 0.14 * cos(5 * (th + Double.pi / 2)))
    case .hex: return 86 * polyR(th, 6, 0)
    case .blob: return 74 * (1 + 0.09 * sin(2 * th + 0.5) + 0.07 * sin(3 * th - 0.4 + 1.3) + 0.04 * sin(5 * th + 0.7 + 2)) // the engine's blob at t = 0 (no wobble at this size)
    }
  }

  private static func blur(_ a: [Double], k: Int, passes: Int) -> [Double] {
    let c = a.count
    var out = a
    for _ in 0..<passes {
      let src = out
      for i in 0..<c {
        var s = 0.0
        for j in -k...k { s += src[(i + j + c) % c] }
        out[i] = s / Double(2 * k + 1)
      }
    }
    return out
  }

  private static func scaleMax(_ a: [Double], _ m: Double) -> [Double] {
    let mx = a.max() ?? 1
    return a.map { $0 * m / mx }
  }

  /// Body radii at 28 samples. Corner shapes are blurred so their corners stay soft.
  public static func radii(_ s: MateShape) -> [Double] {
    let a = theta.map { shapeR(s, $0) }
    func k(_ v: Int) -> Int { max(1, Int((Double(v * n) / 72).rounded())) }
    switch s {
    case .triangle: return scaleMax(blur(a, k: k(2), passes: 2), 96)
    case .hex: return scaleMax(blur(a, k: k(2), passes: 1), 86)
    case .drop: return scaleMax(blur(a, k: k(1), passes: 2), 104)
    default: return a
    }
  }

  /// Body offset and eye offset per shape (shapes with a heavy bottom put the eyes lower).
  static func offset(_ s: MateShape) -> (cy: Double, ey: Double) {
    switch s {
    case .pebble: return (2, -2)
    case .triangle: return (20, 10)
    case .drop: return (18, 12)
    default: return (0, 0)
    }
  }

  private static let radiiCache: [MateShape: [Double]] = Dictionary(uniqueKeysWithValues: MateShape.allCases.map { ($0, radii($0)) })

  /// Closed Catmull-Rom spline through `pts`, as cubic Beziers.
  static func closed(_ pts: [CGPoint]) -> CGPath {
    let p = CGMutablePath(), c = pts.count
    guard c >= 3 else { return p }
    p.move(to: pts[0])
    for i in 0..<c {
      let p0 = pts[(i - 1 + c) % c], p1 = pts[i], p2 = pts[(i + 1) % c], p3 = pts[(i + 2) % c]
      p.addCurve(to: p2,
                 control1: CGPoint(x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6),
                 control2: CGPoint(x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6))
    }
    p.closeSubpath()
    return p
  }

  /// The body in body units (centered, about +-110). `inset` shrinks every radius, giving the inner edge of the rim.
  public static func bodyPath(_ s: MateShape, inset: Double = 0) -> CGPath {
    let r = radiiCache[s] ?? radii(s)
    return closed((0..<n).map { i in
      let rr = max(8, r[i] - inset)
      return CGPoint(x: rr * cos(theta[i]), y: rr * sin(theta[i]))
    })
  }

  /// Rim width in body units at `size` pt (thicker when small, as in the app).
  public static func rim(size: Double) -> Double { size >= 96 ? 7 : 7 + (96 - size) * 0.09 }

  public struct Eye: Sendable {
    var w, h, rd, gap, y, lx, ly, sl, dr, dr2, lo, ar, he: Double
    static let base = Eye(w: 16, h: 34, rd: 1, gap: 44, y: 0, lx: 0, ly: 0, sl: 0, dr: 0, dr2: 0, lo: 0, ar: 0, he: 0)
  }

  public struct MoodDef: Sendable {
    var eye: Eye
    /// Blink spacing multiplier (0 = never) and blink duration in seconds.
    var bl: Double, bd: Double
    /// Resting body lean (deg) and drop (units).
    var rot: Double, by: Double
    /// Breathing amplitude and frequency.
    var br: Double, brf: Double
  }

  public static func moodDef(_ m: MateMood) -> MoodDef {
    var e = Eye.base
    var d = MoodDef(eye: e, bl: 1, bd: 0.12, rot: 0, by: 0, br: 1, brf: 0.25)
    switch m {
    case .idle: break
    case .working: e.w = 20; e.h = 24; e.dr = 0.28; e.sl = 10; e.lo = 0.08; e.ly = 4; e.y = 3; d.bl = 1.3
    case .waiting: e.w = 17; e.h = 36; d.bl = 1.4; d.bd = 0.32; d.rot = 3.5; d.by = 3
    case .error: e.w = 21; e.h = 27; e.sl = 40; e.dr = 0.2; e.gap = 46
    case .done, .happy: e.w = 30; e.h = 9; e.gap = 48; e.y = -2; e.ar = 1
    // The engine's thinking and sleepy eyes (no dots or z particles at this size).
    case .thinking: e.w = 15; e.h = 30; e.lx = 6; e.ly = -5; e.dr2 = 0.4; e.sl = 6; d.rot = 6
    case .sleepy: e.w = 24; e.h = 5; e.y = 7; d.by = 7; d.rot = 2.5; d.br = 2.2; d.brf = 0.1; d.bl = 0
    }
    d.eye = e
    return d
  }

  /// One eye as a single closed path. side: +1 left eye (inner = +x), -1 right eye. Same recipe as the engine's eyePath.
  static func eyePath(cx: Double, cy: Double, w: Double, h: Double, rd: Double, sl: Double, drop: Double, lo: Double, ar: Double, he: Double, side: Double) -> CGPath {
    let a = w / 2, b = h / 2, ratio = min(w, h) / max(w, h)
    let nn = 2 + 1.8 * (1 - ratio) * rd + (1 - rd) * 4
    let tn = tan(sl * Double.pi / 180)
    var pts: [CGPoint] = []
    for i in 0..<en {
      let phi = -Double.pi / 2 + tau * Double(i) / Double(en), c = cos(phi), s = sin(phi)
      let r = pow(pow(abs(c) / a, nn) + pow(abs(s) / b, nn), -1 / nn)
      var x = r * c, y = r * s
      if he > 0.001 { x += (heart[i].0 * a - x) * he; y += (heart[i].1 * b - y) * he }
      if drop > 0.001 || abs(sl) > 0.5 { let ly = min(b - 1, -b + drop * h + tn * x * side); if y < ly { y = ly } }
      if lo > 0.001 { let lb = b - lo * h; if y > lb { y = lb } }
      if ar > 0.001 { y += ar * 0.42 * w * ((x / a) * (x / a) - 0.5) }
      pts.append(CGPoint(x: cx + x, y: cy + y))
    }
    return closed(pts)
  }

  /// Both eyes. `open` 1 = fully open, 0 = shut (a blink); the happy crescents ignore it, as in the app.
  public static func eyes(shape: MateShape, mood: MateMood, open: Double, size: Double) -> (CGPath, CGPath) {
    let d = moodDef(mood).eye
    let boost = clamp(1 + ((56 - size) / 56) * 0.5, 1, 1.45)
    let w = max(2, d.w * boost), h = d.h * boost, gap = d.gap * (1 + (boost - 1) * 0.5)
    let ey = d.y + offset(shape).ey + d.ly
    let o = 1 - (1 - clamp(open, 0, 1)) * (1 - clamp(d.ar, 0, 1)) * (1 - clamp(d.he, 0, 1))
    let heff = max(1.6, h * o)
    let l = eyePath(cx: -gap / 2 + d.lx, cy: ey, w: w, h: heff, rd: clamp(d.rd, 0, 1), sl: d.sl, drop: max(0, d.dr), lo: max(0, d.lo), ar: clamp(d.ar, 0, 1.3), he: clamp(d.he, 0, 1), side: 1)
    let r = eyePath(cx: gap / 2 + d.lx, cy: ey, w: w, h: heff, rd: clamp(d.rd, 0, 1), sl: d.sl, drop: max(0, d.dr + d.dr2), lo: max(0, d.lo), ar: clamp(d.ar, 0, 1.3), he: clamp(d.he, 0, 1), side: -1)
    return (l, r)
  }

  /// Stable small integer for a Bot id (the engine's seedFromId): keeps blinks and breathing out of step across a crew.
  public static func seed(_ id: String) -> Int {
    var h: Int32 = 5381
    for u in id.utf16 { h = h &* 33 &+ Int32(u) }
    return Int(abs(Int64(h)) % 997) + 1
  }

  /// 1 = open. A blink every few seconds, per Bot (the seed keeps a crew from blinking in step).
  public static func eyeOpen(mood: MateMood, t: Double, seed: Int) -> Double {
    let d = moodDef(mood)
    guard d.bl > 0 else { return 1 }
    let period = (2.6 + Double(seed % 5) * 0.55) * d.bl
    let p = mod(t + Double(seed % 7) * 0.9, period)
    guard p < d.bd else { return 1 }
    let k = p / d.bd, kk = k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6
    return 1 - 0.92 * kk * kk * (3 - 2 * kk)
  }

  /// The nudge repeats on this period while the Bot needs the owner: a wiggle (waiting) or a shake (error).
  static func nudgeSpec(_ m: MateMood) -> (every: Double, dur: Double)? {
    switch m {
    case .waiting: return (7, 0.4)
    case .error: return (10, 0.35)
    default: return nil
    }
  }

  /// The done hop (the engine's hop curve): rises with a squash, falls, lands with a settle. u in 0..1 over 1.5 s.
  static func hop(_ u: Double, _ height: Double) -> (y: Double, s: Double) {
    if u < 0.14 { let k = u / 0.14; return (5 * sin(k * Double.pi / 2), 0.14 * sin(k * Double.pi / 2)) }
    if u < 0.64 { let q = (u - 0.14) / 0.5; return (5 - (height + 5) * 4 * q * (1 - q), -0.12 * sin(q * Double.pi)) }
    let w = u - 0.64
    return (5 * exp(-w * 9), 0.2 * exp(-w * 9) * cos(w * 26))
  }

  /// Where the body is at time `t`. `age` = seconds since the mood began (the done hop plays once, nudges count from it). `animate` false gives the still pose.
  public struct Pose: Equatable, Sendable {
    public var dx = 0.0, dy = 0.0, rot = 0.0, sx = 1.0, sy = 1.0
    /// 0..1: the error "!" (shown for the error mood, popped in over a short time).
    public var bang = 0.0
  }

  public static func pose(mood: MateMood, shape: MateShape, t: Double, age: Double, seed: Int, animate: Bool, nudge: Bool) -> Pose {
    let d = moodDef(mood)
    var p = Pose()
    let ph = (Double(seed) * 2.39996).truncatingRemainder(dividingBy: tau)
    var dx = 0.0, dy = 0.0, rot = d.rot, sqp = 0.0, uni = 1.0
    if animate {
      let br = sin(tau * d.brf * t + Double(seed) * 1.3 + ph)
      uni *= 1 + 0.025 * d.br * br; sqp -= 0.012 * d.br * br; dy -= 1.5 * d.br * br
      let tl = t + Double(seed) * 0.61
      switch mood {
      case .working: // the stroke: squash, rise and lean once every 0.6 s
        let q = mod(tl * 1.6, 1)
        sqp += 0.06 * sin(tau * q) + 0.022 * sin(2 * tau * q)
        dy -= 3 * sin(tau * q); rot += 2.5 * sin(tau * q + 1.2); dx += 2 * sin(tau * q + 0.6)
      case .done: // one hop when the mood begins, then rest
        if age >= 0 && age < 1.5 { let h = hop(age / 1.5, 34); dy += h.y; sqp += h.s }
      case .idle:
        rot += 1.6 * sin(tau * 0.11 * tl + ph); dx += 1.5 * sin(tau * 0.07 * tl + ph * 2)
      default: break
      }
      if nudge, let n = nudgeSpec(mood), age >= 0 {
        let k = (age / n.every).rounded(.down), nu = (age - k * n.every) / n.dur
        if nu >= 0 && nu < 1 {
          let e = 1 - nu
          if mood == .waiting { rot += 6 * sin(2 * tau * nu) * e }
          else { dx += (k > 0 ? 0.5 : 1) * e * 4 * sin(tau * 22 * t) }
        }
      }
    }
    sqp = clamp(sqp, -0.3, 0.35)
    p.sx = (1 + sqp) * uni
    p.sy = (1 - 0.9 * sqp) * uni
    p.dx = dx
    p.dy = dy + d.by + (1 - p.sy) * 70 + offset(shape).cy
    p.rot = rot
    p.bang = mood == .error ? (animate ? clamp(age * 6, 0, 1) : 1) : 0
    return p
  }
}

// MARK: SwiftUI

extension Color {
  /// "#rrggbb"; anything else is gray.
  public init(hex: String) {
    guard hex.count == 7, let v = UInt32(hex.dropFirst(), radix: 16) else { self = .gray; return }
    self = Color(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
  }
}

private let ink = Color(red: 0x11 / 255, green: 0x11 / 255, blue: 0x16 / 255)
private let bangRed = Color(red: 1, green: 0x5A / 255, blue: 0x5A / 255)

/// A Crewmate at `size` pt. Outline variant by default (colored rim and eyes on a dark body; `hole` cuts the body out so the surface shows through instead of ink); `solid` is the light-theme variant (colored body, dark eyes). Animates (breathing, blink, per-mood motion) at <= 30 fps while `animate`, else draws one still frame.
/// `time`/`age` pin the clock for --render and tests.
public struct CrewmateView: View {
  var shape: MateShape
  var color: String
  var mood: MateMood
  var size: CGFloat
  var seed: Int
  var animate: Bool
  var nudge: Bool
  var solid: Bool
  var hole: Bool
  var time: Double?
  var age: Double?
  @State private var since = Date.timeIntervalSinceReferenceDate

  public init(shape: MateShape, color: String, mood: MateMood, size: CGFloat, seed: Int = 1, animate: Bool = true, nudge: Bool = true, solid: Bool = false, hole: Bool = false, time: Double? = nil, age: Double? = nil) {
    self.shape = shape; self.color = color; self.mood = mood; self.size = size; self.seed = seed
    self.animate = animate; self.nudge = nudge; self.solid = solid; self.hole = hole; self.time = time; self.age = age
  }

  public var body: some View {
    Group {
      if animate && time == nil {
        // 15 fps is plenty at ear size; the list rows get 30.
        TimelineView(.animation(minimumInterval: size <= 18 ? 1.0 / 15 : 1.0 / 30)) { ctx in draw(ctx.date.timeIntervalSinceReferenceDate) }
      } else {
        draw(time ?? 0)
      }
    }
    // The box is `size`; the hop and the "!" may leave it.
    .frame(width: size * 1.7, height: size * 1.7)
    .frame(width: size, height: size)
    .onChange(of: mood) { _ in since = Date.timeIntervalSinceReferenceDate }
    .accessibilityHidden(true)
  }

  private func draw(_ t: Double) -> some View {
    let moving = animate && time == nil
    let a = age ?? (moving ? t - since : 99)
    return Canvas { ctx, sz in
      let hex = Color(hex: color)
      let pose = CrewGeo.pose(mood: mood, shape: shape, t: t, age: a, seed: seed, animate: animate, nudge: nudge)
      let open = animate ? CrewGeo.eyeOpen(mood: mood, t: t, seed: seed) : 1
      ctx.translateBy(x: sz.width / 2, y: sz.height / 2)
      ctx.scaleBy(x: size / 240, y: size / 240)
      var g = ctx
      g.translateBy(x: pose.dx, y: pose.dy)
      g.rotate(by: .degrees(pose.rot))
      g.scaleBy(x: pose.sx, y: pose.sy)
      let eye = solid ? ink : hex
      if solid {
        g.fill(Path(CrewGeo.bodyPath(shape)), with: .color(hex))
      } else if hole {
        var ring = Path(CrewGeo.bodyPath(shape))
        ring.addPath(Path(CrewGeo.bodyPath(shape, inset: CrewGeo.rim(size: Double(size)))))
        g.fill(ring, with: .color(hex), style: FillStyle(eoFill: true))
      } else {
        g.fill(Path(CrewGeo.bodyPath(shape)), with: .color(hex))
        g.fill(Path(CrewGeo.bodyPath(shape, inset: CrewGeo.rim(size: Double(size)))), with: .color(ink))
      }
      let (l, r) = CrewGeo.eyes(shape: shape, mood: mood, open: open, size: Double(size))
      g.fill(Path(l), with: .color(eye))
      g.fill(Path(r), with: .color(eye))
      if pose.bang > 0.01 { // a small red "!" over the top right; bigger at ear size so it reads
        var e = ctx
        let k = (size <= 24 ? 2.0 : 1.0) * pose.bang
        e.translateBy(x: 60, y: -92)
        e.scaleBy(x: k, y: k)
        e.fill(Path(roundedRect: CGRect(x: -4, y: -22, width: 8, height: 26), cornerRadius: 4), with: .color(bangRed))
        e.fill(Path(ellipseIn: CGRect(x: -5, y: 8, width: 10, height: 10)), with: .color(bangRed))
      }
    }
  }
}
