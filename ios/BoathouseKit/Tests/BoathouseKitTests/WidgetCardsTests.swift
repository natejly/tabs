import XCTest
@testable import BoathouseKit

final class WidgetCardsTests: XCTestCase {
    private func j(_ s: String) -> JSONValue { try! JSONDecoder().decode(JSONValue.self, from: Data(s.utf8)) }

    /// Every widget type the desktop renders gets a real card on the phone, never raw JSON.
    func testEveryDesktopTypeHasACard() {
        let types = ["google.event", "google.agenda", "google.tasks", "google.email", "google.thread", "google.draft", "computer.newfiles",
                     "computer.delivered", "botintro.offer", "botintro.summary", "claude-code.session", "claude-code.pick_repo"]
        for t in types {
            let m = WidgetCards.model(type: t, data: j(#"{"title":"T","role":"r","subject":"S"}"#), state: "active", fallback: "")
            XCTAssertNotNil(m, t)
            XCTAssertFalse(m!.title.contains("{"), t)
            XCTAssertFalse(m!.lines.joined().contains("{\""), t)
        }
    }

    func testEventRsvpSendsResponse() {
        let m = WidgetCards.model(type: "google.event", data: j(#"{"title":"Practice","start":"2026-10-25","allDay":true,"myResponse":"needsAction","url":"https://calendar.google.com/x"}"#), state: "active", fallback: "")!
        XCTAssertEqual(m.chip, "No reply")
        XCTAssertEqual(m.lines.first, "Sun, Oct 25 · All day")
        XCTAssertEqual(m.actions.map(\.label), ["Yes", "Maybe", "No", "Open"])
        XCTAssertEqual(m.actions[0].action, "rsvp")
        XCTAssertEqual(m.actions[0].input, ["response": .string("yes")])
        XCTAssertEqual(m.actions[3].url?.host, "calendar.google.com")
    }

    func testOrganizerCannotRsvpAndDoneHasNoActions() {
        XCTAssertEqual(WidgetCards.model(type: "google.event", data: j(#"{"title":"x","myResponse":"accepted","organizerIsMe":true}"#), state: "active", fallback: "")!.actions, [])
        XCTAssertEqual(WidgetCards.model(type: "google.event", data: j(#"{"title":"x","myResponse":"accepted"}"#), state: "done", fallback: "")!.actions, [])
    }

    func testTaskToggleSendsBoolean() throws {
        let m = WidgetCards.model(type: "google.tasks", data: j(#"{"tasks":[{"id":"t1","title":"Milk","done":false}]}"#), state: "active", fallback: "")!
        XCTAssertEqual(m.rows[0].toggle?.input, ["taskId": .string("t1"), "done": .bool(true)])
        let body = try JSONEncoder().encode(WidgetJSONActionBody(action: "toggle", input: m.rows[0].toggle!.input))
        let o = try JSONSerialization.jsonObject(with: body) as! [String: Any]
        XCTAssertEqual((o["input"] as! [String: Any])["done"] as? Bool, true)
    }

    func testEmailReplyNeedsText() {
        let m = WidgetCards.model(type: "google.email", data: j(#"{"subject":"Hi","from":{"name":"Ann"},"snippet":"yo","unread":true}"#), state: "active", fallback: "")!
        XCTAssertEqual(m.lines, ["From Ann", "yo"])
        XCTAssertEqual(m.actions.first?.textKey, "body")
        XCTAssertEqual(m.actions.map(\.action), ["reply", "archive"])
    }

    func testDraftSendAndPickRepo() {
        XCTAssertEqual(WidgetCards.model(type: "google.draft", data: j(#"{"to":["a@b.c"],"subject":"S","body":"B"}"#), state: "active", fallback: "")!.actions.map(\.action), ["send", "discard"])
        let p = WidgetCards.model(type: "claude-code.pick_repo", data: j(#"{"brief":{"prompt":"fix it\nmore"},"choices":[{"path":"/r","label":"repo"}]}"#), state: "active", fallback: "")!
        XCTAssertEqual(p.lines, ["fix it"])
        XCTAssertEqual(p.actions.first?.input, ["path": .string("/r")])
    }

    func testUnknownUsesTitleOrFallbackText() {
        XCTAssertEqual(WidgetCards.model(type: "meetings.card", data: j(#"{"title":"Standup","summary":"Notes"}"#), state: "done", fallback: "x")!.lines, ["Notes"])
        XCTAssertEqual(WidgetCards.model(type: "x.y", data: nil, state: nil, fallback: "Plain words")!.title, "Plain words")
        XCTAssertNil(WidgetCards.model(type: "x.y", data: nil, state: nil, fallback: ""))
    }

    func testAmbitionPlanCard() {
        let m = WidgetCards.model(type: "ambition.plan", data: j(#"{"altitude":"ship it","depth":"read logs","range":"SRE","verify":"run tests","verdict":"unverified","reason":"Finished without a check.","judge":"tool"}"#), state: "done", fallback: "Plan")!
        XCTAssertEqual(m.chip, "Not verified")
        XCTAssertEqual(m.lines, ["Goal: ship it", "Approach: read logs", "Borrowed from: SRE", "Check: run tests", "Why: Finished without a check.", "Checked by: a tool run"])
        XCTAssertNil(WidgetCards.model(type: "ambition.plan", data: j(#"{"altitude":"a"}"#), state: "active", fallback: "")!.chip)
        XCTAssertTrue(Visibility.isDecisionWidget("ambition.plan"))
    }

    func testChoiceAndConfirmStillParse() {
        XCTAssertNotNil(ChoiceCard.parse(type: "core.choice", data: j(#"{"title":"Which?","options":[{"id":"a","label":"A"},{"id":"b","label":"B"}]}"#)))
        XCTAssertEqual(ChoiceCard.parse(type: "core.confirm", data: j(#"{"title":"Go?","label":"Do it"}"#))?.kind, .confirm("Do it"))
    }
}

final class VoiceThreadTests: XCTestCase {
    func testTurnLines() throws {
        let lines = [#"{"t":"Let me "}"#, #"{"t":"check."}"#, "", #"{"done":true,"said":"Let me check.","handoff":true,"end":false}"#].compactMap(VoiceTurnLine.parse)
        XCTAssertEqual(lines.count, 3)
        XCTAssertEqual(try VoiceTurnResult.fold(lines), VoiceTurnResult(said: "Let me check.", handoff: true, end: false))
        XCTAssertThrowsError(try VoiceTurnResult.fold([.error("nope")]))
        XCTAssertEqual(try VoiceTurnResult.fold([.delta("a"), .delta("b"), .done(said: nil, handoff: false, end: true)]), VoiceTurnResult(said: "ab", handoff: false, end: true))
    }

    func testThreadCapsAtFourTurns() {
        var lines: [TalkLine] = []
        for i in 0..<6 { lines.append(TalkLine(id: 2 * i, who: .user, text: "u\(i)")); lines.append(TalkLine(id: 2 * i + 1, who: .bot, text: "b\(i)")) }
        let v = VoiceThread.visible(lines)
        XCTAssertEqual(v.first?.text, "u2")
        XCTAssertEqual(v.count, 8)
        XCTAssertEqual(VoiceThread.visible(Array(lines.prefix(3))).count, 3)
    }

    func testSummaryDecodes() throws {
        let s = try JSONDecoder().decode(VoiceSummary.self, from: Data(#"{"type":"summary","agentId":"a","text":"Done."}"#.utf8))
        XCTAssertEqual(s.text, "Done.")
    }

    func testClaudeCodeQuestionsParseLikeCoreQuestions() {
        let d = try! JSONDecoder().decode(JSONValue.self, from: Data(#"{"title":"Claude Code: DB","sessionId":"s1","questions":[{"id":"q1","question":"Which?","options":[{"id":"o1","label":"A"},{"id":"o2","label":"B"}],"multi":false}]}"#.utf8))
        XCTAssertEqual(QuestionsWidget.parse(type: "claude-code.questions", data: d)?.questions.first?.options.count, 2)
        XCTAssertNil(QuestionsWidget.parse(type: "other.questions", data: d))
        XCTAssertTrue(Visibility.isDecisionWidget("claude-code.questions"))
    }
}
