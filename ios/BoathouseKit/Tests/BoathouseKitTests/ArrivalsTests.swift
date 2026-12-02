import XCTest
@testable import BoathouseKit

final class ArrivalsTests: XCTestCase {
    private func reply(_ i: Int, at: Double, streaming: Bool = false) -> Entry {
        let s = streaming ? #","streaming":true"# : ""
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"b","createdAt":\#(at),"body":{"kind":"assistant_text","text":"x"\#(s)}}"#.utf8))
    }
    private func user(_ i: Int, at: Double) -> Entry {
        try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"b","createdAt":\#(at),"body":{"kind":"user_message","initiator":"user","text":"hi"}}"#.utf8))
    }

    func testHistoryIsBaseline() {
        var a = Arrivals()
        a.note([reply(1, at: 1)], load: nil) // not loaded yet: no baseline
        a.note([reply(1, at: 1), reply(2, at: 2)], load: 1)
        XCTAssertEqual(a.entering, [])
    }

    func testNewFinishedReplyEnters() {
        var a = Arrivals()
        a.note([reply(1, at: 1)], load: 1)
        a.note([reply(1, at: 1), user(2, at: 2), reply(3, at: 3, streaming: true)], load: 1)
        XCTAssertEqual(a.entering, [], "streaming text has not mounted as a reply yet")
        a.note([reply(1, at: 1), user(2, at: 2), reply(3, at: 3)], load: 1)
        XCTAssertEqual(a.entering, ["e3"], "user messages never enter; the finished reply does")
    }

    func testLoadEarlierDoesNotEnter() {
        var a = Arrivals()
        a.note([reply(5, at: 50)], load: 1)
        a.note([reply(1, at: 10), reply(5, at: 50)], load: 1)
        XCTAssertEqual(a.entering, [])
    }

    func testReloadIsANewBaseline() {
        var a = Arrivals()
        a.note([reply(1, at: 1)], load: 1)
        a.note([reply(1, at: 1), reply(2, at: 2)], load: 2) // replies fetched by a reload were missed, not watched arriving
        XCTAssertEqual(a.entering, [])
        a.note([reply(1, at: 1), reply(2, at: 2), reply(3, at: 3)], load: 2)
        XCTAssertEqual(a.entering, ["e3"])
    }
}
