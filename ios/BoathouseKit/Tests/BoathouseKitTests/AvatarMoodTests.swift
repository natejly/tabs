import XCTest
@testable import BoathouseKit

final class AvatarMoodTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_000_000)
    private func e(_ b: EntryBody, ago: Double = 100) -> Entry {
        Entry(seq: Int.random(in: 1...1 << 30), entryId: UUID().uuidString, agentId: "a", body: b, createdAt: (now.timeIntervalSince1970 - ago) * 1000)
    }
    private func user(_ ago: Double = 100, steering: Bool? = nil) -> Entry {
        e(.userMessage(UserMessageBody(text: "hi", steering: steering)), ago: ago)
    }
    private func text(_ ago: Double = 100, streaming: Bool? = nil, done: Bool = true) -> Entry {
        e(.assistantText(AssistantTextBody(text: "x", streaming: streaming, turn: done ? TurnStats() : nil)), ago: ago)
    }
    private func notice(_ ago: Double) -> Entry { e(.notice(NoticeBody(text: "Stopped after 20 tool rounds")), ago: ago) }
    private func tool(_ ago: Double = 100, status: String = "done") -> Entry {
        e(.toolCall(ToolCallBody(toolUseId: "t", name: "n", status: status)), ago: ago)
    }
    private func mood(_ s: AgentStatus, approval: Bool = false, _ es: [Entry], talking: Bool = false, finished: Double? = nil) -> AvatarMood {
        AvatarMood.of(status: s, needsApproval: approval, entries: es, talking: talking, finishedAt: finished.map { now.addingTimeInterval(-$0) }, now: now).mood
    }

    private func mood(_ es: [Entry], talking: Bool = false, finished: Double? = nil) -> AvatarMood { mood(.idle, es, talking: talking, finished: finished) }

    func testApprovalBeatsEverything() {
        XCTAssertEqual(mood(.working, approval: true, [user(1, steering: true)], talking: true), .approval)
        XCTAssertEqual(mood(.waiting, []), .approval)
    }
    func testSteeringSurprisedWindow() {
        XCTAssertEqual(mood([user(2, steering: true)]), .surprised)
        XCTAssertNotEqual(mood([user(3, steering: true)]), .surprised)
        XCTAssertNotEqual(mood([user(1)]), .surprised)
    }
    func testSpeakingAndBusy() {
        XCTAssertEqual(mood([user()], talking: true), .speaking)
        XCTAssertEqual(mood([text(1, streaming: true)]), .speaking)
        XCTAssertEqual(mood(.working, [user()]), .working)
        XCTAssertEqual(mood(.thinking, [user()]), .thinking)
    }
    func testErrorAndSadWindows() {
        XCTAssertEqual(mood([e(.error(ErrorBody(message: "x")), ago: 299)]), .error)
        XCTAssertNotEqual(mood([e(.error(ErrorBody(message: "x")), ago: 301)]), .error)
        XCTAssertEqual(mood([tool(59, status: "cancelled")]), .sad)
        XCTAssertNotEqual(mood([tool(61, status: "cancelled")]), .sad)
        // Notices and thinking are skipped when finding the significant entry.
        XCTAssertEqual(mood([tool(30, status: "cancelled"), e(.notice(NoticeBody(text: "n")), ago: 5)]), .sad)
    }
    func testCelebratesOnlyAfterWork() {
        XCTAssertEqual(mood([user(20), tool(10), text(8)], finished: 5), .celebrating)
        XCTAssertNotEqual(mood([user(20), tool(10), text(8)], finished: 7), .celebrating)
        XCTAssertEqual(mood([user(20), text(8)], finished: 2), .idle) // plain reply
    }
    func testSleepingBoundary() {
        XCTAssertEqual(mood([text(599)]), .idle)
        XCTAssertEqual(mood([text(601)]), .sleeping)
    }
    func testEmptyIsIdle() { XCTAssertEqual(mood([]), .idle) }

    func testNoticeAfterWorkDoesNotCelebrate() {
        XCTAssertNotEqual(mood([user(20), tool(10), text(8), notice(2)], finished: 2), .celebrating)
        XCTAssertNotEqual(mood([user(20), tool(10), notice(2)], finished: 2), .celebrating)
    }
    func testInterruptedPartialDoesNotCelebrate() {
        XCTAssertNotEqual(mood([user(20), tool(10), text(2, done: false)], finished: 2), .celebrating)
        XCTAssertEqual(mood([user(20), tool(10), e(.taskEvent(TaskEventBody(taskId: "t", title: "t", event: "finished")), ago: 2)], finished: 2), .celebrating)
    }
    func testDeniedToolIsSadAndNoiseIsSkipped() {
        XCTAssertEqual(mood([tool(30, status: "denied")]), .sad)
        XCTAssertEqual(mood([tool(30, status: "denied"), e(.document(DocumentBody(documentId: "d", title: "t")), ago: 5), e(.plan(PlanBody(todos: [])), ago: 4)]), .sad)
    }
    func testDenyThenReplyIsSadNotCelebrating() {
        let deny = e(.approval(ApprovalBody(approvalId: "p", toolUseId: "t", surface: "files", title: "", summary: "", detail: "", status: .denied)), ago: 8)
        XCTAssertEqual(mood([user(20), tool(10, status: "denied"), deny, text(2)], finished: 1), .sad)
        XCTAssertNotEqual(mood([user(20), tool(10), deny, text(2)], finished: 1), .celebrating)
        // An earlier turn's denial does not touch a new turn.
        XCTAssertEqual(mood([deny, user(20), tool(10), text(2)], finished: 1), .celebrating)
    }
    func testSadRunsFromDecisionTime() {
        let deny = e(.approval(ApprovalBody(approvalId: "p", toolUseId: "t", surface: "files", title: "", summary: "", detail: "", status: .denied)), ago: 300)
        func run(_ endedAgo: Double) -> AvatarMood {
            mood([user(360), e(.toolCall(ToolCallBody(toolUseId: "t", name: "n", status: "denied", endedAt: (now.timeIntervalSince1970 - endedAgo) * 1000)), ago: 300), deny, text(0.1)], finished: 0.1)
        }
        XCTAssertEqual(run(1), .sad)
        XCTAssertEqual(AvatarMood.of(status: .idle, entries: [user(360), e(.toolCall(ToolCallBody(toolUseId: "t", name: "n", status: "denied", endedAt: (now.timeIntervalSince1970 - 1) * 1000)), ago: 300), deny, text(0.1)], now: now).until, now.addingTimeInterval(59))
        XCTAssertNotEqual(run(61), .sad)
        XCTAssertNotEqual(run(61), .celebrating)
    }
    func testFailedToolBlocksPartyButIsNotSad() {
        XCTAssertEqual(mood([user(20), tool(10, status: "error"), text(2)], finished: 1), .idle)
        XCTAssertEqual(mood([user(20), tool(12), tool(10, status: "error"), text(2)], finished: 1), .idle)
        XCTAssertEqual(mood([user(20), tool(12, status: "running"), text(2)], finished: 1), .idle)
    }
    func testUntilWakesAtWindowEnds() {
        func until(_ es: [Entry]) -> Date? { AvatarMood.of(status: .idle, entries: es, now: now).until }
        XCTAssertEqual(until([text(10)]), now.addingTimeInterval(590))
        XCTAssertEqual(until([e(.error(ErrorBody(message: "x")), ago: 100)]), now.addingTimeInterval(200))
    }
}
