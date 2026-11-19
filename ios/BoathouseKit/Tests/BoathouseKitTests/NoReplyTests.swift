import XCTest
@testable import BoathouseKit

final class NoReplyTests: XCTestCase {
    func testIsNoReply() {
        for s in ["NO_REPLY", "  NO_REPLY\n", "no_reply", "NO_REPLY.", "**NO_REPLY**", "`NO_REPLY`", "_NO_REPLY_", "\u{201C}NO_REPLY\u{201D}."] { XCTAssertTrue(NoReply.isNoReply(s), s) }
        for s in ["", " ", "NO_REPLY please", "Sure. NO_REPLY", "Nope"] { XCTAssertFalse(NoReply.isNoReply(s), s) }
    }
    func testStrip() {
        XCTAssertEqual(NoReply.strip("Done. NO_REPLY"), "Done.")
        XCTAssertEqual(NoReply.strip("NO_REPLY"), "")
        XCTAssertEqual(NoReply.strip("all good"), "all good")
    }
    func testHoldback() {
        for s in ["", "N", "No", "NO_", "NO_REP", "NO_REPLY", "**NO_REPLY**"] { XCTAssertEqual(NoReply.holdback(s), "", s) }
        for s in ["Nope, not today", "Now what", "No problem"] { XCTAssertEqual(NoReply.holdback(s), s, s) }
        XCTAssertEqual(NoReply.holdback("Done. NO_RE"), "Done.")
    }
}
