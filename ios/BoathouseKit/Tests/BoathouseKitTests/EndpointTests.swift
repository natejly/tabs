import XCTest
@testable import BoathouseKit

final class EndpointTests: XCTestCase {
    func testFinishedPhraseUsesShortHold() {
        XCTAssertEqual(Endpoint.holdMs(text: "What's on my calendar?", maxMs: 1000), 300)
        XCTAssertEqual(Endpoint.holdMs(text: "check my email", maxMs: 1000), 300)
    }
    func testTrailingOffWaitsForPauseSetting() {
        XCTAssertEqual(Endpoint.holdMs(text: "send it to Sam and", maxMs: 1000), 1000)
        XCTAssertEqual(Endpoint.holdMs(text: "first,", maxMs: 700), 700)
    }
    func testNeverBelowMin() { XCTAssertEqual(Endpoint.holdMs(text: "hi.", maxMs: 100), 300) }
    func testBargeInGrace() {
        let t = Date()
        XCTAssertFalse(BargeIn.allowed(playbackStartedAt: t, now: t.addingTimeInterval(0.1)))
        XCTAssertTrue(BargeIn.allowed(playbackStartedAt: t, now: t.addingTimeInterval(0.2)))
        XCTAssertTrue(BargeIn.allowed(playbackStartedAt: nil))
    }
}
