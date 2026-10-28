import XCTest
@testable import BoathouseKit

final class CallTargetTests: XCTestCase {
    private func agent(_ id: String, main: Bool, archived: Bool = false) -> Agent {
        try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","isMain":\#(main),"archived":\#(archived)}"#.utf8))
    }

    func testCallTargetPrefersMainThenFirst() {
        XCTAssertEqual([agent("a", main: false), agent("m", main: true)].callTarget?.id, "m")
        XCTAssertEqual([agent("a", main: false), agent("b", main: false)].callTarget?.id, "a")
        XCTAssertNil([Agent]().callTarget)
    }

    func testCallTargetSkipsArchived() {
        XCTAssertEqual([agent("m", main: true, archived: true), agent("a", main: false)].callTarget?.id, "a")
        XCTAssertEqual([agent("x", main: false, archived: true), agent("b", main: false)].callTarget?.id, "b")
        XCTAssertNil([agent("x", main: false, archived: true)].callTarget)
    }
}
