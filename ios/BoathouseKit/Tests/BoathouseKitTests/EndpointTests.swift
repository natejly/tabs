import XCTest
@testable import BoathouseKit

final class EndpointTests: XCTestCase {
    func testShortPauseDoesNotEnd() {
        // A finished-looking phrase still waits well over a breath.
        XCTAssertGreaterThanOrEqual(Endpoint.holdMs(text: "What's on my calendar?", maxMs: 500), 1200)
        XCTAssertGreaterThanOrEqual(Endpoint.holdMs(text: "check my email", maxMs: 500), 1200)
    }
    func testLongPauseEnds() {
        // Silence past the hold ends the turn.
        let hold = Endpoint.holdMs(text: "check my email.", maxMs: 500)
        XCTAssertLessThan(hold, 3000)
        XCTAssertGreaterThanOrEqual(5000, hold)
    }
    func testTrailingOffWaitsLonger() {
        XCTAssertGreaterThanOrEqual(Endpoint.holdMs(text: "send it to Sam and", maxMs: 1000), 2200)
        XCTAssertEqual(Endpoint.holdMs(text: "first,", maxMs: 3000), 3000)
        XCTAssertGreaterThan(Endpoint.holdMs(text: "send it to Sam and", maxMs: 500), Endpoint.holdMs(text: "send it to Sam.", maxMs: 500))
    }
    func testHoldScalesWithLength() {
        let short = Endpoint.holdMs(text: "Check my email.", maxMs: 500)
        let long = Endpoint.holdMs(text: String(repeating: "word ", count: 30) + "done.", maxMs: 500)
        XCTAssertGreaterThan(long, short)
        XCTAssertLessThanOrEqual(long - short, 1500)
    }
    func testNeverBelowMin() { XCTAssertEqual(Endpoint.holdMs(text: "hi.", maxMs: 100), Endpoint.minHoldMs) }

    func testMergeAppendsPartials() {
        var m = TranscriptMerge()
        m.update("hello"); m.update("hello there"); XCTAssertEqual(m.full, "hello there")
    }
    func testMergeSurvivesTaskReset() {
        var m = TranscriptMerge()
        m.update("send an email to Sam")
        m.commit() // task ended
        m.update("about lunch"); m.update("about lunch tomorrow")
        XCTAssertEqual(m.full, "send an email to Sam about lunch tomorrow")
    }
    func testMergeSilentResetKeepsOldText() {
        var m = TranscriptMerge()
        m.update("send an email to Sam about the lunch")
        m.update("tomorrow") // transcript restarted without a final
        XCTAssertEqual(m.full, "send an email to Sam about the lunch tomorrow")
    }
    func testMergeRevisionDoesNotDuplicate() {
        var m = TranscriptMerge()
        m.update("recognize speech"); m.update("Recognize speech now")
        XCTAssertEqual(m.full, "Recognize speech now")
        m.commit(); m.commit()
        XCTAssertEqual(m.full, "Recognize speech now")
    }
    func testBargeInGrace() {
        let t = Date()
        XCTAssertFalse(BargeIn.allowed(playbackStartedAt: t, now: t.addingTimeInterval(0.1)))
        XCTAssertTrue(BargeIn.allowed(playbackStartedAt: t, now: t.addingTimeInterval(0.2)))
        XCTAssertTrue(BargeIn.allowed(playbackStartedAt: nil))
    }
}
