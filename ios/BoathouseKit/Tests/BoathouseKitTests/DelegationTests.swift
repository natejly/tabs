import XCTest
@testable import BoathouseKit

final class DelegationTests: XCTestCase {
    func testBackoffGrowsCapsAndJitters() {
        let d = (0..<8).map { Backoff.delay(attempt: $0, jitter: 0.3, random: { 0 }) }
        XCTAssertEqual(d, [1, 2, 4, 8, 16, 30, 30, 30])
        XCTAssertEqual(Backoff.delay(attempt: 2, jitter: 0.5, random: { 1 }), 6)
        XCTAssertEqual(Backoff.delay(attempt: 500, random: { 0 }), 30) // no overflow
        for _ in 0..<50 { let v = Backoff.delay(attempt: 3); XCTAssertTrue(v >= 8 && v <= 8 * 1.3 + 1e-9) }
    }

    func testBannerReconnectingIsNonBlockingAndNamed() {
        XCTAssertEqual(Connection.banner(pathOK: true, hostReachable: true, healthOK: true, unauthorized: false, reconnecting: true), .reconnecting)
        XCTAssertTrue(ConnectionBanner.reconnecting.canWrite)
        XCTAssertEqual(ConnectionBanner.reconnecting.message(server: "sliger-ubuntu"), "Reconnecting to sliger-ubuntu…")
        XCTAssertEqual(ConnectionBanner.serverDown.message(server: "sliger-ubuntu", retryIn: 4), "Can't reach sliger-ubuntu. Retrying in 4s")
        XCTAssertEqual(ConnectionBanner.hostUnreachable.message(server: "sliger-ubuntu"), "Can't reach sliger-ubuntu.")
        XCTAssertTrue(ConnectionBanner.hostUnreachable.isUnreachable && !ConnectionBanner.reconnecting.isUnreachable)
        // a hard failure outranks the soft one
        XCTAssertEqual(Connection.banner(pathOK: true, hostReachable: false, healthOK: false, unauthorized: false, reconnecting: true), .hostUnreachable)
    }

    func testMachinePickerDisablesOffline() throws {
        let json = #"{"machines":[{"id":"local","label":"sliger-ubuntu","platform":"linux","online":true,"server":true,"canRun":true},{"id":"m1","label":"Nate's Mac","platform":"darwin","online":false,"server":false,"canRun":false,"reason":"Offline"}],"defaultId":"m1"}"#
        let r = try JSONDecoder().decode(CodeMachinesRes.self, from: Data(json.utf8))
        XCTAssertEqual(r.machines.map(\.selectable), [true, false])
        XCTAssertEqual(r.machines[1].subtitle, "Offline")
        XCTAssertEqual(r.initialChoice, "local") // the default is offline, so fall back to one that can run
    }

    func testRunOnChoice() {
        XCTAssertEqual(RunOnChoice(stored: nil), .auto)
        XCTAssertEqual(RunOnChoice(stored: "local"), .local)
        XCTAssertEqual(RunOnChoice.auto.agentValue, .null)
        XCTAssertEqual(RunOnChoice.cloud.label(server: "sliger-ubuntu"), "Cloud (sliger-ubuntu)")
        let a = try? JSONDecoder().decode(Agent.self, from: Data(#"{"id":"a","name":"A","runOn":"cloud"}"#.utf8))
        XCTAssertEqual(a?.runOn, "cloud")
    }

    func testOwnerOnlyMessage() {
        XCTAssertNotNil(OwnerOnly.message(APIError.server(status: 403, message: "Only the home device can do that")))
        XCTAssertNotNil(OwnerOnly.message(APIError.server(status: 403, message: "Only the owner can do that")))
        XCTAssertNil(OwnerOnly.message(APIError.server(status: 500, message: "x")))
        XCTAssertTrue(OwnerOnly.command.contains("--phone")) // the server refuses to pair a phone with a code minted without it
        XCTAssertTrue(OwnerOnly.limited("rename it").contains(OwnerOnly.command))
        // every toast goes through errorText, which hides long texts: ours must come out whole
        for what in ["do that", "change this setting", "start a fresh conversation"] {
            XCTAssertEqual(Visibility.errorText(OwnerOnly.limited(what)), OwnerOnly.limited(what))
        }
        XCTAssertEqual(Visibility.errorText(String(repeating: "x", count: 161)), "Something went wrong.")
        // a refusal that says what to do is shown as it is, not as "pair again"
        for said in ["Turn on \"Let a paired phone review code\" in Claude Code settings to read diffs and files here", "Everything is halted"] {
            XCTAssertEqual(OwnerOnly.text(APIError.server(status: 403, message: said)), said)
        }
    }

    func testSessionAndMissionRows() throws {
        let s = try JSONDecoder().decode([CodeSessionRow].self, from: Data(#"[{"id":"s","agentId":"a","title":"Fix","state":"waiting","live":true,"machineLabel":"sliger-ubuntu","extra":1}]"#.utf8))
        XCTAssertEqual(s[0].stateLabel, "Needs you"); XCTAssertTrue(s[0].isActive)
        let m = try JSONDecoder().decode(MissionRow.self, from: Data(#"{"id":"m","crewId":"c","title":"T","goal":"G","status":"running","plan":[{"id":"1","title":"a","status":"done"},{"id":"2","title":"b","status":"running"}]}"#.utf8))
        XCTAssertEqual(m.progress, "1 of 2 steps"); XCTAssertTrue(m.canPause); XCTAssertFalse(m.canResume)
    }

    func testMachineNames() {
        let inst = InstanceInfo(name: "", hostname: "sliger-ubuntu", platform: nil, timezone: nil, codeRunsOn: nil)
        XCTAssertEqual(inst.displayName, "sliger-ubuntu")
        XCTAssertEqual(MachineNames.name(for: "local", machines: [], devices: [], instance: inst), "sliger-ubuntu")
    }

    func testBackendKeyIsStableAndDistinct() {
        let a = URL(string: "http://100.99.2.50:4000")!, b = URL(string: "https://my-mac.ts.net")!
        XCTAssertEqual(BackendKey.id(a), BackendKey.id(URL(string: "HTTP://100.99.2.50:4000")!)) // case-insensitive, same every call
        XCTAssertNotEqual(BackendKey.id(a), BackendKey.id(b))
    }

    func testMoveCrewUpAndDown() {
        let l = CrewLayout(order: ["a", "b", "c"])
        XCTAssertEqual(l.movingCrew("b", by: -1, crewIds: ["a", "b", "c"]).order, ["b", "a", "c"])
        XCTAssertEqual(l.movingCrew("b", by: 1, crewIds: ["a", "b", "c"]).order, ["a", "c", "b"])
        XCTAssertEqual(l.movingCrew("a", by: -1, crewIds: ["a", "b", "c"]).order, ["a", "b", "c"])
        XCTAssertEqual(l.movingCrew("c", by: 1, crewIds: ["a", "b", "c"]).order, ["a", "b", "c"])
    }
}

final class BubblesTests: XCTestCase {
    private func entry(_ seq: Int, _ body: String, at: Double = 1_000_000, who: String = "a") throws -> Entry {
        try JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(seq),"entryId":"e\#(seq)","agentId":"\#(who)","createdAt":\#(at),"body":\#(body)}"#.utf8))
    }
    func testSettingResolution() {
        XCTAssertTrue(Bubbles.on(nil)); XCTAssertTrue(Bubbles.on("on")); XCTAssertTrue(Bubbles.on("auto")); XCTAssertFalse(Bubbles.on("off"))
    }
    func testRunsJoinAcrossToolFoldsAndBreakOnCards() throws {
        let u = #"{"kind":"user_message","initiator":"user","text":"hi"}"#, a = #"{"kind":"assistant_text","text":"x"}"#
        let list = [try entry(1, u), try entry(2, a), try entry(3, #"{"kind":"tool_call","toolUseId":"t","name":"x","input":{}}"#), try entry(4, a),
                    try entry(5, #"{"kind":"approval","approvalId":"p","surface":"web","title":"t","summary":"s","status":"pending"}"#), try entry(6, a), try entry(7, u)]
        let r = Bubbles.runs(list)
        XCTAssertEqual(r["e1"], Bubbles.Mark(side: .user, joinsPrevious: false, tail: true))
        XCTAssertEqual(r["e2"], Bubbles.Mark(side: .agent, joinsPrevious: false, tail: false)) // a tool fold between: still one run with e4
        XCTAssertEqual(r["e4"], Bubbles.Mark(side: .agent, joinsPrevious: true, tail: true))
        XCTAssertEqual(r["e6"], Bubbles.Mark(side: .agent, joinsPrevious: false, tail: true)) // the approval card ended the earlier run; e7 is the owner, so e6 closes its own run
        XCTAssertNil(r["e3"]); XCTAssertNil(r["e5"])
        XCTAssertEqual(r["e7"], Bubbles.Mark(side: .user, joinsPrevious: false, tail: true))
    }
    func testTimestampBreaks() throws {
        let a = #"{"kind":"assistant_text","text":"x"}"#
        let list = [try entry(1, a, at: 0 + 1_000), try entry(2, a, at: 60_000), try entry(3, a, at: 60_000 + 31 * 60_000)]
        XCTAssertEqual(Set(Bubbles.timestampBreaks(list).keys), ["e1", "e3"])
    }
}

final class SlashTests: XCTestCase {
    func testParse() {
        XCTAssertEqual(Slash.parse("/btw  hello there")?.args, "hello there")
        XCTAssertEqual(Slash.parse("/PLAN")?.name, "plan")
        XCTAssertNil(Slash.parse("hello /plan")); XCTAssertNil(Slash.parse("/usr/bin"))
        XCTAssertNil(Slash.parse("/ nope")); XCTAssertNil(Slash.parse("plain"))
    }
    func testActionsAndAliases() {
        XCTAssertEqual(Slash.action(for: "/clear"), .fresh); XCTAssertEqual(Slash.action(for: "/fresh"), .fresh); XCTAssertEqual(Slash.action(for: "/new"), .fresh)
        XCTAssertEqual(Slash.action(for: "/cancel"), .stop); XCTAssertEqual(Slash.action(for: "/stop"), .stop)
        XCTAssertEqual(Slash.action(for: "/computer"), .screen); XCTAssertEqual(Slash.action(for: "/screen"), .screen)
        XCTAssertEqual(Slash.action(for: "/btw it is 5pm"), .aside("it is 5pm")); XCTAssertEqual(Slash.asideText("it is 5pm"), "By the way: it is 5pm")
        XCTAssertEqual(Slash.action(for: "/btw"), .usage("Usage: /btw <text>"))
        XCTAssertEqual(Slash.action(for: "/remember I like tea"), .remember("I like tea"))
        XCTAssertEqual(Slash.action(for: "/model default"), .model("default"))
        XCTAssertEqual(Slash.action(for: "/model"), .usage("Usage: /model <model|default>"))
        XCTAssertEqual(Slash.action(for: "/plan"), .plan("")); XCTAssertEqual(Slash.action(for: "/plan fix the bug"), .plan("fix the bug"))
        XCTAssertEqual(Slash.action(for: "/memory"), .memory); XCTAssertEqual(Slash.action(for: "/help"), .help)
        XCTAssertEqual(Slash.action(for: "/nonsense"), .unknown("nonsense")); XCTAssertNil(Slash.action(for: "just text"))
    }
    func testMenuFiltersAsYouType() {
        XCTAssertEqual(Slash.menu(for: "/").count, Slash.commands.count)
        XCTAssertEqual(Slash.menu(for: "/c").map(\.name), ["clear", "stop", "screen"]) // /clear, and /cancel and /computer by alias
        XCTAssertEqual(Slash.menu(for: "/pl").map(\.name), ["plan"])
        XCTAssertTrue(Slash.menu(for: "/plan ").isEmpty); XCTAssertTrue(Slash.menu(for: "hi").isEmpty); XCTAssertTrue(Slash.menu(for: "/zzz").isEmpty)
    }
    func testModelPickAndChoices() throws {
        let j = try JSONDecoder().decode(JSONValue.self, from: Data(#"[{"id":"anthropic","connected":true,"models":[{"id":"anthropic:claude-opus","label":"Opus"},{"id":"anthropic:claude-haiku","label":"Haiku"}]},{"id":"openai","connected":false,"models":[{"id":"openai:gpt","label":"GPT"}]}]"#.utf8))
        let ms = Slash.models(fromProviders: j)
        XCTAssertEqual(ms.map(\.id), ["anthropic:claude-opus", "anthropic:claude-haiku"])
        XCTAssertEqual(Slash.pickModel(ms, "opus")?.id, "anthropic:claude-opus") // label, case-insensitive
        XCTAssertEqual(Slash.pickModel(ms, "claude-haiku")?.id, "anthropic:claude-haiku") // bare id
        XCTAssertNil(Slash.pickModel(ms, "gpt"))
        XCTAssertEqual(Slash.modelChoices(ms, typed: "hai").map(\.label), ["Haiku"])
        XCTAssertEqual(Slash.modelChoices(ms, typed: "").first?.id, "default")
    }
}

final class ModelPickTests: XCTestCase {
    private let providers = #"""
    [{"id":"claude-cli","connected":true,"models":[{"id":"claude-cli:claude-opus-5-5","label":"Claude Opus 5.5","pays":"plan"}]},
     {"id":"anthropic","connected":true,"models":[{"id":"anthropic:claude-haiku-5-5","label":"Haiku 5.5"},{"id":"claude-cli:claude-opus-5-5","label":"Opus dup"}]},
     {"id":"openai","connected":false,"models":[{"id":"openai:gpt","label":"GPT"}]},
     {"id":"local","connected":true,"models":[{"id":"local:llama","label":"Llama","extraNewField":{"x":1}}]},
     {"id":"weird","connected":true,"models":[{"label":"no id"},{"id":"weird:ok"}]}]
    """#
    func testGroupsByWhoPaysAndNamedAfterTheServer() throws {
        let j = try JSONDecoder().decode(JSONValue.self, from: Data(providers.utf8))
        let g = ModelPick.groups(fromProviders: j, server: "sliger-ubuntu")
        XCTAssertEqual(g.map(\.label), ["Your Claude plan", "API key (pay per use)", "On sliger-ubuntu (free)"])
        XCTAssertEqual(g[0].options.map(\.id), ["claude-cli:claude-opus-5-5"]) // listed once, under the plan
        XCTAssertEqual(g[1].options.map(\.id), ["anthropic:claude-haiku-5-5", "weird:ok"]) // a row with no id is skipped, not the list
        XCTAssertEqual(g[2].options.first?.tag, "On sliger-ubuntu") // the local group follows the server's name, not "this Mac"
        XCTAssertTrue(ModelPick.groups(fromProviders: .null, server: "x").isEmpty)
    }
    func testEffectiveModelAndNames() throws {
        let p = ModelPick.Prefs(model: "openai:gpt", effort: nil, botModel: "claude-sonnet-5-5", botEffort: nil, usable: nil)
        XCTAssertEqual(ModelPick.effective(prefs: p, botModel: nil, settingsModel: "x"), "openai:gpt")
        var dead = p; dead.usable = false
        XCTAssertEqual(ModelPick.effective(prefs: dead, botModel: nil, settingsModel: "x"), "anthropic:claude-sonnet-5-5") // the Bot's, with the implied provider
        XCTAssertEqual(ModelPick.effective(prefs: nil, botModel: nil, settingsModel: "claude-cli:claude-opus-5-5"), "claude-cli:claude-opus-5-5")
        XCTAssertEqual(ModelPick.name("anthropic:claude-sonnet-5-5-20260101", groups: []), "Claude Sonnet 5.5")
        XCTAssertEqual(ModelPick.name("", groups: []), "Default model")
        let d = try JSONDecoder().decode(ModelPick.Prefs.self, from: Data(#"{"botModel":"m","botEffort":"low","usable":false,"future":1}"#.utf8))
        XCTAssertEqual(d.botModel, "m"); XCTAssertEqual(d.usable, false)
    }
}

final class SessionOrderTests: XCTestCase {
    private func rows(_ json: String) throws -> [CodeSessionRow] { try JSONDecoder().decode([CodeSessionRow].self, from: Data(json.utf8)) }
    private func row(_ id: String, _ state: String, _ at: Int, _ more: String = "") -> String {
        #"{"id":"\#(id)","agentId":"a","title":"\#(id)","state":"\#(state)","live":false,"createdAt":\#(at)\#(more)}"#
    }

    func testOldWaitingSessionStaysOnTopPastThirty() throws {
        var all = (1...40).map { row("new\($0)", "idle", 1000 + $0) }
        all.append(row("old", "waiting", 1))
        let s = SessionOrder.sections(try rows("[\(all.joined(separator: ","))]"), nowMs: 5000)
        XCTAssertEqual(s.first?.group, .needsYou)
        XCTAssertEqual(s.first?.rows.map(\.id), ["old"])
        XCTAssertEqual(s.reduce(0) { $0 + $1.rows.count }, 41) // nothing is cut
    }

    func testGroupsAndOrder() throws {
        let list = [
            row("rest1", "stopped", 10),
            row("rest2", "stopped", 5, #","endedAt":90"#),
            row("done", "idle", 1, #","unreadAt":50"#),
            row("run", "running", 2),
            row("ask", "stopped", 3, #","phase":"needs_you""#),
            row("away", "waiting", 4, #","phase":"running""#),
            row("pin", "idle", 6, #","pinnedAt":7"#),
            row("sleepy", "idle", 8, #","snoozedUntil":9000"#),
            row("woken", "idle", 9, #","snoozedUntil":10"#),
            row("gone", "stopped", 9, #","settledAt":20,"unreadAt":30"#),
        ]
        let s = SessionOrder.sections(try rows("[\(list.joined(separator: ","))]"), nowMs: 100)
        XCTAssertEqual(s.map(\.group), [.needsYou, .working, .finished, .pinned, .earlier, .snoozed, .settled])
        XCTAssertEqual(s.map { $0.rows.map(\.id) }, [["ask"], ["away", "run"], ["done"], ["pin"], ["rest2", "rest1", "woken"], ["sleepy"], ["gone"]])
    }

    func testSearchAndLabels() throws {
        let r = try rows("[\(row("Fix login", "waiting", 1, #","phase":"running""#)),\(row("Docs", "idle", 2, #","branch":"tabs/readme""#))]")
        XCTAssertEqual(SessionOrder.sections(r, query: "README", nowMs: 0).flatMap(\.rows).map(\.id), ["Docs"])
        XCTAssertEqual(r[0].stateLabel, "Waiting") // its computer is away: nothing to answer
    }

    func testSnoozePresets() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let friday = Date(timeIntervalSince1970: 1_766_779_200) // 2025-12-26 20:00 UTC
        XCTAssertNil(SnoozePreset.tonight.until(now: friday, calendar: cal))
        XCTAssertEqual(SnoozePreset.hour.until(now: friday, calendar: cal), 1_766_782_800_000)
        XCTAssertEqual(SnoozePreset.tomorrow.until(now: friday, calendar: cal), 1_766_826_000_000) // Sat 09:00
        XCTAssertEqual(SnoozePreset.monday.until(now: friday, calendar: cal), 1_766_998_800_000) // Mon 29th 09:00
    }
}
