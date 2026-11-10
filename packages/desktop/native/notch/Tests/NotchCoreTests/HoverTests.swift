import CoreGraphics
import XCTest
@testable import NotchCore

final class HoverTests: XCTestCase {
  // A 1512x982 screen, bottom-left origin: notch 200 wide, 37 tall, pill 60 pt wider each side.
  let screen = CGRect(x: 0, y: 0, width: 1512, height: 982)
  var notch: CGRect { NotchGeometry.notchRect(frame: screen, auxLeftWidth: 656, auxRightWidth: 656, safeTop: 37, menubar: 37) }
  var pill: CGRect { NotchGeometry.pillRect(notch: notch, left: 50, right: 40) }
  var body: CGRect { NotchGeometry.expandedRect(notch: notch, content: CGSize(width: 280, height: 160)) }
  var inPill: CGPoint { CGPoint(x: pill.midX, y: pill.midY) }
  var inBody: CGPoint { CGPoint(x: body.midX, y: body.minY + 20) }
  var far: CGPoint { CGPoint(x: 100, y: 400) }

  func input(_ p: CGPoint?, _ t: TimeInterval, body: CGRect? = nil, focus: Bool = false, down: Bool = false, confirm: Bool = false) -> HoverInput {
    HoverInput(point: p, now: t, pill: pill, expanded: body ?? .null, textFocused: focus, mouseDown: down, confirmArmed: confirm)
  }

  func opened() -> HoverMachine {
    var m = HoverMachine()
    _ = m.step(input(inPill, 0))
    _ = m.step(input(inPill, HoverTiming.dwell + 0.01))
    XCTAssertEqual(m.phase, .expanded)
    return m
  }

  func testPassThroughDoesNotOpen() {
    var m = HoverMachine()
    XCTAssertEqual(m.step(input(inPill, 0)).phase, .expanding)
    XCTAssertEqual(m.step(input(far, 0.05)).phase, .collapsed) // left before the dwell ended
    XCTAssertEqual(m.step(input(inPill, 0.2)).phase, .expanding) // a new visit restarts the clock
    XCTAssertEqual(m.step(input(far, 0.25)).phase, .collapsed)
    XCTAssertNil(m.wake)
  }

  func testDwellOpens() {
    var m = HoverMachine()
    XCTAssertEqual(m.step(input(inPill, 1)).phase, .expanding)
    XCTAssertEqual(m.wake!, 1 + HoverTiming.dwell, accuracy: 1e-9)
    let o = m.step(input(inPill, 1 + HoverTiming.dwell))
    XCTAssertEqual(o.phase, .expanded)
    XCTAssertTrue(o.showExpanded)
  }

  func testClickOpensAtOnce() {
    var m = HoverMachine()
    m.click()
    XCTAssertEqual(m.phase, .expanded)
    XCTAssertEqual(m.step(input(inPill, 0, body: body)).phase, .expanded)
  }

  func testPillToBodyCrossingNeverCloses() {
    var m = opened()
    var t = 1.0
    // Walk straight down from the pill into the body in 5 pt steps, 8 ms apart.
    var y = pill.midY
    while y > body.minY + 10 {
      let o = m.step(input(CGPoint(x: pill.midX, y: y), t, body: body))
      XCTAssertEqual(o.phase, .expanded, "closed while crossing at y=\(y)")
      XCTAssertTrue(o.showExpanded)
      y -= 5; t += 0.008
    }
  }

  func testCorridorBetweenNarrowPillAndWideBodyKeepsOpen() {
    var m = opened()
    // Pill is wider than the body here: leave the pill sideways at its edge but stay over the body column.
    let narrow = CGRect(x: body.midX - 40, y: body.minY, width: 80, height: body.height)
    let p = CGPoint(x: narrow.midX, y: (pill.minY + narrow.maxY) / 2)
    var t = 2.0
    for _ in 0..<100 { XCTAssertEqual(m.step(input(p, t, body: narrow)).phase, .expanded); t += 0.01 }
  }

  func testGraceCancelsOnReentry() {
    var m = opened()
    XCTAssertEqual(m.step(input(far, 1, body: body)).phase, .collapsing)
    XCTAssertEqual(m.wake!, 1 + HoverTiming.grace, accuracy: 1e-9)
    XCTAssertEqual(m.step(input(far, 1.2, body: body)).phase, .collapsing)
    XCTAssertEqual(m.step(input(inBody, 1.25, body: body)).phase, .expanded) // back in before 280 ms
    XCTAssertEqual(m.step(input(far, 1.3, body: body)).phase, .collapsing) // a fresh grace, not the old one
    XCTAssertEqual(m.step(input(far, 1.3 + HoverTiming.grace - 0.01, body: body)).phase, .collapsing)
  }

  func testClosesAfterGrace() {
    var m = opened()
    XCTAssertEqual(m.step(input(far, 5, body: body)).phase, .collapsing)
    let o = m.step(input(far, 5 + HoverTiming.grace, body: body))
    XCTAssertEqual(o.phase, .collapsed)
    XCTAssertFalse(o.showExpanded)
  }

  func testMarginKeepsOpenJustOutside() {
    var m = opened()
    let p = CGPoint(x: body.minX - HoverTiming.margin + 1, y: body.midY)
    XCTAssertEqual(m.step(input(p, 9, body: body)).phase, .expanded)
    let q = CGPoint(x: body.minX - HoverTiming.margin - 2, y: body.midY)
    XCTAssertEqual(m.step(input(q, 9.1, body: body)).phase, .collapsing)
  }

  func testNoCloseWhileTextFieldFocused() {
    var m = opened()
    var t = 1.0
    for _ in 0..<50 { XCTAssertEqual(m.step(input(far, t, body: body, focus: true)).phase, .expanded); t += 0.1 }
    // Focus ends with the pointer still away: a fresh grace starts then, not an instant close.
    XCTAssertEqual(m.step(input(far, t, body: body)).phase, .collapsing)
    XCTAssertEqual(m.step(input(far, t + HoverTiming.grace, body: body)).phase, .collapsed)
  }

  func testNoCloseWhileMouseDownInside() {
    var m = opened()
    XCTAssertEqual(m.step(input(inBody, 1, body: body, down: true)).phase, .expanded)
    // Drag out of the body with the button still down.
    var t = 1.0
    for _ in 0..<50 { t += 0.1; XCTAssertEqual(m.step(input(far, t, body: body, down: true)).phase, .expanded) }
    XCTAssertEqual(m.step(input(far, t + 0.1, body: body)).phase, .collapsing) // released outside
  }

  func testMouseDownOutsideDoesNotHoldOpen() {
    var m = opened()
    XCTAssertEqual(m.step(input(far, 1, body: body, down: true)).phase, .collapsing)
    XCTAssertEqual(m.step(input(far, 1.3, body: body, down: true)).phase, .collapsed)
  }

  func testNoCloseWhileConfirmArmed() {
    var m = opened()
    var t = 1.0
    for _ in 0..<40 { XCTAssertEqual(m.step(input(far, t, body: body, confirm: true)).phase, .expanded); t += 0.1 }
    XCTAssertEqual(m.step(input(far, t, body: body)).phase, .collapsing) // timed out or resolved
  }

  func testHotRegionIsPillWhenCollapsed() {
    var m = HoverMachine()
    // On the menu bar next to the pill: click-through.
    let beside = CGPoint(x: pill.maxX + 10, y: pill.midY)
    XCTAssertTrue(m.step(input(beside, 0)).ignoresMouse)
    XCTAssertTrue(m.step(input(CGPoint(x: pill.minX - 1, y: pill.midY), 0.01)).ignoresMouse)
    // Below the pill where the body would be: still click-through when collapsed.
    XCTAssertTrue(m.step(input(CGPoint(x: pill.midX, y: pill.minY - 30), 0.02)).ignoresMouse)
    // On the pill: takes the mouse.
    XCTAssertFalse(m.step(input(inPill, 0.03)).ignoresMouse)
    XCTAssertEqual(HoverGeometry.hot(expanded: false, pill: pill, body: body), [pill])
  }

  func testHotRegionGrowsWhenExpandedAndShrinksBack() {
    var m = opened()
    XCTAssertFalse(m.step(input(inBody, 1, body: body)).ignoresMouse)
    XCTAssertTrue(m.step(input(far, 1.01, body: body)).ignoresMouse)
    _ = m.step(input(far, 2, body: body))
    let o = m.step(input(CGPoint(x: pill.maxX + 10, y: pill.midY), 3, body: body))
    XCTAssertEqual(o.phase, .collapsed)
    XCTAssertTrue(o.ignoresMouse)
  }

  func testPointerAtTopEdgeCountsAsInsidePill() {
    var m = HoverMachine()
    let top = CGPoint(x: pill.midX, y: pill.maxY) // pushed against the top of the screen
    XCTAssertEqual(m.step(input(top, 0)).phase, .expanding)
    XCTAssertFalse(m.step(input(top, 0.001)).ignoresMouse)
  }

  func testDismissNeedsExitBeforeReopening() {
    var m = opened()
    m.dismiss()
    XCTAssertEqual(m.step(input(inPill, 1)).phase, .collapsed)
    XCTAssertEqual(m.step(input(inPill, 2)).phase, .collapsed)
    XCTAssertEqual(m.step(input(far, 3)).phase, .collapsed)
    XCTAssertEqual(m.step(input(inPill, 4)).phase, .expanding)
  }

  func testPressInProgressKeepsWindowAcceptingMouse() {
    var m = opened()
    XCTAssertFalse(m.step(input(inBody, 1, body: body)).ignoresMouse)
    // Button down on a control, pointer drifts out of the hot region: the window keeps the press.
    XCTAssertFalse(m.step(input(inBody, 1.01, body: body, down: true)).ignoresMouse)
    XCTAssertFalse(m.step(input(far, 1.02, body: body, down: true)).ignoresMouse)
    XCTAssertTrue(m.step(input(far, 1.03, body: body)).ignoresMouse)
  }

  func testUnknownPointerIsOutside() {
    var m = opened()
    XCTAssertEqual(m.step(input(nil, 1, body: body)).phase, .collapsing)
  }

  func testSecondDisplayUsesItsOwnCoordinates() {
    // A display to the right and above the main one: rects follow the screen's own frame, not (0,0).
    let ext = CGRect(x: 1512, y: 200, width: 2560, height: 1440)
    let n = NotchGeometry.notchRect(frame: ext, auxLeftWidth: nil, auxRightWidth: nil, safeTop: 0, menubar: 24)
    XCTAssertEqual(n.width, NotchGeometry.fakeNotchWidth)
    XCTAssertEqual(n.maxY, ext.maxY)
    XCTAssertEqual(n.midX, ext.midX)
    let p = NotchGeometry.pillRect(notch: n, left: 30, right: 30)
    var m = HoverMachine()
    XCTAssertTrue(m.step(HoverInput(point: CGPoint(x: 100, y: 1600), now: 0, pill: p)).ignoresMouse) // over the main display
    XCTAssertFalse(m.step(HoverInput(point: CGPoint(x: ext.midX, y: ext.maxY - 5), now: 1, pill: p)).ignoresMouse)
  }
}
