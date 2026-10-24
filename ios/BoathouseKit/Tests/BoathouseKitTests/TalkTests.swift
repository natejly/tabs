import XCTest
@testable import BoathouseKit

final class TalkTests: XCTestCase {
    func testReplyAndRoute() {
        XCTAssertTrue(TalkAudio.bluetooth(["BluetoothHFP"]))
        XCTAssertFalse(TalkAudio.useSpeaker(bluetooth: true))
        XCTAssertTrue(TalkAudio.useSpeaker(bluetooth: false))
        let items = [
            TalkReplyItem(id: "old", text: "earlier", streaming: false, proactive: false),
            TalkReplyItem(id: "new", text: "Hello **there**", streaming: false, proactive: false),
        ]
        XCTAssertEqual(TalkReply.next(items, baseline: ["old"], already: nil), "Hello there")
        XCTAssertNil(TalkReply.next(items, baseline: ["old"], already: "Hello there"))
        XCTAssertNil(TalkReply.next([TalkReplyItem(id: "n", text: "wait", streaming: true, proactive: false)], baseline: [], already: nil))
        XCTAssertNil(TalkReply.next([TalkReplyItem(id: "p", text: "routine", streaming: false, proactive: true)], baseline: [], already: nil))
        XCTAssertEqual(TalkReply.plain("See [docs](https://x.test/a) and ```code```"), "See docs and there's a code block in the chat.")
    }
}
