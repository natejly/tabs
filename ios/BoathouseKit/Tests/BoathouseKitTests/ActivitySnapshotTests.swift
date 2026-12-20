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

    func testQuickActionLinks() {
        XCTAssertEqual(DeepLink.parse(QuickAction.link(for: QuickAction.askType)!), .mainChat)
        XCTAssertEqual(DeepLink.parse(QuickAction.link(for: QuickAction.newBotType)!), .newBot)
    }
}
