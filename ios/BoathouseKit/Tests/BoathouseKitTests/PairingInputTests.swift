import XCTest
@testable import BoathouseKit

final class PairingInputTests: XCTestCase {
    func testLinkInText() {
        let t = "Pair here:\nboathouse://pair?url=https%3A%2F%2Fmac.ts.net&code=123456 thanks"
        let l = PairingInput.link(in: t)
        XCTAssertEqual(l?.url.absoluteString, "https://mac.ts.net")
        XCTAssertEqual(l?.code, "123456")
        XCTAssertNil(PairingInput.link(in: "https://mac.ts.net"))
        XCTAssertNil(PairingInput.link(in: "boathouse://chat/a1"))
    }
    func testNormalize() {
        XCTAssertEqual(PairingInput.normalizeURL(" mac.ts.net ")?.absoluteString, "https://mac.ts.net")
        XCTAssertEqual(PairingInput.normalizeURL("http://100.64.0.1:4000")?.absoluteString, "http://100.64.0.1:4000")
        XCTAssertNil(PairingInput.normalizeURL(""))
        XCTAssertNil(PairingInput.normalizeURL("ftp://x.y"))
        XCTAssertNil(PairingInput.normalizeURL("https://"))
    }
    func testDigits() {
        XCTAssertEqual(PairingInput.digits("12 34a5678"), "12345678") // owner codes are 8 digits, device codes 6
        XCTAssertEqual(PairingInput.digits("1234567890"), "12345678")
    }
}
