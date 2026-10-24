import XCTest
@testable import BoathouseKit

final class VisibilityTests: XCTestCase {
    private func entry(_ b: EntryBody) -> Entry { Entry(seq: 1, entryId: "e", agentId: "a", body: b) }
    private func um(_ initiator: String, from: BotFrom? = nil) -> EntryBody {
        .userMessage(UserMessageBody(text: "x", initiator: initiator, from: from))
    }
    private func tool(_ name: String, input: JSONValue? = nil, via: String? = nil) -> EntryBody {
        .toolCall(ToolCallBody(toolUseId: "t", name: name, input: input, via: via))
    }

    func testShownKinds() {
        let shown: [EntryBody] = [
            um("user"), um("agent", from: BotFrom(agentId: "b", name: "B")),
            .assistantText(AssistantTextBody(text: "t")), .notice(NoticeBody(text: "n")), .error(ErrorBody(message: "m")),
            .document(DocumentBody(documentId: "d", title: "t")), .artifact(ArtifactBody(type: "doc", id: "i", title: "t")),
            .digest(DigestBody(items: [])), .routineReport(RoutineReportBody(routineId: "r", name: "n", text: "t")),
            .eventLine(EventLineBody(text: "New routine")),
            tool("message_bot"), tool("ask_bot"), tool("task", input: .object(["agent": .string("b")])), .unknown(kind: "future"),
        ]
        for b in shown { XCTAssertTrue(Visibility.isShown(entry(b)), b.kind) }
    }

    func testHiddenKinds() {
        let hidden: [EntryBody] = [
            um("routine"), um("heartbeat"), um("task"),
            .thinking(ThinkingBody()), .plan(PlanBody(todos: [])),
            .routineEvent(RoutineEventBody(routineId: "r", name: "n", event: "fired")),
            .taskEvent(TaskEventBody(taskId: "t", title: "t", event: "started")),
            tool("host_shell"), tool("pass"), tool("task"), tool("ask_bot", via: "outer"),
        ]
        for b in hidden { XCTAssertFalse(Visibility.isShown(entry(b)), b.kind) }
    }

    func testErrorText() {
        XCTAssertEqual(Visibility.errorText("Out of credit"), "Out of credit")
        XCTAssertEqual(Visibility.errorText("{\"error\":1}"), "Something went wrong. Try again.")
        XCTAssertEqual(Visibility.errorText("request failed: HTTP 500"), "Something went wrong. Try again.")
    }

    func testRailModel() {
        func agent(_ id: String, last: Double, archived: Bool = false, home: String? = nil) -> Agent {
            try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","lastActiveAt":\#(last),"archived":\#(archived),"isMain":false\#(home.map { ",\"homeCrewId\":\"\($0)\"" } ?? "")}"#.utf8))
        }
        let now = 100.0 * 86_400_000
        let st = CrewsState(crews: [try! JSONDecoder().decode(Crew.self, from: Data(#"{"id":"c","name":"C","memberIds":["m"]}"#.utf8))],
                            layout: CrewLayout(order: ["c"], pins: ["p"], members: ["c": ["m"]]))
        let m = Rail.model(agents: [agent("p", last: now), agent("m", last: now, home: "c"), agent("r", last: now - 1), agent("old", last: 1), agent("arc", last: now, archived: true)], crewsState: st, nowMs: now)
        XCTAssertEqual(m.pinned, ["p"])
        XCTAssertEqual(m.crews.first?.homeMembers, ["m"])
        XCTAssertEqual(m.recent, ["r"])
        XCTAssertEqual(m.bench, ["old", "arc"])
    }
}
