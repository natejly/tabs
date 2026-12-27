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
        XCTAssertEqual(st.layout.pins, ["a-1"])
    }

    func testTaskRoutineLibraryDecode() throws {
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

    /// Times as the server sends them: epoch milliseconds.
    func testRoutineTimesAreMilliseconds() throws {
        let now = 1_798_281_780_000.0
        let r = try dec(Routine.self, #"{"id":"r","agentId":"a1","name":"Morning","state":"active","trigger":{"kind":"cron","cron":"0 8 * * *"},"lastRunAt":1798278180000,"nextRunAt":1798293600000,"lastResult":{"at":1798278180000,"outcome":"error","text":"No plan"}}"#)
        XCTAssertEqual(RoutineText.nextText(r, now: now), "in 3 hr")
        XCTAssertEqual(RoutineText.lastText(r, now: now), "1 hr ago · error")
        XCTAssertEqual(RoutineText.failure(r), "No plan")
        let p = try dec(Routine.self, #"{"id":"p","agentId":"a1","name":"Mail","state":"active","trigger":{"kind":"plugin","event":"google.mail"}}"#)
        XCTAssertEqual(RoutineText.trigger(p), "google.mail")
        XCTAssertEqual(RoutineText.nextText(p, now: now), "On event")
        XCTAssertNil(RoutineText.failure(p))
    }

    /// A run that has started but not ended: yesterday's error is not this run's.
    func testAnOldResultIsNotShownForANewerRun() throws {
        let now = 1_798_281_780_000.0
        let r = try dec(Routine.self, #"{"id":"r","agentId":"a1","name":"Morning","state":"active","lastRunAt":1798281750000,"lastResult":{"at":1798195380000,"outcome":"error","text":"No plan"}}"#)
        XCTAssertEqual(RoutineText.lastText(r, now: now), "< 1 min ago")
        XCTAssertNil(RoutineText.failure(r))
    }

    func testRunNowFollowsTheRunItStarted() throws {
        let runs = try dec([RoutineRun].self, #"[{"id":"new","startedAt":9,"endedAt":10,"status":"failed","summary":"No plan"},{"id":"old","startedAt":1,"status":"ok"}]"#)
        XCTAssertEqual(RoutineText.started(runs, known: ["old"])?.id, "new")
        XCTAssertEqual(RoutineText.started(runs, known: [])?.id, "old", "newest first: the oldest new run is the tap's, a later one is the schedule's or a webhook's")
        XCTAssertNil(RoutineText.started(runs, known: ["old", "new"]))
        XCTAssertEqual(RoutineText.finished(runs[0]), "Failed: No plan")
        XCTAssertEqual(RoutineText.finished(runs[1]), "Done")
        let skipped = try dec(RoutineRun.self, #"{"id":"s","startedAt":1,"status":"skipped","summary":"Skipped: Claude plan limit"}"#)
        XCTAssertEqual(RoutineText.finished(skipped), "Skipped: Claude plan limit")
    }

    // MARK: lists and pages

    func testPhoneScreenPagesAreDesktopOrPhoneOnly() {
        XCTAssertEqual(Set(SettingsPage.allCases.map(\.rawValue)), ["general", "autonomy", "logins", "plugins"])
    }

    func testSettingsIAFollowsDesktopPages() {
        XCTAssertEqual(SettingsIA.entries.map(\.id), SettingsPage.desktopPages)
        XCTAssertEqual(SettingsIA.devEntries.map(\.id), SettingsPage.devPages)
        XCTAssertEqual(SettingsIA.groups(devMode: false).map(\.count), [7, 2])
        XCTAssertEqual(SettingsIA.groups(devMode: true).map(\.count), [7, 3, 2])
        XCTAssertEqual(SettingsIA.phoneBotEntries.map(\.id), ["bots", "memory"])
    }

    func testUsageRangeDecodes() throws {
        let j = #"{"range":"7d","from":"a","to":"b","total":4.82,"prevTotal":3,"calls":10,"prevCalls":2,"buckets":[],"bots":[{"id":"k","usd":1.3,"calls":4,"topModel":"x"}],"models":[],"features":[],"routes":[],"unpriced":false}"#
        let r = try JSONDecoder().decode(UsageRangeResponse.self, from: Data(j.utf8))
        XCTAssertEqual(r.total, 4.82); XCTAssertEqual(r.bots.first?.id, "k")
    }

    func testAutonomyModel() throws {
        XCTAssertEqual(AutonomyModel.adding(" github.com ", to: ["a.com"]), ["a.com", "github.com"])
        XCTAssertEqual(AutonomyModel.adding("A.com", to: ["a.com"]), ["a.com"])
        XCTAssertEqual(AutonomyModel.adding("  ", to: []), [])
        XCTAssertEqual(AutonomyModel.levels.map(\.id), ["careful", "balanced", "high"])
        XCTAssertEqual(AutonomyModel.levels.map(\.label), ["Ask first", "Auto", "Act on its own"])
        XCTAssertEqual(PermissionSteps.next("act"), "ask")
        XCTAssertEqual(PermissionSteps.patch("review").autonomy, "balanced")
        XCTAssertEqual(PermissionSteps.patch("act").skipPermissions, false) // Act is not Skip
        XCTAssertEqual(PermissionSteps.patch("review").autoMode, true)
        XCTAssertEqual(PermissionSteps.patch("skip"), AgentPatch(skipPermissions: true, autoMode: false, autonomy: "high"))
        XCTAssertEqual(PermissionSteps.mode(try dec(Agent.self, #"{"id":"a","name":"A","status":"idle","skipPermissions":true}"#), global: "careful"), "skip")
        XCTAssertEqual(PermissionSteps.mode(nil, global: "careful"), "ask")
        XCTAssertEqual(PermissionSteps.label("skip"), "Skip permissions")
        XCTAssertTrue(PermissionSteps.skipConfirmCopy.hasPrefix("Skip permissions turns off every approval card in this chat."))
        XCTAssertEqual(PermissionSteps.chatStep(try dec(Agent.self, #"{"id":"a","name":"A","status":"idle","autonomy":"balanced","autoMode":false}"#), global: "high"), "ask") // reviewer off
        let legacy = try dec(Agent.self, #"{"id":"a","name":"A","status":"idle","autoMode":true}"#)
        XCTAssertEqual(PermissionSteps.chatStep(legacy, global: "careful"), "ask")
        XCTAssertEqual(PermissionSteps.chatStep(try dec(Agent.self, #"{"id":"a","name":"A","status":"idle","skipPermissions":true,"autoMode":true}"#), global: "careful"), "act")
        XCTAssertEqual(PermissionSteps.chatStep(try dec(Agent.self, #"{"id":"a","name":"A","status":"idle","autonomy":"careful","autoMode":true}"#), global: "high"), "ask")
        XCTAssertEqual(PermissionSteps.chatStep(nil, global: "balanced"), "review")
        XCTAssertTrue(PermissionSteps.needsActConfirmation(from: "ask", to: "act"))
        XCTAssertTrue(PermissionSteps.needsActConfirmation(from: "review", to: "act"))
        XCTAssertFalse(PermissionSteps.needsActConfirmation(from: "act", to: "act"))
        XCTAssertFalse(PermissionSteps.needsActConfirmation(from: "act", to: "review"))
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

    func testRoutinePauseBody() throws {
        let api = BoathouseAPI(baseURL: URL(string: "https://mac.ts.net")!, token: "t")
        let body = try JSONEncoder().encode(["paused": true])
        let r = try api.request("PATCH", "/api/routines/r1", body: body)
        XCTAssertEqual(String(data: r.httpBody!, encoding: .utf8), #"{"paused":true}"#)
        XCTAssertEqual(RoutineText.humanCron("*/15 * * * *"), "Every 15 minutes")
    }

    func testAuditSummary() throws {
        let e = try dec(AuditEvent.self, #"{"id":"1","ts":1,"kind":"tool_call","data":{"tool":"host_shell","input":{"command":"ls"},"status":"done"}}"#)
        XCTAssertEqual(AuditText.summary(e), "host_shell ls (done)")
    }
}
