// Pure hover controller for the notch. No AppKit: a driver feeds it the pointer, the clock and the rects, and applies the output.
import CoreGraphics
import Foundation

public enum HoverPhase: Equatable, Sendable {
  case collapsed
  /// The pointer is dwelling inside the pill; the view is still collapsed.
  case expanding
  case expanded
  /// The pointer left; the view is still expanded until the grace runs out.
  case collapsing
}

public enum HoverTiming {
  /// Pointer must rest inside the pill this long before it expands, so a pass-through to the menu bar never pops it.
  public static let dwell: TimeInterval = 0.09
  /// Pointer must stay outside the pill, the body and the corridor between them this long before it collapses.
  public static let grace: TimeInterval = 0.28
  public static let margin: CGFloat = 8
  /// A Stop confirm times out on its own after this long.
  public static let confirm: TimeInterval = 3
}

public struct HoverInput: Sendable {
  /// Global pointer position (bottom-left origin, the screen's own coordinates); nil when unknown.
  public var point: CGPoint?
  public var now: TimeInterval
  /// The visible collapsed pill, in the same coordinates.
  public var pill: CGRect
  /// The visible expanded body (including the notch strip); .null while it is not laid out.
  public var expanded: CGRect
  public var textFocused: Bool
  public var mouseDown: Bool
  public var confirmArmed: Bool

  public init(point: CGPoint?, now: TimeInterval, pill: CGRect, expanded: CGRect = .null, textFocused: Bool = false, mouseDown: Bool = false, confirmArmed: Bool = false) {
    self.point = point; self.now = now; self.pill = pill; self.expanded = expanded
    self.textFocused = textFocused; self.mouseDown = mouseDown; self.confirmArmed = confirmArmed
  }
}

public struct HoverOutput: Equatable, Sendable {
  public var phase: HoverPhase
  /// True while the view should show the expanded body.
  public var showExpanded: Bool
  /// True when the window must let clicks through at the pointer.
  public var ignoresMouse: Bool
}

public enum HoverGeometry {
  /// Edges count as inside: a pointer pushed against the top of the screen sits exactly on `maxY`.
  public static func hit(_ r: CGRect, _ p: CGPoint) -> Bool {
    guard !r.isNull else { return false }
    return p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY
  }

  /// The strip between two rects over their shared x range (or the gap hull when they do not overlap), full height of both.
  public static func corridor(_ a: CGRect, _ b: CGRect) -> CGRect {
    if a.isNull || b.isNull { return .null }
    var lo = max(a.minX, b.minX), hi = min(a.maxX, b.maxX)
    if lo > hi { lo = min(a.maxX, b.maxX); hi = max(a.minX, b.minX) }
    let y0 = min(a.minY, b.minY), y1 = max(a.maxY, b.maxY)
    return CGRect(x: lo, y: y0, width: hi - lo, height: y1 - y0)
  }

  /// What reacts to the mouse: only the pill while collapsed; pill, body and the corridor while expanded.
  public static func hot(expanded: Bool, pill: CGRect, body: CGRect) -> [CGRect] {
    if !expanded || body.isNull { return [pill] }
    return [pill, body, corridor(pill, body)]
  }

  /// What keeps the body open: the hot region grown by the margin.
  public static func keep(pill: CGRect, body: CGRect) -> [CGRect] {
    hot(expanded: true, pill: pill, body: body).map { $0.isNull ? $0 : $0.insetBy(dx: -HoverTiming.margin, dy: -HoverTiming.margin) }
  }
}

public struct HoverMachine: Sendable {
  public private(set) var phase: HoverPhase = .collapsed
  private var dwellSince: TimeInterval?
  private var outsideSince: TimeInterval?
  private var ignores = true
  private var pressedInside = false
  /// After Esc the pointer must leave the pill before it can open again.
  private var suppressed = false

  public init() {}

  /// When `step` must run again with no new pointer event (dwell or grace running), else nil.
  public var wake: TimeInterval? {
    switch phase {
    case .expanding: return dwellSince.map { $0 + HoverTiming.dwell }
    case .collapsing: return outsideSince.map { $0 + HoverTiming.grace }
    default: return nil
    }
  }

  /// A click on the pill opens at once.
  public mutating func click() {
    guard phase == .collapsed || phase == .expanding else { return }
    phase = .expanded
    dwellSince = nil
    outsideSince = nil
  }

  /// Esc, or the owner closed it: collapse now.
  public mutating func dismiss() {
    phase = .collapsed
    dwellSince = nil
    outsideSince = nil
    suppressed = true
  }

  public mutating func step(_ i: HoverInput) -> HoverOutput {
    let p = i.point
    let inPill = p.map { HoverGeometry.hit(i.pill, $0) } ?? false
    switch phase {
    case .collapsed, .expanding:
      pressedInside = false
      if suppressed {
        if !inPill { suppressed = false }
        phase = .collapsed
        dwellSince = nil
      } else if inPill {
        let since = dwellSince ?? i.now
        dwellSince = since
        if i.now - since >= HoverTiming.dwell {
          phase = .expanded
          dwellSince = nil
          outsideSince = nil
        } else {
          phase = .expanding
        }
      } else {
        phase = .collapsed
        dwellSince = nil
      }
    case .expanded, .collapsing:
      let inside = p.map { pt in HoverGeometry.keep(pill: i.pill, body: i.expanded).contains { HoverGeometry.hit($0, pt) } } ?? false
      if !i.mouseDown { pressedInside = false } else if inside { pressedInside = true }
      let blocked = i.textFocused || pressedInside || i.confirmArmed
      if inside || blocked {
        phase = .expanded
        outsideSince = nil
      } else {
        let since = outsideSince ?? i.now
        outsideSince = since
        if i.now - since >= HoverTiming.grace {
          phase = .collapsed
          outsideSince = nil
        } else {
          phase = .collapsing
        }
      }
    }
    let open = phase == .expanded || phase == .collapsing
    let hot = HoverGeometry.hot(expanded: open, pill: i.pill, body: i.expanded)
    let inHot = p.map { pt in hot.contains { HoverGeometry.hit($0, pt) } } ?? false
    // Never flip mid-press: a drag that starts on a button keeps the window.
    if !(i.mouseDown && !ignores) { ignores = !inHot }
    return HoverOutput(phase: phase, showExpanded: open, ignoresMouse: ignores)
  }
}
