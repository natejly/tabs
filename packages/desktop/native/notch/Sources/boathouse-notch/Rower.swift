// The bean rower, drawn small with Canvas. Same scene as the app's BeanRower (boat, pebble body, two oars), cut down for 16 pt.
import NotchCore
import SwiftUI

extension Color {
  /// "#rrggbb"; anything else is gray.
  init(hex: String) {
    guard hex.count == 7, let v = UInt32(hex.dropFirst(), radix: 16) else { self = .gray; return }
    self = Color(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
  }

  /// Relative luminance, for picking an eye color that reads on the body.
  static func luminance(hex: String) -> Double {
    guard hex.count == 7, let v = UInt32(hex.dropFirst(), radix: 16) else { return 0.5 }
    func lin(_ x: UInt32) -> Double {
      let d = Double(x) / 255
      return d <= 0.03928 ? d / 12.92 : pow((d + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255)
  }
}

enum Look { case forward, out(Double), down }

struct RowerPose {
  /// Oar sweep in degrees (left oar; the right one mirrors).
  var oar: Double = 2
  var bob: Double = 0
  var lean: Double = 0
  var look: Look = .forward
  var slump = false
  /// 0 = oars in the water, 1 = oars straight up (the cheer).
  var up: Double = 0

  /// Pose for a member at time `t` (seconds). `animate` false gives the still pose for its state.
  static func of(_ m: CrewMember, index: Int, t: Double, animate: Bool, side: Double, cheer: Double) -> RowerPose {
    switch m.state {
    case .running:
      guard animate else { return RowerPose(oar: 6, lean: 0) }
      let phase = (t / 1.6 + Double(index) * 0.19).truncatingRemainder(dividingBy: 1)
      let s = sin(phase * 2 * .pi)
      return RowerPose(oar: 18 * s, bob: 0.7 * cos(phase * 2 * .pi), lean: 3.5 * s)
    case .needs:
      return RowerPose(oar: 2, look: .out(side))
    case .done:
      return RowerPose(oar: 2, bob: cheer > 0 ? -2.5 * sin(cheer * .pi) : 0, up: cheer > 0 ? sin(min(1, cheer) * .pi) : 0)
    case .error:
      return RowerPose(oar: 0, look: .down, slump: true)
    }
  }
}

private let hand = Color(red: 251 / 255, green: 230 / 255, blue: 211 / 255)
private let wood = Color(red: 185 / 255, green: 138 / 255, blue: 85 / 255)
private let ink = Color(red: 27 / 255, green: 29 / 255, blue: 34 / 255)
private let pebble = Path { p in
  p.move(to: CGPoint(x: 50, y: 6))
  p.addCurve(to: CGPoint(x: 94, y: 50), control1: CGPoint(x: 80, y: 6), control2: CGPoint(x: 94, y: 18))
  p.addCurve(to: CGPoint(x: 50, y: 94), control1: CGPoint(x: 94, y: 82), control2: CGPoint(x: 80, y: 94))
  p.addCurve(to: CGPoint(x: 6, y: 50), control1: CGPoint(x: 20, y: 94), control2: CGPoint(x: 6, y: 82))
  p.addCurve(to: CGPoint(x: 50, y: 6), control1: CGPoint(x: 6, y: 18), control2: CGPoint(x: 20, y: 6))
  p.closeSubpath()
}

/// Draws one rower into `rect`. Scene units: 112 x 54 (the app's 120-wide scene without its empty edges).
func drawRower(_ ctx: inout GraphicsContext, in rect: CGRect, member m: CrewMember, pose: RowerPose) {
  let body = Color(hex: m.color)
  ctx.translateBy(x: rect.minX, y: rect.minY)
  ctx.scaleBy(x: rect.width / 112, y: rect.height / 54)
  ctx.translateBy(x: -4, y: -22)
  ctx.translateBy(x: 0, y: pose.bob + (pose.slump ? 3 : 0))

  // Boat.
  let hull = Path(ellipseIn: CGRect(x: 34, y: 64.5, width: 52, height: 11))
  ctx.fill(hull, with: .color(Color(red: 0.96, green: 0.96, blue: 0.94)))
  ctx.drawLayer { l in
    l.clip(to: hull)
    l.fill(Path(CGRect(x: 30, y: 69.4, width: 60, height: 2)), with: .color(body))
  }
  ctx.stroke(hull, with: .color(ink.opacity(0.8)), lineWidth: 1)

  // Oars: each rotates about its oarlock; up = the cheer.
  for side in [-1.0, 1.0] {
    var c = ctx
    let pivot = CGPoint(x: side < 0 ? 30 : 90, y: 64)
    let deg = pose.oar * (1 - pose.up) - 62 * pose.up
    c.translateBy(x: pivot.x, y: pivot.y)
    c.rotate(by: .degrees(side < 0 ? deg : -deg)) // the right oar mirrors the left
    c.translateBy(x: -pivot.x, y: -pivot.y)
    let hx: CGFloat = side < 0 ? 46 : 74, tipX: CGFloat = side < 0 ? 3 : 117, bx: CGFloat = side < 0 ? 6 : 114
    var shaft = Path()
    shaft.move(to: CGPoint(x: hx, y: 61))
    shaft.addLine(to: CGPoint(x: tipX, y: 67.6))
    c.stroke(shaft, with: .color(wood), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
    let blade = Path(ellipseIn: CGRect(x: bx - 7, y: 64.2, width: 14, height: 6))
    c.fill(blade, with: .color(body))
    c.stroke(blade, with: .color(ink.opacity(0.8)), lineWidth: 0.9)
    c.fill(Path(ellipseIn: CGRect(x: hx - 3.3, y: 57.7, width: 6.6, height: 6.6)), with: .color(hand))
  }

  // Body: the pebble, leaning with the stroke.
  var b = ctx
  b.translateBy(x: 60, y: 70)
  b.rotate(by: .degrees(pose.lean + (pose.slump ? 14 : 0)))
  b.translateBy(x: -60, y: -70)
  b.translateBy(x: 41, y: 26)
  b.scaleBy(x: 0.38, y: 0.38)
  b.fill(pebble, with: .color(body))
  b.stroke(pebble, with: .color(ink.opacity(0.85)), lineWidth: 4)
  let eye = Color.luminance(hex: m.color) < 0.25 ? Color(red: 0.97, green: 0.96, blue: 0.93) : ink
  var dx = 0.0, dy = 0.0
  switch pose.look {
  case .forward: break
  case .out(let side): dx = side * 13
  case .down: dy = 5
  }
  for ex in [38.5, 61.5] {
    if pose.slump {
      var x = Path()
      x.move(to: CGPoint(x: ex - 6 + dx, y: 42 + dy)); x.addLine(to: CGPoint(x: ex + 6 + dx, y: 54 + dy))
      x.move(to: CGPoint(x: ex + 6 + dx, y: 42 + dy)); x.addLine(to: CGPoint(x: ex - 6 + dx, y: 54 + dy))
      b.stroke(x, with: .color(eye), style: StrokeStyle(lineWidth: 4.5, lineCap: .round))
    } else {
      b.fill(Path(ellipseIn: CGRect(x: ex - 6.2 + dx, y: 48 - 8 + dy, width: 12.4, height: 16)), with: .color(eye))
    }
  }
}

enum BadgeKind { case needs, done, error }

func badgeKind(_ s: CrewState) -> BadgeKind? {
  switch s {
  case .needs: return .needs
  case .done: return .done
  case .error: return .error
  case .running: return nil
  }
}

/// A small status dot at `center`. Needs pulses gently (`pulse` 0..1); done carries a tick; error a bar.
func drawBadge(_ ctx: inout GraphicsContext, kind: BadgeKind, center: CGPoint, r: CGFloat, pulse: Double) {
  switch kind {
  case .needs:
    let k = 1 + 0.18 * pulse
    let c = Path(ellipseIn: CGRect(x: center.x - r * k, y: center.y - r * k, width: 2 * r * k, height: 2 * r * k))
    ctx.fill(c, with: .color(Color(red: 1, green: 0.62, blue: 0.04).opacity(0.78 + 0.22 * pulse)))
  case .done:
    ctx.fill(Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r)), with: .color(Color(red: 0.19, green: 0.82, blue: 0.35)))
    var t = Path()
    t.move(to: CGPoint(x: center.x - r * 0.5, y: center.y + r * 0.05))
    t.addLine(to: CGPoint(x: center.x - r * 0.12, y: center.y + r * 0.45))
    t.addLine(to: CGPoint(x: center.x + r * 0.55, y: center.y - r * 0.4))
    ctx.stroke(t, with: .color(.white), style: StrokeStyle(lineWidth: max(1, r * 0.3), lineCap: .round, lineJoin: .round))
  case .error:
    ctx.fill(Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r)), with: .color(Color(red: 1, green: 0.27, blue: 0.23)))
    var t = Path()
    t.move(to: CGPoint(x: center.x, y: center.y - r * 0.5)); t.addLine(to: CGPoint(x: center.x, y: center.y + r * 0.1))
    ctx.stroke(t, with: .color(.white), style: StrokeStyle(lineWidth: max(1, r * 0.3), lineCap: .round))
    ctx.fill(Path(ellipseIn: CGRect(x: center.x - r * 0.15, y: center.y + r * 0.3, width: r * 0.3, height: r * 0.3)), with: .color(.white))
  }
}
