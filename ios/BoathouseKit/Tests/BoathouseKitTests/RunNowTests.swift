import XCTest
@testable import BoathouseKit

private func routine(lastRunAt: Double? = nil, result: RoutineResult? = nil) -> Routine {
    var r = try! JSONDecoder().decode(Routine.self, from: Data(#"{"id":"r","agentId":"a1","name":"Morning","state":"active"}"#.utf8))
    r.lastRunAt = lastRunAt
    r.lastResult = result
    return r
}

/// A run log that answers from a script, on a clock that moves only when the code under test waits.
@MainActor
private final class FakeServer {
    /// The row as it was at the tap.
    var row = routine()
    /// The log before the tap, then one answer per look; the last one repeats.
    var before: [RoutineRun] = []
    var beforeError: Error?
    var looks: [Result<[RoutineRun], Error>] = []
    /// Seconds each look takes to answer.
    var lookTakes: TimeInterval = 0
    /// The look (from 0) during which the app sleeps for three hours: the phone is in a pocket, or another app is in front.
    var asleepAt: Int?
    var startError: Error?

    private(set) var looked = 0
    private(set) var starts = 0
    private(set) var reloads = 0
    private(set) var said: [String] = []
    private var asked = false
    private var clock: TimeInterval = 0

    private func log() throws -> [RoutineRun] {
        guard asked else {
            asked = true
            if let beforeError { throw beforeError }
            return before
        }
        clock += lookTakes
        if looked == asleepAt { clock += 3 * 3600 }
        let i = min(looked, looks.count - 1)
        looked += 1
        return try looks[i].get()
    }
    private func begin() throws {
        if let startError { throw startError }
        starts += 1
    }
    func follow() async -> RunNote? {
        await RunNow.follow(
            row,
            runs: { try self.log() },
            start: { try self.begin() },
            started: { self.reloads += 1 },
            say: { note in self.said.append(note.text) },
            now: { self.clock },
            sleep: { seconds in self.clock += seconds })
    }
}

final class RunNowTests: XCTestCase {
    private func logged(_ id: String, _ at: Double, _ status: String, _ summary: String? = nil) -> RoutineRun {
        RoutineRun(id: id, startedAt: at, endedAt: status == "running" ? nil : at + 5, status: status, summary: summary)
    }

    @MainActor
    func testFollowsItsOwnRunNotALaterOne() async {
        let s = FakeServer()
        let old = logged("old", 1, "ok"), going = logged("mine", 10, "running"), mine = logged("mine", 10, "failed", "No plan"), webhook = logged("webhook", 12, "running")
        s.before = [old]
        s.looks = [.success([old]), .success([going, old]), .success([webhook, mine, old])]
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Failed: No plan")
        XCTAssertEqual(note?.startedAt, 10)
        XCTAssertEqual(s.starts, 1)
        XCTAssertEqual(s.reloads, 1)
        XCTAssertEqual(s.looked, 3)
    }

    @MainActor
    func testGivesUpByTimeWhenEveryLookTimesOut() async {
        let s = FakeServer()
        s.lookTakes = 30
        s.looks = [.failure(APIError.transport("no answer"))]
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Could not check how it went.")
        XCTAssertGreaterThan(s.looked, 15)
        XCTAssertLessThan(s.looked, 25, "about ten minutes, not 400 looks of 30 s each")
    }

    @MainActor
    func testTimeAsleepDoesNotCount() async {
        let s = FakeServer()
        let going = logged("mine", 10, "running"), done = logged("mine", 10, "ok")
        s.asleepAt = 1
        s.looks = [.success([going]), .failure(APIError.transport("the socket died asleep")), .success([going]), .success([done])]
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Done")
    }

    @MainActor
    func testStillRunningAtTheEndOfTheWatch() async {
        let s = FakeServer()
        let going = logged("mine", 10, "running")
        s.looks = [.success([going])]
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Still running.")
        XCTAssertEqual(note?.startedAt, 10)
        XCTAssertNil(note?.endedAt)
    }

    @MainActor
    func testSaysWhenItDidNotStart() async {
        let s = FakeServer()
        let old = logged("old", 1, "ok")
        s.before = [old]
        s.looks = [.success([old])]
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Did not start. Check that the Bot is not paused.")
        XCTAssertEqual(s.looked, RunNow.startLooks)
    }

    @MainActor
    func testStopsWhenThePhoneIsUnpairedOrTheRoutineIsGone() async {
        let unpaired = FakeServer()
        unpaired.looks = [.failure(APIError.unauthorized)]
        let first = await unpaired.follow()
        XCTAssertEqual(first?.text, "This phone was unpaired.")
        XCTAssertEqual(unpaired.looked, 1)

        let gone = FakeServer()
        gone.looks = [.failure(APIError.notFound("No such routine"))]
        let second = await gone.follow()
        XCTAssertEqual(second?.text, "This routine was deleted.")
        XCTAssertEqual(gone.looked, 1)
    }

    @MainActor
    func testStopsQuietlyOnAnotherServer() async {
        let s = FakeServer()
        let going = logged("mine", 10, "running")
        s.looks = [.success([going]), .failure(CancellationError())]
        let note = await s.follow()
        XCTAssertNil(note)
        XCTAssertEqual(s.looked, 2)

        let early = FakeServer()
        early.startError = CancellationError()
        let none = await early.follow()
        XCTAssertNil(none)
        XCTAssertEqual(early.looked, 0)
    }

    /// Another tap would only queue a second run. The line goes when the run it speaks of is over.
    @MainActor
    func testAlreadyRunningClearsWhenThatRunEnds() async {
        let s = FakeServer()
        let going = logged("cron", 10, "running"), over = logged("cron", 10, "ok")
        s.before = [going]
        s.looks = [.success([going]), .success([going]), .success([over])]
        let note = await s.follow()
        XCTAssertEqual(s.said, ["Already running."])
        XCTAssertEqual(s.starts, 0)
        XCTAssertEqual(s.looked, 3)
        XCTAssertNil(note)
    }

    @MainActor
    func testARefusedStartSaysWhy() async {
        let s = FakeServer()
        s.startError = APIError.server(status: 409, message: "Everything is stopped.")
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Everything is stopped.")
        XCTAssertEqual(s.reloads, 0)
        XCTAssertEqual(s.looked, 0)
    }

    func testAnOutcomeIsNotShownUnderANewerResult() {
        let done = RunNote("Done", about: logged("mine", 10_000, "ok"), on: routine()) // ended at 10_005
        XCTAssertFalse(done.isOld(for: routine(lastRunAt: nil, result: nil)), "the row is not reloaded yet")
        XCTAssertFalse(done.isOld(for: routine(lastRunAt: 10_000, result: RoutineResult(at: 10_006, outcome: "ok", text: nil))), "its own result, written a moment after the log")
        XCTAssertTrue(done.isOld(for: routine(lastRunAt: 90_000, result: RoutineResult(at: 10_004, outcome: "ok", text: nil))), "a newer run is going")
        XCTAssertTrue(done.isOld(for: routine(lastRunAt: 10_000, result: RoutineResult(at: 90_000, outcome: "rejected", text: "skipped"))), "a newer run was skipped, which moves only the result")

        let still = RunNote("Still running.", about: logged("mine", 10_000, "running"), on: routine())
        XCTAssertFalse(still.isOld(for: routine(lastRunAt: 10_000, result: RoutineResult(at: 5_000, outcome: "ok", text: nil))))
        XCTAssertTrue(still.isOld(for: routine(lastRunAt: 10_000, result: RoutineResult(at: 60_000, outcome: "ok", text: nil))), "it ended")
    }

    /// With no run to name, a note goes by the row as it was at the tap: it stays under that row and goes with the next run or result.
    @MainActor
    func testANoteAboutNoRunGoesWithTheNextRun() async {
        let never = routine()
        let ranBefore = routine(lastRunAt: 50_000, result: RoutineResult(at: 55_000, outcome: "ok", text: nil))
        let offline = APIError.transport("The server did not answer.")
        for row in [never, ranBefore] {
            let refused = FakeServer(), silent = FakeServer(), lost = FakeServer(), unpaired = FakeServer()
            for s in [refused, silent, lost, unpaired] { s.row = row }
            refused.beforeError = offline
            refused.startError = offline
            silent.looks = [.success([])]
            lost.looks = [.failure(offline)]
            unpaired.looks = [.failure(APIError.unauthorized)]
            for (server, text) in [(refused, "The server did not answer."), (silent, "Did not start. Check that the Bot is not paused."), (lost, "Could not check how it went."), (unpaired, "This phone was unpaired.")] {
                guard let note = await server.follow() else { XCTFail("no note: \(text)"); continue }
                XCTAssertEqual(note.text, text)
                XCTAssertFalse(note.isOld(for: row), "nothing new: \(text)")
                XCTAssertTrue(note.isOld(for: routine(lastRunAt: 90_000, result: row.lastResult)), "a newer run is going: \(text)")
                XCTAssertTrue(note.isOld(for: routine(lastRunAt: row.lastRunAt, result: RoutineResult(at: 90_000, outcome: "rejected", text: "skipped"))), "a newer run was skipped: \(text)")
            }
        }
    }

    /// The log could not be read before the tap, so the run it started cannot be told from another. That run moves the row's last run at once; the line stays until there is a result.
    @MainActor
    func testAskedToRunStaysUntilThereIsAResult() async {
        let s = FakeServer()
        let result = RoutineResult(at: 55_000, outcome: "ok", text: nil)
        s.row = routine(lastRunAt: 50_000, result: result)
        s.beforeError = APIError.transport("The server did not answer.")
        let note = await s.follow()
        XCTAssertEqual(note?.text, "Asked to run.")
        XCTAssertEqual(s.starts, 1)
        XCTAssertEqual(note?.isOld(for: routine(lastRunAt: 90_000, result: result)), false)
        XCTAssertEqual(note?.isOld(for: routine(lastRunAt: 90_000, result: RoutineResult(at: 95_000, outcome: "ok", text: nil))), true)
    }
}
