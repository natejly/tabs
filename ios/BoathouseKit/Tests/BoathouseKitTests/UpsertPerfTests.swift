import XCTest
@testable import BoathouseKit

final class UpsertPerfTests: XCTestCase {
    private func e(_ seq: Int, _ upd: Int, _ id: String, _ t: String) -> Entry {
        Entry(seq: seq, updatedSeq: upd, entryId: id, agentId: "a", body: .notice(NoticeBody(text: t)))
    }

    func testReplaceAppendInsertAndStale() {
        let base = [e(10, 10, "a", "a"), e(20, 20, "b", "b"), e(30, 30, "c", "c")]
        let replaced = upsertEntries(base, [e(30, 40, "c", "c2")])
        XCTAssertEqual(replaced.map(\.entryId), ["a", "b", "c"])
        XCTAssertEqual(replaced[2].body, .notice(NoticeBody(text: "c2")))
        XCTAssertEqual(upsertEntries(base, [e(40, 40, "d", "d")]).map(\.entryId), ["a", "b", "c", "d"])
        XCTAssertEqual(upsertEntries(base, [e(0, 5, "z", "z")]).map(\.entryId), ["z", "a", "b", "c"])
        XCTAssertEqual(upsertEntries(base, [e(15, 60, "x", "x")]).map(\.entryId), ["a", "x", "b", "c"])
        let stale = upsertEntries(base, [e(30, 1, "c", "old")])
        XCTAssertEqual(stale[2].body, .notice(NoticeBody(text: "c")))
        XCTAssertEqual(upsertEntries(base, [e(30, 40, "c", "c2"), e(30, 50, "c", "c3")])[2].body, .notice(NoticeBody(text: "c3")))
    }

    func testStreamingPerformance() {
        let base = (0..<500).map { e($0, $0, "e\($0)", "t") }
        measure {
            var list = base
            for i in 0..<2000 { list = upsertEntries(list, [e(499, 500 + i, "e499", "tok\(i)")]) }
            XCTAssertEqual(list.count, 500)
        }
    }
}
