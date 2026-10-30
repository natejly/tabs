import XCTest
@testable import BoathouseKit

final class ApprovalBadgeTests: XCTestCase {
    private func item(_ id: String, kind: String, read: Bool = false, archived: Bool = false) -> InboxItem {
        let j = #"{"id":"\#(id)","agentId":"a","kind":"\#(kind)","title":"t","summary":"s","createdAt":0,"actionable":false,"read":\#(read),"archived":\#(archived)}"#
        return try! JSONDecoder().decode(InboxItem.self, from: Data(j.utf8))
    }
    private func pending(_ id: String, bot: String) -> PendingApproval {
        PendingApproval(approvalId: id, botId: bot, title: "t", summary: "s", inline: false)
    }

    func testCountsPendingAndUnreadNonApproval() {
        let p = [pending("1", bot: "a"), pending("2", bot: "a"), pending("3", bot: "b")]
        let items = [item("approval:1", kind: "approval"), item("x", kind: "email"), item("y", kind: "email", read: true), item("z", kind: "email", archived: true)]
        XCTAssertEqual(ApprovalBadge.count(pending: p, items: items), 4)
        XCTAssertEqual(ApprovalBadge.botIds(p), ["a", "b"])
    }

    func testResolvingClears() {
        XCTAssertEqual(ApprovalBadge.count(pending: [], items: [item("approval:1", kind: "approval")]), 0)
        XCTAssertTrue(ApprovalBadge.botIds([]).isEmpty)
    }
}
