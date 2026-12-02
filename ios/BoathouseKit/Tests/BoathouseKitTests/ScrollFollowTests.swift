import XCTest
@testable import BoathouseKit

final class ScrollFollowTests: XCTestCase {
    private func user(_ id: String, at: Double, initiator: String? = "user") -> Entry {
        let i = initiator.map { #","initiator":"\#($0)""# } ?? ""
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":1,"entryId":"\#(id)","agentId":"b","createdAt":\#(at),"body":{"kind":"user_message","text":"hi"\#(i)}}"#.utf8))
    }
    private func reply(_ id: String, at: Double, streaming: Bool = false) -> Entry {
        let s = streaming ? #","streaming":true"# : ""
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":2,"entryId":"\#(id)","agentId":"b","createdAt":\#(at),"body":{"kind":"assistant_text","text":"yo"\#(s)}}"#.utf8))
    }

    func testSendJumpsEvenWhenScrolledUp() {
        XCTAssertEqual(ScrollFollow.action(pinned: false, sent: true), .jump)
        XCTAssertEqual(ScrollFollow.action(pinned: true, sent: true), .jump)
        XCTAssertEqual(ScrollFollow.action(pinned: false, sent: true, focusing: true), .jump)
    }

    func testStreamingFollowsOnlyWhilePinned() {
        XCTAssertEqual(ScrollFollow.action(pinned: true, sent: false), .follow)
        XCTAssertEqual(ScrollFollow.action(pinned: false, sent: false), .none) // reading older messages: never yanked down
        XCTAssertEqual(ScrollFollow.action(pinned: true, sent: false, focusing: true), .none)
    }

    func testOwnerSendIsTheNewestOwnerMessage() {
        let opened = 100_000.0
        let list = [user("u1", at: opened + 1), reply("r1", at: opened + 2), user("u2", at: opened + 3), reply("r2", at: opened + 4, streaming: true)]
        XCTAssertEqual(ScrollFollow.ownerSend(list, openedAtMs: opened), "u2") // a streaming reply after it does not hide it
    }

    func testHistoryIsNoSend() {
        let opened = 100_000.0
        XCTAssertNil(ScrollFollow.ownerSend([user("old", at: opened - ScrollFollow.replaySlackMs - 1)], openedAtMs: opened))
        XCTAssertEqual(ScrollFollow.ownerSend([user("near", at: opened - 5_000)], openedAtMs: opened), "near") // desktop's 10s slack
        // An old owner message under a new Bot one stays a non-send.
        XCTAssertNil(ScrollFollow.ownerSend([user("old", at: 0), user("bot", at: opened + 1, initiator: "agent")], openedAtMs: opened))
    }

    func testOnlyOwnerTypedMessagesCount() {
        let opened = 0.0
        XCTAssertNil(ScrollFollow.ownerSend([user("a", at: 1, initiator: "agent")], openedAtMs: opened))
        XCTAssertNil(ScrollFollow.ownerSend([user("n", at: 1, initiator: nil)], openedAtMs: opened))
        XCTAssertNil(ScrollFollow.ownerSend([reply("r", at: 1)], openedAtMs: opened))
        XCTAssertNil(ScrollFollow.ownerSend([], openedAtMs: opened))
    }
}
