import XCTest
@testable import BoathouseKit

final class ParityTests: XCTestCase {
    private func dec<T: Decodable>(_ t: T.Type, _ s: String) throws -> T { try JSONDecoder().decode(t, from: Data(s.utf8)) }
    private func obj(_ e: some Encodable) throws -> NSDictionary {
        let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
        return try JSONSerialization.jsonObject(with: enc.encode(e)) as! NSDictionary
    }
    private func agent(_ extra: String = "") throws -> Agent {
        try dec(Agent.self, ##"{"id":"a1","name":"Scout","status":"idle","color":"#2BB3A3","instructions":"Do it","proactivity":{"heartbeat":{"enabled":false,"everyMinutes":120},"activeHours":{"start":"09:00","end":"21:00"},"digestTime":"08:30"}\##(extra)}"##)
    }

    // MARK: decoding

    func testCrewFixtureDecodes() throws {
        let url = ProtocolFixtureTests.fixtures.appendingPathComponent("crews.json")
        guard FileManager.default.fileExists(atPath: url.path) else { throw XCTSkip("no crews fixture") }
        let st = try JSONDecoder().decode(CrewsState.self, from: Data(contentsOf: url))
        XCTAssertEqual(st.crews.first?.memberIds, ["a-1", "a-2"])
        XCTAssertEqual(st.crews.first?.color, "green")
        XCTAssertEqual(st.layout.members["crew-1"], ["a-1", "a-2"])
        XCTAssertEqual(st.layout.pins, ["a-1"])
    }

    func testInboxTaskRoutineLibraryDecode() throws {
        let inbox = try dec(InboxList.self, #"{"items":[{"id":"i1","agentId":"a1","kind":"approval","title":"Run ls","summary":"s","createdAt":1,"actionable":true,"read":false,"archived":false,"href":"chat/a1?entry=e9","actions":[{"id":"allow","label":"Allow","style":"primary"}]},{"id":"i2","agentId":"a1","crewId":"c1","kind":"result","title":"Done","summary":"s","createdAt":2,"actionable":false,"read":true,"archived":false}],"unread":1}"#)
        XCTAssertEqual(inbox.items[0].actions?.first?.label, "Allow")
        XCTAssertEqual(inbox.unread, 1)
        let task = try dec(TaskItem.self, #"{"id":"t","agentId":"a1","kind":"shell","title":"make","status":"running","startedAt":5}"#)
        XCTAssertEqual(task.status, "running")
        let r = try dec(Routine.self, #"{"id":"r","agentId":"a1","name":"Morning","cron":"30 9 * * 1-5","timezone":"UTC","state":"active","trigger":{"kind":"cron","cron":"30 9 * * 1-5"},"nextRunAt":9,"lastResult":{"at":1,"outcome":"quiet"}}"#)
        XCTAssertEqual(RoutineText.trigger(r), "Weekdays at 9:30 AM")
        XCTAssertTrue(RoutineText.isActive(r))
        let lib = try dec(LibraryPage.self, #"{"items":[{"id":"d1","pluginId":"docs","kind":"doc","title":"Plan","createdAt":1,"updatedAt":2,"author":"bot","open":{"type":"doc","id":"d1"}}],"total":1}"#)
        XCTAssertEqual(lib.items[0].open?.type, "doc")
        let app = try dec([AppRow].self, #"[{"id":"google","name":"Google","kind":"account","state":"needs_connection","usedBy":[],"enabledGlobally":true,"version":"1"}]"#)
        XCTAssertEqual(app[0].pill, "Needs sign-in")
        let ex = try dec(BotExchange.self, #"{"id":"x","kind":"ask","from":"a","to":"b","text":"hi","status":"replied","at":1,"hop":1}"#)
        XCTAssertEqual(exchangeStatusLabel(ex, targetName: "B"), "Answered")
    }

    // MARK: lists and pages

    func testInboxSectionsAndArchiveFilter() throws {
        let inbox = try dec(InboxList.self, #"{"items":[{"id":"1","agentId":"a","kind":"approval","title":"t","summary":"s","createdAt":1,"actionable":true,"read":false,"archived":false},{"id":"2","agentId":"a","kind":"file","title":"t","summary":"s","createdAt":1,"actionable":false,"read":false,"archived":true}],"unread":1}"#)
        XCTAssertEqual(InboxModel.sections(inbox.items).map(\.title), ["Needs you"])
        XCTAssertEqual(InboxModel.sections(inbox.items, showArchived: true).map(\.title), ["Needs you", "Files"])
        XCTAssertEqual(InboxModel.chatTarget("chat/a1?entry=e9")?.entryId, "e9")
        XCTAssertNil(InboxModel.chatTarget("nope"))
    }

    func testSettingsPagesHaveNoDevPage() {
        let shown = Set(SettingsPage.allCases.map(\.rawValue))
        XCTAssertEqual(shown, ["general", "autonomy", "logins", "plugins"])
        XCTAssertTrue(shown.isDisjoint(with: SettingsPage.neverShown))
        for p in ["models", "context", "providers", "server", "approvals", "limits", "crew", "computers", "voice", "usage", "activity", "routines", "memory"] { XCTAssertFalse(shown.contains(p), p) }
    }

    func testAutonomyModel() throws {
        XCTAssertEqual(AutonomyModel.adding(" github.com ", to: ["a.com"]), ["a.com", "github.com"])
        XCTAssertEqual(AutonomyModel.adding("A.com", to: ["a.com"]), ["a.com"])
        XCTAssertEqual(AutonomyModel.adding("  ", to: []), [])
        XCTAssertEqual(AutonomyModel.nearestAck(1500), 1200)
        XCTAssertEqual(AutonomyModel.nearestAck(0), 0)
        XCTAssertEqual(AutonomyModel.levels.map(\.id), ["high", "balanced", "careful"])
        XCTAssertEqual(AutonomyModel.levelPatch("careful"), ["autonomy": .string("careful"), "autonomyOverride": .bool(false)])
        XCTAssertEqual(AutonomyModel.shown(.object(["autonomy": .string("balanced"), "autonomyOverride": .bool(false)])), "balanced")
        XCTAssertEqual(AutonomyModel.shown(.object(["autonomy": .string("balanced"), "autonomyOverride": .bool(true)])), "custom")
        let p = try dec(PendingApproval.self, #"{"approvalId":"x","agentId":"a","botId":"b","toolName":"t","surface":"writes","title":"T","summary":"S","createdAt":1,"href":"h","inline":true}"#)
        XCTAssertEqual(p.botId, "b"); XCTAssertTrue(p.inline)
        let a = try dec(Agent.self, #"{"id":"b","name":"B","allowTools":["web_fetch"]}"#)
        XCTAssertEqual(a.allowTools, ["web_fetch"])
    }

    // MARK: request bodies

    func testStopCrewRequestHasNoBody() throws {
        let api = BoathouseAPI(baseURL: URL(string: "https://mac.ts.net")!, token: "t")
        let r = try api.request("POST", "/api/crews/crew-1/stop")
        XCTAssertEqual(r.httpMethod, "POST")
        XCTAssertEqual(r.url?.path, "/api/crews/crew-1/stop")
        XCTAssertNil(r.httpBody)
    }

    func testBotEditorSavePatchesOnlyWhatChanged() throws {
        let a = try agent()
        var f = BotEditorForm(a)
        XCTAssertEqual(try obj(f.patch(against: a)), [:])
        f.name = "Scout 2"; f.role = "Researcher"; f.heartbeatOn = true; f.heartbeatMinutes = 60; f.digestOn = false
        let j = try obj(f.patch(against: a))
        XCTAssertEqual(Set(j.allKeys as! [String]), ["name", "role", "roleBy", "proactivity"])
        XCTAssertEqual(j["role"] as? String, "Researcher")
        XCTAssertEqual(j["roleBy"] as? String, "owner")
        let pro = j["proactivity"] as! NSDictionary
        XCTAssertEqual(pro["heartbeat"] as? NSDictionary, ["enabled": true, "everyMinutes": 60])
        XCTAssertTrue(pro["digestTime"] is NSNull)
        XCTAssertEqual((pro["activeHours"] as? NSDictionary), ["start": "09:00", "end": "21:00"])
    }

    func testClearingOwnerRoleGoesBackToAuto() throws {
        let a = try agent(#","role":"Chef","roleBy":"owner""#)
        var f = BotEditorForm(a)
        XCTAssertEqual(f.role, "Chef")
        f.role = ""
        let j = try obj(f.patch(against: a))
        XCTAssertEqual(j["role"] as? String, "")
        XCTAssertEqual(j["roleBy"] as? String, "auto")
    }

    func testBotEditorValidationAndNoDevFields() throws {
        let a = try agent()
        var f = BotEditorForm(a)
        f.name = " "; XCTAssertNotNil(f.error)
        f.name = "x"; f.heartbeatMinutes = 10; XCTAssertNotNil(f.error)
        f.heartbeatMinutes = 45; XCTAssertNil(f.error); XCTAssertTrue(f.intervalChoices.contains(45))
        f.instructions = "new"; f.color = "#F07B6B"
        let keys = Set((try obj(f.patch(against: a))).allKeys as! [String])
        XCTAssertTrue(keys.isDisjoint(with: ["model", "plugins", "skills", "context", "agentBox", "approvalModes", "capabilities"]))
    }

    func testCrewPatch() throws {
        XCTAssertEqual(try obj(CrewPatch(name: "Trip", color: "green", instructions: "x")), ["name": "Trip", "color": "green", "instructions": "x"])
        XCTAssertEqual(try obj(CrewPatch(memberIds: ["a", "b"])), ["memberIds": ["a", "b"]])
    }

    func testRoutinePauseBodyAndInboxActionRoute() throws {
        let api = BoathouseAPI(baseURL: URL(string: "https://mac.ts.net")!, token: "t")
        let body = try JSONEncoder().encode(["paused": true])
        let r = try api.request("PATCH", "/api/routines/r1", body: body)
        XCTAssertEqual(String(data: r.httpBody!, encoding: .utf8), #"{"paused":true}"#)
        XCTAssertEqual(RoutineText.humanCron("*/15 * * * *"), "Every 15 minutes")
        XCTAssertEqual(InboxModel.route(try dec(InboxAction.self, #"{"id":"r","label":"Resume","ownerOnly":true}"#)), .hidden)
    }

    func testAuditSummary() throws {
        let e = try dec(AuditEvent.self, #"{"id":"1","ts":1,"kind":"tool_call","data":{"tool":"host_shell","input":{"command":"ls"},"status":"done"}}"#)
        XCTAssertEqual(AuditText.summary(e), "host_shell ls (done)")
    }
}
