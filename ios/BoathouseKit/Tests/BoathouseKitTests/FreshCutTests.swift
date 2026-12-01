import XCTest
@testable import BoathouseKit

final class FreshCutTests: XCTestCase {
    private func msg(_ seq: Int, _ text: String) -> Entry {
        Entry(seq: seq, entryId: "e\(seq)", agentId: "a", body: .assistantText(AssistantTextBody(text: text)))
    }
    private func divider(_ seq: Int) -> Entry {
        Entry(seq: seq, entryId: "e\(seq)", agentId: "a", body: .notice(NoticeBody(text: "New topic", fresh: true)))
    }
    private let old = (1...3).map { Entry(seq: $0, entryId: "e\($0)", agentId: "a", body: .assistantText(AssistantTextBody(text: "old \($0)"))) }
    private func ids(_ es: [Entry]) -> [Int] { es.map(\.seq) }

    func testNoDividerShowsEverything() {
        let v = FreshCut.visible(old)
        XCTAssertEqual(ids(v.entries), [1, 2, 3])
        XCTAssertFalse(v.hidden)
        XCTAssertEqual(FreshCut.dividerSeq(old), 0)
    }

    /// This phone tapped Start fresh: POST /fresh, then the transcript refetch brings the divider in.
    func testLocalClearHidesOlderMessagesAfterRefetch() {
        let page = old + [divider(4)]
        let list = upsertEntries(old, page)
        let v = FreshCut.visible(list)
        XCTAssertEqual(ids(v.entries), [4])
        XCTAssertTrue(v.hidden)
        XCTAssertEqual(ids(Visibility.feed(v.entries)), [4]) // only the divider row is on screen
    }

    /// Another device started fresh: the divider arrives as an SSE `entry` frame, shaped as the server sends it.
    func testRemoteClearEventHidesOlderMessages() throws {
        var p = SSEParser()
        let frames = p.feed("event: entry\ndata: {\"seq\":4,\"updatedSeq\":4,\"entryId\":\"e4\",\"agentId\":\"a\",\"sessionId\":\"s\",\"createdAt\":1,\"body\":{\"kind\":\"notice\",\"fresh\":true,\"text\":\"New topic\"}}\n\n")
        XCTAssertEqual(frames.count, 1)
        let e = try JSONDecoder().decode(Entry.self, from: Data(frames[0].data.utf8))
        var list = upsertEntries(old, [e])
        XCTAssertEqual(ids(FreshCut.visible(list).entries), [4])
        // The next reply shows below the divider; the old ones stay hidden.
        list = upsertEntries(list, [msg(5, "hi")])
        XCTAssertEqual(ids(FreshCut.visible(list).entries), [4, 5])
    }

    /// Loading an older page, a full refetch or the disk cache must not bring the old messages back.
    func testRefetchAndCacheKeepTheCut() {
        var list = upsertEntries(old, [divider(4), msg(5, "new")])
        list = upsertEntries(list, old) // an older page / the refetch repeats them
        XCTAssertEqual(ids(FreshCut.visible(list).entries), [4, 5])
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bh-fresh-\(UUID().uuidString)")
        let c = Cache(directory: dir)
        c.saveEntries(list, agentId: "a")
        XCTAssertEqual(ids(FreshCut.visible(c.entries(agentId: "a")).entries), [4, 5])
    }

    func testRevealLastsUntilTheNextDivider() {
        var list = old + [divider(4), msg(5, "new")]
        let shown = FreshCut.visible(list, revealed: FreshCut.dividerSeq(list))
        XCTAssertEqual(ids(shown.entries), [1, 2, 3, 4, 5])
        XCTAssertFalse(shown.hidden)
        list = upsertEntries(list, [divider(6)]) // Start fresh again
        let again = FreshCut.visible(list, revealed: 4)
        XCTAssertEqual(ids(again.entries), [6])
        XCTAssertTrue(again.hidden)
    }

    /// Only the divider page is loaded (older history still on the server): nothing above to hide yet.
    func testDividerFirstIsNotHidden() {
        let v = FreshCut.visible([divider(4), msg(5, "new")])
        XCTAssertEqual(ids(v.entries), [4, 5])
        XCTAssertFalse(v.hidden)
    }
}
