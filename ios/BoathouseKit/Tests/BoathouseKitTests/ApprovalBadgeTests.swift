import XCTest
@testable import BoathouseKit

final class ApprovalBadgeTests: XCTestCase {
    private func pending(_ id: String, bot: String) -> PendingApproval {
        PendingApproval(approvalId: id, botId: bot, title: "t", summary: "s", inline: false)
    }

    func testCountsPending() {
        let p = [pending("1", bot: "a"), pending("2", bot: "a"), pending("3", bot: "b")]
        XCTAssertEqual(ApprovalBadge.count(pending: p), 3)
        XCTAssertEqual(ApprovalBadge.botIds(p), ["a", "b"])
    }

    func testResolvingClears() {
        XCTAssertEqual(ApprovalBadge.count(pending: []), 0)
        XCTAssertTrue(ApprovalBadge.botIds([]).isEmpty)
    }
}
