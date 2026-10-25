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
}
