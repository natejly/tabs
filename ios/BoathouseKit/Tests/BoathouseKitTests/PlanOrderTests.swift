import XCTest
@testable import BoathouseKit

final class PlanOrderTests: XCTestCase {
    private func item(_ id: String, _ status: String = "pending", after: [String]? = nil) -> PlanItem {
        PlanItem(content: id, status: status, id: id, dependsOn: after)
    }
    func testOrderDropsCancelledSplitsDoneAndSortsDeps() {
        let r = PlanOrder.order([item("b", after: ["a"]), item("a"), item("c", "cancelled"), item("d", "completed")])
        XCTAssertEqual(r.open.map(\.id), ["a", "b"])
        XCTAssertEqual(r.done.map(\.id), ["d"])
        XCTAssertEqual(r.open[1].state, "waiting")
    }
    func testCycleKeepsListOrder() {
        let r = PlanOrder.order([item("a", after: ["b"]), item("b", after: ["a"])])
        XCTAssertEqual(r.open.map(\.id), ["a", "b"])
    }
}
