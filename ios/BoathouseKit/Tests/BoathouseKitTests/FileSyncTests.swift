import XCTest
@testable import BoathouseKit

final class FileSyncTests: XCTestCase {
    func testDecideRemote() {
        let now = Date(timeIntervalSince1970: 100_000)
        func d(_ sv: Int, dirty: Bool = false, typed: Double? = nil) -> FileSync.Decision {
            FileSync.decideRemote(serverVersion: sv, baseVersion: 3, dirty: dirty, lastTypedAt: typed.map { Date(timeIntervalSince1970: $0) }, now: now)
        }
        XCTAssertEqual(d(3), .ignore)
        XCTAssertEqual(d(2), .ignore)
        XCTAssertEqual(d(4), .reload)
        XCTAssertEqual(d(4, dirty: true), .banner)
        XCTAssertEqual(d(4, typed: 99_998), .banner)
        XCTAssertEqual(d(4, typed: 99_996.9), .reload)
    }
    func testResolveConflict() {
        XCTAssertEqual(FileSync.resolveConflict(keepMine: true, mine: "my text", theirs: "bot text", theirVersion: 7), .init(text: "my text", base: 7, save: true))
        XCTAssertEqual(FileSync.resolveConflict(keepMine: true, mine: "bot text", theirs: "bot text", theirVersion: 7), .init(text: "bot text", base: 7, save: false))
        XCTAssertEqual(FileSync.resolveConflict(keepMine: false, mine: "my text", theirs: "bot text", theirVersion: 7), .init(text: "bot text", base: 7, save: false))
    }
    func testLineDiff() {
        typealias L = FileSync.DiffLine
        XCTAssertEqual(FileSync.lineDiff(theirs: "a\nb\nc", mine: "a\nx\nc"), [L(op: .same, text: "a"), L(op: .del, text: "b"), L(op: .add, text: "x"), L(op: .same, text: "c")])
        XCTAssertEqual(FileSync.lineDiff(theirs: "a", mine: "a").map(\.op), [.same])
        XCTAssertEqual(FileSync.lineDiff(theirs: "", mine: "q").map(\.op), [.del, .add])
    }
    func testCanvasPush() throws {
        let p = try JSONDecoder().decode(CanvasPush.self, from: Data(#"{"type":"updated","id":"f1","version":4}"#.utf8))
        XCTAssertTrue(p.isFor("f1", have: 3))
        XCTAssertFalse(p.isFor("f1", have: 4))
        XCTAssertFalse(p.isFor("f2"))
    }
}
