import XCTest
@testable import BoathouseKit

final class RowMenuTests: XCTestCase {
    func testPinning() {
        let l = CrewLayout(order: ["c"], pins: ["a"], members: [:])
        XCTAssertEqual(l.pinning("b", true).pins, ["a", "b"])
        XCTAssertEqual(l.pinning("a", true).pins, ["a"])
        XCTAssertEqual(l.pinning("a", false).pins, [])
        XCTAssertEqual(l.pinning("b", true).order, ["c"])
    }
    func testMergeResultDecodes() throws {
        let r = try JSONDecoder().decode(MergeResult.self, from: Data(#"{"files":2,"routines":1,"memories":0}"#.utf8))
        XCTAssertEqual(r, MergeResult(files: 2, routines: 1, memories: 0))
    }
}
