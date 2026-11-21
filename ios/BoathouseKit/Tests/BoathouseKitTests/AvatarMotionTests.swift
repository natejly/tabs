import XCTest
@testable import BoathouseKit

final class AvatarMotionTests: XCTestCase {
    func testStateMapsToMotion() {
        XCTAssertEqual(AvatarAnim.of(.idle), .blink)
        XCTAssertEqual(AvatarAnim.of(.thinking), .bob)
        XCTAssertEqual(AvatarAnim.of(.working), .row)
        XCTAssertEqual(AvatarAnim.of(.waiting), .hop)
        XCTAssertEqual(AvatarAnim.of(.idle, talking: true), .talk)
        XCTAssertEqual(AvatarAnim.of(.working, talking: true), .talk)
    }

    func testReduceMotionStillsEveryState() {
        for s in [AgentStatus.idle, .thinking, .working, .waiting] {
            XCTAssertEqual(AvatarAnim.of(s, reduced: true), .none)
            XCTAssertEqual(AvatarAnim.of(s, talking: true, reduced: true), .none)
        }
    }

    func testBlinkPeriodIsJitteredWithinThreeToSix() {
        let ps = ["a", "b", "test", "Recruiting", "Job Finder", ""].map { AvatarAnim.blinkPeriod(seed: $0) }
        for p in ps { XCTAssertTrue((3...6).contains(p)) }
        XCTAssertGreaterThan(Set(ps).count, 3)
        XCTAssertEqual(AvatarAnim.blinkPeriod(seed: "x"), AvatarAnim.blinkPeriod(seed: "x"))
    }

    func testGlanceIsOccasionalOrderedAndStable() {
        for seed in ["a", "b", "Recruiting", "", "Job Finder", "x"] {
            let g = AvatarAnim.glance(seed: seed)
            XCTAssertTrue((6...14).contains(g.cycle))
            XCTAssertLessThanOrEqual(g.blinkAt, g.cycle - 4)
            XCTAssertGreaterThan(g.glanceAt + 1.4, g.blinkAt)
            XCTAssertLessThan(g.glanceAt + 1.4, g.cycle - 0.28)
            XCTAssertLessThanOrEqual(abs(g.dx), 3); XCTAssertLessThanOrEqual(abs(g.dy), 3)
            XCTAssertEqual(g, AvatarAnim.glance(seed: seed))
        }
        XCTAssertGreaterThan(Set(["a", "b", "c", "d", "e"].map { AvatarAnim.glance(seed: $0).cycle }).count, 3)
    }

    func testSquintAndReplyLook() {
        XCTAssertEqual(AvatarAnim.squint(.bob), 0.55); XCTAssertEqual(AvatarAnim.squint(.row), 0.55)
        XCTAssertEqual(AvatarAnim.squint(.blink), 1)
        XCTAssertTrue(AvatarAnim.finishedWork(from: .working, to: .idle))
        XCTAssertFalse(AvatarAnim.finishedWork(from: .idle, to: .idle))
        XCTAssertFalse(AvatarAnim.finishedWork(from: .idle, to: .working))
    }
}

final class AvatarSpecTests: XCTestCase {
    private func agent(_ extra: String) throws -> Agent { try JSONDecoder().decode(Agent.self, from: Data(#"{"id":"a","name":"A"\#(extra)}"#.utf8)) }

    func testFullSpecDecodes() throws {
        let a = try agent(#","avatar":{"glyph":"chart","hat":"tophat","eyewear":"monocle","accessory":"tie","colors":{"accent":"gold"}},"avatarBy":"auto""#)
        XCTAssertEqual(a.avatar, AvatarSpec(glyph: "chart", hat: "tophat", eyewear: "monocle", accessory: "tie", accent: "gold"))
        XCTAssertEqual(a.avatarBy, "auto")
    }
    func testPartialSpecDefaultsToNone() throws {
        let s = try agent(#","avatar":{"hat":"cap"}"#).avatar
        XCTAssertEqual(s, AvatarSpec(hat: "cap"))
    }
    func testGarbageNeverBreaksAgent() throws {
        for junk in [#""x""#, "5", "[1]", #"{"glyph":7,"colors":"red"}"#] {
            let a = try agent(#","avatar":\#(junk)"#)
            XCTAssertEqual(a.id, "a")
            if let s = a.avatar { XCTAssertEqual(s, AvatarSpec()) }
        }
        XCTAssertNil(try agent("").avatar)
    }
    func testEncodesProtocolShape() throws {
        let d = try JSONEncoder().encode(AvatarSpec(glyph: "star", accent: "red"))
        let o = try JSONSerialization.jsonObject(with: d) as! [String: Any]
        XCTAssertEqual((o["colors"] as? [String: String])?["accent"], "red"); XCTAssertEqual(o["glyph"] as? String, "star")
        XCTAssertEqual(AvatarSpec.label("tophat"), "Top hat")
    }
}
