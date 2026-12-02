import XCTest
@testable import BoathouseKit

final class WorkingPresenceTests: XCTestCase {
    private func reply(_ i: Int, streaming: Bool) -> Entry {
        let s = streaming ? #","streaming":true"# : ""
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"b","createdAt":0,"body":{"kind":"assistant_text","text":"hi"\#(s)}}"#.utf8))
    }

    func testShowsOnlyWhileWorking() {
        XCTAssertTrue(WorkingPresence.shows(.thinking))
        XCTAssertTrue(WorkingPresence.shows(.working))
        XCTAssertFalse(WorkingPresence.shows(.idle))
        XCTAssertFalse(WorkingPresence.shows(.waiting)) // the approval card asks instead
    }

    func testFinishedTurnHidesIt() {
        let s = WorkingPresence.status(.idle, list: [reply(1, streaming: false)])
        XCTAssertEqual(s, .idle)
        XCTAssertFalse(WorkingPresence.shows(s))
    }

    func testIdleButStreamingOrPendingReadsAsThinking() {
        XCTAssertEqual(WorkingPresence.status(.idle, list: [reply(1, streaming: false), reply(2, streaming: true)]), .thinking)
        XCTAssertEqual(WorkingPresence.status(.idle, pending: true, list: []), .thinking)
    }

    func testServerStatusWins() {
        XCTAssertEqual(WorkingPresence.status(.working, list: []), .working)
        XCTAssertEqual(WorkingPresence.status(.waiting, list: [reply(1, streaming: true)]), .waiting)
    }

    func testLine() {
        XCTAssertNil(WorkingPresence.line(.idle, activity: "Reading files"))
        XCTAssertEqual(WorkingPresence.line(.thinking, activity: nil), "Thinking")
        XCTAssertEqual(WorkingPresence.line(.working, activity: nil), "Working")
        XCTAssertEqual(WorkingPresence.line(.working, activity: "Reading files"), Visibility.presenceLine("Reading files"))
    }
}
