import XCTest
@testable import BoathouseKit

final class WidgetCardsTests: XCTestCase {
    private func j(_ s: String) -> JSONValue { try! JSONDecoder().decode(JSONValue.self, from: Data(s.utf8)) }

    /// Every widget type the desktop renders gets a real card on the phone, never raw JSON.
    func testEveryDesktopTypeHasACard() {
        let types = ["google.event", "google.agenda", "google.tasks", "google.email", "google.thread", "google.draft", "computer.newfiles",
                     "computer.delivered", "files.delivered", "botintro.offer", "botintro.summary", "claude-code.session", "claude-code.allow_repo"]
        for t in types {
            let m = WidgetCards.model(type: t, data: j(#"{"title":"T","role":"r","subject":"S"}"#), state: "active", fallback: "")
            XCTAssertNotNil(m, t)
            XCTAssertFalse(m!.title.contains("{"), t)
            XCTAssertFalse(m!.lines.joined().contains("{\""), t)
        }
    }

    /// One card for both the new type and the old one in stored transcripts; a new version shows `v2`, and a long list is capped.
    func testDeliveredCardAliasVersionAndCap() {
        let files = (1...7).map { #"{"id":"f\#($0)","name":"n\#($0).pdf","size":2048,"kind":"pdf","version":\#($0 == 1 ? 2 : 1)}"# }.joined(separator: ",")
        for t in ["files.delivered", "computer.delivered"] {
            let m = WidgetCards.model(type: t, data: j(#"{"files":["# + files + #"],"note":"runs/x/"}"#), state: "active", fallback: "")!
            XCTAssertEqual(m.title, "Delivered"); XCTAssertEqual(m.chip, "7 files")
            XCTAssertEqual(m.rows.count, 5); XCTAssertEqual(m.rows[0].detail, "v2 · 2 KB"); XCTAssertEqual(m.rows[1].detail, "2 KB")
            XCTAssertEqual(m.lines, ["runs/x/", "+2 more"]); XCTAssertTrue(m.actions.isEmpty)
        }
        XCTAssertTrue(Visibility.isDecisionWidget("files.delivered"))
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
        let p = WidgetCards.model(type: "claude-code.allow_repo", data: j(#"{"brief":{"prompt":"fix it\nmore"},"question":"Let Bot work in ~/r?"}"#), state: "active", fallback: "")!
        XCTAssertEqual(p.title, "Let Bot work in ~/r?")
        XCTAssertEqual(p.lines, ["fix it"])
        XCTAssertEqual(p.actions.map(\.action), ["allow", "decline"])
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
        XCTAssertFalse(Visibility.isDecisionWidget("ambition.plan")) // Dev mode only
        XCTAssertTrue(Visibility.isDecisionWidget("computer.delivered"))
    }

    func testChoiceAndConfirmStillParse() {
        XCTAssertNotNil(ChoiceCard.parse(type: "core.choice", data: j(#"{"title":"Which?","options":[{"id":"a","label":"A"},{"id":"b","label":"B"}]}"#)))
        XCTAssertEqual(ChoiceCard.parse(type: "core.confirm", data: j(#"{"title":"Go?","label":"Do it"}"#))?.kind, .confirm("Do it"))
    }

    private let googleCard = #"{"title":"Reply to Sam","chip":"Draft","lines":["To sam@x.com","Hi"],"rows":[{"id":"t1","title":"Buy milk","detail":"today","done":false,"toggle":{"label":"Mark done","action":"toggle","input":{"taskId":"t1","done":true}}}],"actions":[{"label":"Reply","action":"reply","textKey":"body"},{"label":"Send","action":"send","primary":true,"confirm":true},{"label":"Open","action":"","url":"https://mail.google.com/x"}]}"#

    func testServerCardDecodesEveryField() throws {
        let m = try XCTUnwrap(WidgetCardModel(card: j(googleCard)))
        XCTAssertEqual(m.title, "Reply to Sam"); XCTAssertEqual(m.chip, "Draft"); XCTAssertEqual(m.lines, ["To sam@x.com", "Hi"])
        let r = try XCTUnwrap(m.rows.first)
        XCTAssertEqual(r.id, "t1"); XCTAssertEqual(r.title, "Buy milk"); XCTAssertEqual(r.detail, "today"); XCTAssertEqual(r.done, false)
        XCTAssertEqual(r.toggle?.action, "toggle"); XCTAssertEqual(r.toggle?.input, ["taskId": .string("t1"), "done": .bool(true)])
        XCTAssertEqual(m.actions.map(\.label), ["Reply", "Send", "Open"])
        XCTAssertEqual(m.actions[0].textKey, "body"); XCTAssertFalse(m.actions[0].confirm)
        XCTAssertTrue(m.actions[1].primary); XCTAssertTrue(m.actions[1].confirm)
        XCTAssertEqual(m.actions[2].url, URL(string: "https://mail.google.com/x"))
    }

    func testMalformedServerCard() {
        XCTAssertNil(WidgetCardModel(card: nil))
        XCTAssertNil(WidgetCardModel(card: j(#""str""#)))
        XCTAssertNil(WidgetCardModel(card: j(#"{"lines":[]}"#)))
        XCTAssertNil(WidgetCardModel(card: j(#"{"title":""}"#)))
        XCTAssertNil(WidgetCardModel(card: j(#"{"title":"T","lines":"nope"}"#)))
        let m = WidgetCardModel(card: j(#"{"title":"T","rows":[{"title":"no id"},{"id":"a","title":"ok"}],"actions":[{"label":"Bad","action":"x","url":"javascript:alert(1)"},{"label":"NoAction"},{"label":"Good","action":"g"}]}"#))
        XCTAssertEqual(m?.rows.map(\.id), ["a"])
        XCTAssertEqual(m?.actions.map(\.label), ["Good"])
    }

    func testResolvePrefersCustomThenCardThenDefault() throws {
        let data = j(#"{"subject":"S","title":"T"}"#)
        XCTAssertEqual(WidgetCards.resolve(type: "google.email", data: data, state: "active", fallback: "", card: j(googleCard)),
                       WidgetCards.model(type: "google.email", data: data, state: "active", fallback: ""))
        XCTAssertEqual(WidgetCards.resolve(type: "acme.thing", data: data, state: "active", fallback: "", card: j(googleCard))?.title, "Reply to Sam")
        XCTAssertEqual(WidgetCards.resolve(type: "acme.thing", data: data, state: "active", fallback: "", card: j(#"{"title":"X","lines":"bad"}"#))?.title, "T")
        XCTAssertEqual(WidgetCards.resolve(type: "acme.thing", data: j("{}"), state: nil, fallback: "fb", card: nil)?.title, "fb")
        for t in ["google.event", "google.agenda", "google.tasks", "google.email", "google.thread", "google.draft"] { XCTAssertTrue(WidgetCards.custom.contains(t), t) }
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
