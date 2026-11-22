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

@MainActor
final class EarlyTurnTests: XCTestCase {
    func testSpeculateOnlyFinishedShortPhrases() {
        XCTAssertTrue(Endpoint.canSpeculate("what's on my calendar"))
        XCTAssertFalse(Endpoint.canSpeculate("send it to Sam and"))
        XCTAssertFalse(Endpoint.canSpeculate("hi"))
    }
    func testTakeSameTextReplaysBufferedDeltas() async throws {
        let e = EarlyTurn<String> { text, onDelta in await onDelta("Let me "); await onDelta("check."); return text }
        e.note("what's on my calendar")
        try await Task.sleep(nanoseconds: 50_000_000)
        var got = ""
        let t = e.take("what's on my calendar") { got += $0 }
        XCTAssertNotNil(t)
        let r = try await t!.value
        XCTAssertEqual(r, "what's on my calendar")
        XCTAssertEqual(got, "Let me check.")
        XCTAssertEqual(e.started, 1)
    }
    func testDifferentTextDrops() {
        let e = EarlyTurn<String> { t, _ in try await Task.sleep(nanoseconds: 1_000_000_000); return t }
        e.note("what's on my calendar")
        XCTAssertNil(e.take("what's on my calendar tomorrow morning") { _ in })
        XCTAssertNil(e.pendingText)
    }
    func testSameNoteDoesNotRestart() {
        let e = EarlyTurn<String> { t, _ in try await Task.sleep(nanoseconds: 1_000_000_000); return t }
        e.note("check my email"); e.note("check my email")
        XCTAssertEqual(e.started, 1)
        e.stop()
    }
    /// Early start hides the end-of-turn hold: first audio = model latency minus the 300 ms hold overlap.
    func testEarlyStartCutsTimeToFirstDelta() async throws {
        let modelMs: UInt64 = 200, holdMs: UInt64 = 300
        let clock = ContinuousClock()
        // Without early: wait the hold, then start the model.
        var t0 = clock.now
        try await Task.sleep(nanoseconds: holdMs * 1_000_000)
        try await Task.sleep(nanoseconds: modelMs * 1_000_000)
        let late = clock.now - t0
        // With early: model starts at 80 ms quiet; take after the hold.
        let e = EarlyTurn<Int> { _, onDelta in try await Task.sleep(nanoseconds: modelMs * 1_000_000); await onDelta("x"); return 0 }
        t0 = clock.now
        try await Task.sleep(nanoseconds: UInt64(Endpoint.quietMs) * 1_000_000)
        e.note("what's on my calendar")
        try await Task.sleep(nanoseconds: (holdMs - UInt64(Endpoint.quietMs)) * 1_000_000)
        var first: ContinuousClock.Instant?
        let t = e.take("what's on my calendar") { _ in if first == nil { first = clock.now } }!
        _ = try await t.value
        let early = (first ?? clock.now) - t0
        print("time-to-first-delta: without early \(late), with early \(early)")
        XCTAssertLessThan(early, late)
    }
}
