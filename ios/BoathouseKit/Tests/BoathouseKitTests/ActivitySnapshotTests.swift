import XCTest
@testable import BoathouseKit

final class ActivitySnapshotTests: XCTestCase {
    private func bot(_ id: String, _ s: AgentStatus) -> Agent {
        try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","status":"\#(s.rawValue)"}"#.utf8))
    }

    func testWaitingFirstIdleDropped() {
        let s = ActivitySnapshot.make(agents: [bot("a", .idle), bot("b", .working), bot("c", .waiting)], waiting: 1, todayUsd: 2, budgetUsd: 4)
        XCTAssertEqual(s.runs.map(\.id), ["c", "b"])
        XCTAssertEqual(s.headline, "1 needs you")
        XCTAssertEqual(s.budgetFraction, 0.5)
    }

    func testStoreRoundTripAndShareInbox() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let st = SharedStore(directory: dir)
        st.write(ActivitySnapshot(runs: [.init(id: "a", name: "A", state: "Working")]))
        XCTAssertEqual(st.read()?.runs.count, 1)
        st.appendShare("one"); st.appendShare("  "); st.appendShare("two")
        XCTAssertEqual(st.drainShares(), ["one", "two"])
        XCTAssertTrue(st.drainShares().isEmpty)
        XCTAssertNil(SharedStore(directory: nil).read())
    }

    func testQuickActionLinksAndRecentBots() {
        XCTAssertEqual(DeepLink.parse(QuickAction.link(for: QuickAction.chatType, agentId: "b1")!), .chat(agentId: "b1", entryId: nil))
        XCTAssertEqual(DeepLink.parse(QuickAction.link(for: QuickAction.newBotType)!), .newBot)
        XCTAssertNil(QuickAction.link(for: QuickAction.chatType))
        func at(_ id: String, _ t: Double) -> Agent { try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","status":"idle","lastActiveAt":\#(t)}"#.utf8)) }
        XCTAssertEqual(QuickAction.recent([at("a", 1), at("b", 4), at("c", 3), at("d", 2)]).map(\.id), ["b", "c", "d"])
    }

    func testPhasesStaleAndPlanWindows() {
        XCTAssertEqual(AgentPhase.of(.waiting, hasApproval: true, wasBusy: true), .waitingApproval)
        XCTAssertEqual(AgentPhase.of(.waiting, hasApproval: false, wasBusy: true), .waitingInput)
        XCTAssertEqual(AgentPhase.of(.thinking, hasApproval: false, wasBusy: false), .starting)
        XCTAssertNil(AgentPhase.of(.idle, hasApproval: false, wasBusy: true))
        let t0 = Date(timeIntervalSince1970: 1000)
        let s = ActivitySnapshot(updatedAt: t0, runs: [.init(id: "a", name: "A", state: "Working", phase: .running), .init(id: "b", name: "B", state: "Ready", phase: .completed)])
        XCTAssertEqual(s.phase(of: s.runs[0], now: t0.addingTimeInterval(599)), .running)
        XCTAssertEqual(s.phase(of: s.runs[0], now: t0.addingTimeInterval(601)), .stale)
        XCTAssertEqual(s.phase(of: s.runs[1], now: t0.addingTimeInterval(9999)), .completed)
        let r = try! JSONDecoder().decode(UsageLimitsResponse.self, from: Data(#"{"accounts":[{"provider":"claude","plan":"max","windows":[{"kind":"five_hour","percent":40,"resetsAt":5},{"kind":"seven_day","percent":10},{"kind":"model_scoped_0","label":"Weekly Opus","percent":99}]},{"provider":"cursor","windows":[{"kind":"usage","percent":1}]}]}"#.utf8))
        let p = PlanUsage.make(from: r)
        XCTAssertEqual(p.count, 1)
        XCTAssertEqual(p[0].sessionPercent, 40); XCTAssertEqual(p[0].weeklyPercent, 10)
    }
}
