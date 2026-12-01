import XCTest
@testable import BoathouseKit

final class ThreadsTests: XCTestCase {
    func testDecodesServerShapeAndOrdersOldThreads() throws {
        let j = #"[{"main":true,"id":"s3","agentId":"a","title":"","createdAt":3,"lastActivityAt":30,"state":"idle","approval":false,"lastMessage":"hi"},{"id":"s1","agentId":"a","title":"Trip","createdAt":1,"lastActivityAt":10,"state":"idle","approval":false,"lastMessage":""},{"id":"s2","agentId":"a","title":"","createdAt":2,"lastActivityAt":20,"state":"idle","approval":false,"lastMessage":""}]"#
        let all = try JSONDecoder().decode([ThreadInfo].self, from: Data(j.utf8))
        XCTAssertEqual(all[0].shownTitle, "Main chat")
        let old = ThreadInfo.old(all)
        XCTAssertEqual(old.map(\.id), ["s2", "s1"])
        XCTAssertEqual(old.map(\.shownTitle), ["Old thread", "Trip"])
    }

    func testEffortLabels() {
        XCTAssertEqual(EffortLevel.all.map(\.id), ["low", "medium", "high"])
        XCTAssertEqual(EffortLevel.label("high"), "High")
        XCTAssertEqual(EffortLevel.label(nil), "Medium")
    }
}

final class SettingChoicesTests: XCTestCase {
    func testTimezonesAreSortedUniqueAndIncludeLocalAndUTC() {
        let z = SettingChoices.timezones(local: "Mars/Olympus", known: ["Europe/Paris", "UTC", "Europe/Paris"])
        XCTAssertEqual(z, ["Europe/Paris", "Mars/Olympus", "UTC"])
    }
    func testRecentErrorsDecode() throws {
        let r = try JSONDecoder().decode(RecentError.self, from: Data(#"{"ts":"t","scope":"loop","msg":"boom"}"#.utf8))
        XCTAssertEqual(r.msg, "boom")
    }
}
