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

final class BotLinesTests: XCTestCase {
    func testContextPercent() {
        XCTAssertEqual(ContextUsage.percent(used: 370, window: 1000), 37)
        XCTAssertEqual(ContextUsage.percent(used: 5, window: 0), 0)
        XCTAssertEqual(ContextUsage.percent(used: 2000, window: 1000), 100)
        XCTAssertEqual(ContextUsage.line(used: 500, window: 1000), "50% of context")
    }
    func testSubtitles() {
        XCTAssertEqual(BotLines.model(name: "Claude Opus 5.5", effort: "medium"), "Opus 5.5 · Medium")
        XCTAssertEqual(BotLines.model(name: "GPT-6", effort: nil), "GPT-6 · Medium")
        XCTAssertEqual(BotLines.permissions(mode: "act", plan: false), "Act on its own")
        XCTAssertEqual(BotLines.permissions(mode: "skip", plan: true), "Skip permissions · Plan")
    }
}
