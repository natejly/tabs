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
            .notice(NoticeBody(text: "New topic", fresh: true)), // /clear's divider: no row
        ]
        for b in hidden { XCTAssertFalse(Visibility.isShown(entry(b)), b.kind) }
        XCTAssertTrue(Visibility.isShown(entry(.taskEvent(TaskEventBody(taskId: "t", title: "t", event: "failed"))))) // offers Retry
    }

    func testSimpleModeFilters() {
        func widget(_ t: String) -> EntryBody { .widget(WidgetBody(pluginId: nil, type: t, data: nil, fallback: "f", state: nil, note: nil, toolUseId: nil)) }
        func text(_ t: String, streaming: Bool? = nil) -> EntryBody { .assistantText(AssistantTextBody(text: t, streaming: streaming)) }
        XCTAssertTrue(Visibility.isShown(entry(widget("core.choice"))))
        XCTAssertTrue(Visibility.isShown(entry(widget("shop.Checkout"))))
        XCTAssertFalse(Visibility.isShown(entry(widget("canvas.preview"))))
        XCTAssertTrue(Visibility.isShown(entry(widget("claude-code.session")))) // the one living task card: approve, stop, resume and the PR link are on it
        XCTAssertFalse(Visibility.isShown(entry(text("On it."))))
        XCTAssertFalse(Visibility.isShown(entry(text("Working on it! On it"))))
        XCTAssertFalse(Visibility.isShown(entry(text("  "))))
        XCTAssertTrue(Visibility.isShown(entry(text("", streaming: true))))
        XCTAssertTrue(Visibility.isShown(entry(text("On it, then I will email Sam."))))
        XCTAssertNil(Visibility.presenceLine("Working on it"))
        XCTAssertEqual(Visibility.presenceLine(" Running tests "), "Running tests")
        XCTAssertEqual(Visibility.surfaceError("HTTP 500 boom"), "Something went wrong.")
        XCTAssertEqual(Visibility.surfaceError("Stopped by you"), "Stopped by you")
    }

    func testPlainPlugins() throws {
        func row(_ j: String) throws -> AppRow { try JSONDecoder().decode(AppRow.self, from: Data(j.utf8)) }
        XCTAssertTrue(try row(#"{"id":"memory","name":"M","kind":"builtin","enabledGlobally":true}"#).plainPlugin)
        XCTAssertFalse(try row(#"{"id":"claude-code","name":"C","kind":"builtin","app":true}"#).plainPlugin)
        XCTAssertFalse(try row(#"{"id":"pkg:x","name":"X","kind":"builtin","enabledGlobally":false}"#).plainPlugin)
        XCTAssertTrue(try row(#"{"id":"pkg:y","name":"Y","kind":"builtin","enabledGlobally":true}"#).plainPlugin)
    }

    func testErrorText() {
        XCTAssertEqual(Visibility.errorText("Out of credit"), "Out of credit")
        XCTAssertEqual(Visibility.errorText("{\"error\":1}"), "Something went wrong.")
        XCTAssertEqual(Visibility.errorText("request failed: HTTP 500"), "Something went wrong.")
        let plain = "Something went wrong."
        for raw in [
            "Model error (400): messages.0.content: invalid_request_error", "Anthropic error: Connection error. (api_error)", "openai error: bad gateway",
            "overloaded_error", "TypeError: Cannot read properties of undefined (reading 'x')", "Error: boom", "SyntaxError: Unexpected token < in JSON",
            "ENOENT: no such file or directory, open '/Users/me/x.json'", "connect ECONNREFUSED 127.0.0.1:4000", "getaddrinfo ENOTFOUND api.example.com",
            "EAI_AGAIN", "UND_ERR_SOCKET", "EACCES", "EPERM", "fetch failed", "x is not a function", "value was undefined", "SQLITE_BUSY: locked",
            "HTTP 502", "status 500", "failed\n    at run (/app/loop.ts:12:3)", "at Foo (bar.js:1:2)", "see loop.ts:908", "two\nlines",
            "[1]", "Something went wrong; try again", String(repeating: "a", count: 200),
        ] { XCTAssertEqual(Visibility.errorText(raw), plain, raw) }
        for ok in [
            "Model provider is overloaded", "The Claude API key was rejected", "Rate limited by the model provider; try again shortly",
            "This phone was unpaired.", "The original file is gone.", "Stopped.", "The Internet connection appears to be offline.",
        ] { XCTAssertEqual(Visibility.errorText(ok), ok) }
        XCTAssertEqual(Visibility.errorText("Lost connection to the model provider (read ECONNRESET); try again"), "Lost connection to the model provider; try again")
    }

    func testAPIErrorSanitizes() {
        XCTAssertEqual(APIError.server(status: 500, message: "Model error (500): boom").errorDescription, "Something went wrong.")
        XCTAssertEqual(APIError.server(status: 500, message: "Model error (500): boom").detail, "Model error (500): boom")
        XCTAssertEqual(APIError.transport("The Internet connection appears to be offline.").errorDescription, "The Internet connection appears to be offline.")
        XCTAssertEqual(APIError.notFound("ENOENT x").errorDescription, "Something went wrong.")
        XCTAssertEqual(APIError.unauthorized.errorDescription, "This phone was unpaired.")
    }

    func testRailModel() {
        func agent(_ id: String, last: Double, archived: Bool = false) -> Agent {
            try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","lastActiveAt":\#(last),"archived":\#(archived),"isMain":false}"#.utf8))
        }
        let now = 100.0 * 86_400_000
        let st = CrewsState(crews: [try! JSONDecoder().decode(Crew.self, from: Data(#"{"id":"c","name":"C","memberIds":["m"]}"#.utf8))],
                            layout: CrewLayout(order: ["c"], pins: ["p"]))
        let m = Rail.model(agents: [agent("p", last: now), agent("m", last: now), agent("r", last: now - 1), agent("old", last: 1), agent("arc", last: now, archived: true)], crewsState: st, nowMs: now)
        XCTAssertEqual(m.pinned, ["p"])
        XCTAssertEqual(m.crews.map(\.crew.id), ["c"])
        XCTAssertEqual(m.recent, ["m", "r"]) // a crew member keeps its own row
        XCTAssertEqual(m.bench, ["old", "arc"])
        let u = Rail.unlisted(agents: ["arc", "h", "o", "v"].map { id in try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","kind":"bot","isMain":false,"archived":\#(id == "arc"),"hidden":\#(id == "h" || id == "o")}"#.utf8)) }, keep: "o")
        XCTAssertEqual(u.map(\.id), ["h", "arc"])
    }

    func testRailModelKeepsArchivedCrewMemberOnTheBench() {
        let member = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"member","name":"Member","kind":"bot","archived":true,"isMain":false}"#.utf8))
        let crew = try! JSONDecoder().decode(Crew.self, from: Data(#"{"id":"crew","name":"Crew","memberIds":["member"]}"#.utf8))
        let model = Rail.model(agents: [member], crewsState: CrewsState(crews: [crew], layout: CrewLayout(order: ["crew"])), nowMs: 0)
        XCTAssertEqual(model.crews.map(\.crew.id), ["crew"])
        XCTAssertEqual(model.bench, ["member"])
        XCTAssertEqual(Rail.unlisted(agents: [member]).map(\.id), ["member"])
    }

    func testRailModelMovesArchivedPinnedBotToBench() {
        let archived = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"archived","name":"Archived","archived":true,"isMain":false,"lastActiveAt":8640000000}"#.utf8))
        let model = Rail.model(agents: [archived], crewsState: CrewsState(crews: [], layout: CrewLayout(order: [], pins: ["archived"])), nowMs: 8640000000)
        XCTAssertEqual(model.pinned, [])
        XCTAssertEqual(model.bench, ["archived"])
    }

    private func widget(_ type: String, _ data: JSONValue) -> WidgetBody { WidgetBody(type: type, data: data, fallback: "f", state: "active") }
    private let act: JSONValue = .object(["label": .string("Open"), "action": .string("open")])

    func testActionlessNoticesHidden() {
        let row = widget("core.notice", .object(["row": .string("ok"), "title": .string("Ready for review: x")]))
        let items = widget("core.notice", .object(["title": .string("2 things need a look"), "items": .array([.string("a")]), "actions": .array([])]))
        for w in [row, items] {
            XCTAssertTrue(Visibility.isHiddenNotice(w))
            XCTAssertFalse(Visibility.isShown(entry(.widget(w))))
        }
    }

    func testNoticeWithActionsShownAndOthersUnaffected() {
        let n = widget("core.notice", .object(["row": .string("ok"), "actions": .array([act])]))
        XCTAssertFalse(Visibility.isHiddenNotice(n))
        let c = widget("core.choice", .object([:]))
        XCTAssertFalse(Visibility.isHiddenNotice(c))
        XCTAssertTrue(Visibility.isShown(entry(.widget(c))))
    }
}
