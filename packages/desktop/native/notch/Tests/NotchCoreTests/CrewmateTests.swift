import CoreGraphics
import XCTest
@testable import NotchCore

final class CrewmateTests: XCTestCase {
  private func finite(_ p: CGPath, _ what: String) {
    let b = p.boundingBoxOfPath
    XCTAssertFalse(p.isEmpty, what)
    for v in [b.minX, b.minY, b.width, b.height] { XCTAssertTrue(v.isFinite, what) }
    XCTAssertGreaterThan(b.width, 0, what)
    XCTAssertGreaterThan(b.height, 0, what)
  }

  func testEveryShapeBuildsAFiniteBody() {
    for s in MateShape.allCases {
      let r = CrewGeo.radii(s)
      XCTAssertEqual(r.count, CrewGeo.n)
      XCTAssertTrue(r.allSatisfy { $0.isFinite && $0 > 8 && $0 < 125 }, s.rawValue) // inside the -120..120 box
      finite(CrewGeo.bodyPath(s), s.rawValue)
      finite(CrewGeo.bodyPath(s, inset: CrewGeo.rim(size: 16)), s.rawValue + " inner")
      XCTAssertLessThan(CrewGeo.bodyPath(s, inset: CrewGeo.rim(size: 16)).boundingBoxOfPath.width, CrewGeo.bodyPath(s).boundingBoxOfPath.width)
    }
  }

  func testEveryShapeAndMoodBuildsFiniteEyesAtEveryBlinkStage() {
    for s in MateShape.allCases {
      for m in MateMood.allCases {
        for open in [1.0, 0.5, 0.08, 0.0] {
          for size in [14.0, 16.0, 24.0] {
            let (l, r) = CrewGeo.eyes(shape: s, mood: m, open: open, size: size)
            finite(l, "\(s) \(m) \(open) L")
            finite(r, "\(s) \(m) \(open) R")
            // The eyes stay inside the body.
            let body = CrewGeo.bodyPath(s).boundingBoxOfPath.insetBy(dx: -10, dy: -10)
            XCTAssertTrue(body.contains(l.boundingBoxOfPath) && body.contains(r.boundingBoxOfPath), "\(s) \(m) eyes leave the body")
          }
        }
      }
    }
  }

  func testMoodsHaveDistinctEyes() {
    let w = Dictionary(uniqueKeysWithValues: MateMood.allCases.map { ($0, CrewGeo.eyes(shape: .squircle, mood: $0, open: 1, size: 16).0.boundingBoxOfPath) })
    XCTAssertGreaterThan(w[.done]!.width, w[.waiting]!.width * 1.5) // happy crescent: wide and flat
    XCTAssertLessThan(w[.done]!.height, w[.waiting]!.height * 0.5)
    XCTAssertLessThan(w[.working]!.height, w[.waiting]!.height) // focused: narrower than the wide-awake look
    XCTAssertNotEqual(w[.error]!, w[.idle]!)
  }

  func testPoseIsFiniteAndTheDoneHopPlaysOnce() {
    for s in MateShape.allCases {
      for m in MateMood.allCases {
        for t in stride(from: 0.0, to: 30.0, by: 0.37) {
          for animate in [true, false] {
            let p = CrewGeo.pose(mood: m, shape: s, t: t, age: t, seed: 7, animate: animate, nudge: true)
            for v in [p.dx, p.dy, p.rot, p.sx, p.sy, p.bang] { XCTAssertTrue(v.isFinite, "\(s) \(m) \(t)") }
            XCTAssertTrue(p.sx > 0.5 && p.sy > 0.5)
          }
        }
      }
    }
    // The hop lifts the body during the first 1.5 s and never again.
    let rest = CrewGeo.pose(mood: .done, shape: .squircle, t: 0, age: 99, seed: 1, animate: false, nudge: false).dy
    let high = (0..<150).map { CrewGeo.pose(mood: .done, shape: .squircle, t: 0, age: Double($0) / 100, seed: 1, animate: true, nudge: false).dy }.min()!
    XCTAssertLessThan(high, rest - 20)
    XCTAssertEqual(CrewGeo.pose(mood: .done, shape: .squircle, t: 40, age: 40, seed: 1, animate: true, nudge: false).dy, rest, accuracy: 3) // breathing only
  }

  func testNudgeOnlyForNeedsYouMoodsAndOnlyWhenWanted() {
    func moved(_ mood: MateMood, nudge: Bool, age: Double) -> Bool {
      let a = CrewGeo.pose(mood: mood, shape: .hex, t: age, age: age, seed: 1, animate: true, nudge: nudge)
      let b = CrewGeo.pose(mood: mood, shape: .hex, t: age, age: age, seed: 1, animate: true, nudge: false)
      return a != b
    }
    XCTAssertTrue(moved(.waiting, nudge: true, age: 0.1)) // a burst on entering
    XCTAssertFalse(moved(.waiting, nudge: true, age: 3)) // quiet between bursts
    XCTAssertTrue(moved(.waiting, nudge: true, age: 7.1)) // repeats every 7 s
    XCTAssertTrue(moved(.error, nudge: true, age: 10.05)) // every 10 s
    XCTAssertFalse(moved(.error, nudge: true, age: 5))
    XCTAssertFalse(moved(.waiting, nudge: false, age: 0.1))
    XCTAssertFalse(moved(.working, nudge: true, age: 0.1))
    XCTAssertFalse(moved(.done, nudge: true, age: 7.1))
  }

  func testBlinkClosesBrieflyAndStillMotionIsFlat() {
    let samples = stride(from: 0.0, to: 20.0, by: 0.02).map { CrewGeo.eyeOpen(mood: .working, t: $0, seed: 3) }
    XCTAssertLessThan(samples.min()!, 0.2)
    XCTAssertGreaterThan(Double(samples.filter { $0 > 0.99 }.count) / Double(samples.count), 0.9)
    XCTAssertEqual(CrewGeo.pose(mood: .working, shape: .pebble, t: 5, age: 5, seed: 1, animate: false, nudge: true), CrewGeo.pose(mood: .working, shape: .pebble, t: 9, age: 9, seed: 1, animate: false, nudge: true))
  }

  func testHexColors() {
    XCTAssertEqual(CrewMember.mood(of: .running), .working)
    XCTAssertEqual(CrewMember.mood(of: .needs), .waiting)
  }
}
