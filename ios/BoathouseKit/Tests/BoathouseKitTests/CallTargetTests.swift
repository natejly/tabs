import XCTest
@testable import BoathouseKit

final class CallTargetTests: XCTestCase {
    private func agent(_ id: String, main: Bool) -> Agent {
        try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","isMain":\#(main)}"#.utf8))
    }

    func testCallTargetPrefersMainThenFirst() {
        XCTAssertEqual([agent("a", main: false), agent("m", main: true)].callTarget?.id, "m")
        XCTAssertEqual([agent("a", main: false), agent("b", main: false)].callTarget?.id, "a")
        XCTAssertNil([Agent]().callTarget)
    }
}
