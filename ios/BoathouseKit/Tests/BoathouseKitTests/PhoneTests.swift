import XCTest
@testable import BoathouseKit

final class PhoneTests: XCTestCase {
    func testFileEditIsMarkdownOnlyAndConflictIs409() {
        XCTAssertTrue(FileSaveRules.editable(kind: "md"))
        XCTAssertFalse(FileSaveRules.editable(kind: "txt"))
        XCTAssertFalse(FileSaveRules.editable(kind: "json"))
        XCTAssertTrue(FileSaveRules.isHtml(name: "Status.HTML"))
        XCTAssertTrue(FileSaveRules.isHtml(name: "a.htm"))
        XCTAssertFalse(FileSaveRules.isHtml(name: "a.html.txt"))
        XCTAssertFalse(FileSaveRules.isHtml(name: "html"))
        XCTAssertTrue(FileSaveRules.isConflict(APIError.server(status: 409, message: "Changed since you opened it. Reload.")))
        XCTAssertFalse(FileSaveRules.isConflict(APIError.server(status: 400, message: "no")))
    }

    func testSaveBodyAndReplyAndReaction() throws {
        let save = try JSONEncoder().encode(FileSaveBody(baseVersion: 3, text: "hi"))
        XCTAssertEqual(try JSONSerialization.jsonObject(with: save) as? NSDictionary, ["baseVersion": 3, "text": "hi"])
        let sent = try JSONEncoder().encode(SendPromptRequest(agentId: "a", messageId: "m", text: "yo", replyTo: "e1"))
        let j = try JSONSerialization.jsonObject(with: sent) as! [String: Any]
        XCTAssertEqual(j["replyTo"] as? String, "e1")
        XCTAssertNil(j["queue"])
        let react = try JSONEncoder().encode(ReactionRequest(emoji: "👍", on: false))
        XCTAssertEqual(try JSONSerialization.jsonObject(with: react) as? NSDictionary, ["emoji": "👍", "on": false])
    }

    func testModelTierAndBotProfileArePlain() throws {
        XCTAssertEqual(ModelTier.label(nil), "Standard")
        XCTAssertEqual(ModelTier.label("openai:gpt-6-luna"), "Fast")
        XCTAssertEqual(ModelTier.label("anthropic:claude-haiku-5-5"), "Fast")
        XCTAssertEqual(ModelTier.label("openai:gpt-6-astra"), "Best")
        XCTAssertEqual(ModelTier.label("anthropic:claude-sonnet-5-5"), "Standard")
        let agent = try JSONDecoder().decode(Agent.self, from: Data(#"{"id":"a","name":"Scout","status":"idle","instructions":"Look things up.","model":"openai:gpt-6-luna","proactivity":{"heartbeat":{"enabled":true,"everyMinutes":60},"activeHours":{"start":"09:00","end":"17:00"}}}"#.utf8))
        let crews = CrewsState(crews: [try crew()], layout: CrewLayout(order: [], pins: ["a"], members: [:]))
        let p = BotProfile(agent: agent, crews: crews)
        XCTAssertEqual(p.avatar, "S")
        XCTAssertEqual(p.model, "Fast")
        XCTAssertTrue(p.pinned)
        XCTAssertEqual(p.crews, ["Trip"])
        XCTAssertEqual(p.instructions, "Look things up.")
        XCTAssertTrue(p.proactivity.contains("Every hour"))
    }

    func testQuotesStopsAndHaptics() {
        let user = Entry(seq: 1, entryId: "u", agentId: "a", body: .userMessage(UserMessageBody(text: "hello there", initiator: "user")))
        let live = { (id: String, reply: String) in
            Entry(seq: 2, entryId: id, agentId: "a", body: .assistantText(AssistantTextBody(text: "x", streaming: true, replyTo: reply)))
        }
        XCTAssertEqual(ChatParity.quote(of: [user], id: "u"), "hello there")
        XCTAssertNil(ChatParity.quote(of: [user], id: "missing"))
        XCTAssertTrue(ChatParity.stoppable([live("a1", "u")]).isEmpty)
        XCTAssertEqual(ChatParity.stoppable([live("a1", "u"), live("a2", "v")]), ["a1", "a2"])
        let approval = Entry(seq: 1, entryId: "p", agentId: "a", body: .approval(ApprovalBody(approvalId: "p", toolUseId: "t", surface: "host_shell", title: "Run", summary: "ls", detail: nil, presentation: nil, status: .pending, decidedBy: nil, reason: nil, expiresAt: nil, unattended: nil, strength: nil, nonce: nil, vault: nil, edited: nil)))
        XCTAssertTrue(ChatParity.wantsHaptic(approval))
        let delivered = Entry(seq: 1, entryId: "h", agentId: "a", body: .widget(WidgetBody(type: "computer.delivered", fallback: "Delivered")))
        XCTAssertFalse(ChatParity.wantsHaptic(delivered))
    }

    func testVoiceRouteAndEngine() {
        XCTAssertEqual(VoicePick.route(picked: "openai:alloy", openaiVoices: ["alloy"]), .server("alloy"))
        XCTAssertEqual(VoicePick.route(picked: "openai:alloy", openaiVoices: []), .device(nil))
        XCTAssertEqual(VoicePick.route(picked: "device:Samantha", openaiVoices: ["alloy"]), .device("Samantha"))
        let ready = VoiceInfo(dictation: .init(available: true, reason: nil), openaiVoices: ["alloy"], transcriber: .init(chosen: "openai", effective: "openai", openaiReady: true))
        XCTAssertEqual(VoicePick.engine(ready), "OpenAI")
        XCTAssertEqual(VoicePick.engine(nil), "Checking")
    }

    func testChoiceCard() {
        let data = JSONValue.object([
            "title": .string("Which"),
            "options": .array([.object(["id": .string("a"), "label": .string("A")]), .object(["id": .string("b"), "label": .string("B")])]),
            "multi": .bool(true),
        ])
        let card = ChoiceCard.parse(type: "core.choice", data: data)
        XCTAssertEqual(card?.options.map(\.id), ["a", "b"])
        XCTAssertEqual(card?.multi, true)
        XCTAssertEqual(card?.other, true)
        XCTAssertEqual(ChoiceCard.parse(type: "core.confirm", data: .object(["title": .string("Go"), "label": .string("Do it")]))?.kind, .confirm("Do it"))
    }

    private func crew() throws -> Crew {
        try JSONDecoder().decode(Crew.self, from: Data(#"{"id":"c","name":"Trip","memberIds":["a"]}"#.utf8))
    }
}
