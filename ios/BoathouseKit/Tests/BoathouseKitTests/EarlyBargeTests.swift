import XCTest
@testable import BoathouseKit

final class BargeGateTests: XCTestCase {
    func testEchoWindowIgnored() {
        var g = BargeGate(); _ = g.playbackStarted()
        XCTAssertEqual(g.frame(rms: 0.5, ms: 64), .none)
        XCTAssertEqual(g.frame(rms: 0.5, ms: 64), .none) // 128 ms, still in echo window
    }
    func testDuckThenCut() {
        var g = BargeGate(); _ = g.playbackStarted()
        _ = g.frame(rms: 0, ms: 160)
        XCTAssertEqual(g.frame(rms: 0.5, ms: 64), .duck)
        XCTAssertEqual(g.frame(rms: 0.5, ms: 64), .cut)
        XCTAssertEqual(g.frame(rms: 0.5, ms: 64), .none)
    }
    func testShortSpikeRestores() {
        var g = BargeGate(); _ = g.playbackStarted()
        _ = g.frame(rms: 0, ms: 160)
        XCTAssertEqual(g.frame(rms: 0.5, ms: 64), .duck)
        XCTAssertEqual(g.frame(rms: 0.0, ms: 100), .none)
        XCTAssertEqual(g.frame(rms: 0.0, ms: 64), .restore)
        XCTAssertFalse(g.ducked)
    }
    func testNotPlayingNeverCuts() {
        var g = BargeGate()
        XCTAssertEqual(g.frame(rms: 1, ms: 500), .none)
    }
}

final class SpeculateTests: XCTestCase {
    func testSpeculateOnlyFinishedShortPhrases() {
        XCTAssertTrue(Endpoint.canSpeculate("what's on my calendar"))
        XCTAssertFalse(Endpoint.canSpeculate("send it to Sam and"))
        XCTAssertFalse(Endpoint.canSpeculate("hi"))
    }
}
