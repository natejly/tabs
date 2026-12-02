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
    func testNoSchemeDefaultsToHttpForTailnetIPsAndPorts() {
        XCTAssertEqual(PairingInput.normalizeURL("100.99.2.50:4000")?.absoluteString, "http://100.99.2.50:4000")
        XCTAssertEqual(PairingInput.normalizeURL("100.99.2.50")?.absoluteString, "http://100.99.2.50")
        XCTAssertEqual(PairingInput.normalizeURL("sliger.tail1.ts.net:4000")?.absoluteString, "http://sliger.tail1.ts.net:4000")
        XCTAssertEqual(PairingInput.normalizeURL("sliger.tail1.ts.net")?.absoluteString, "https://sliger.tail1.ts.net")
        XCTAssertEqual(PairingInput.normalizeURL("localhost:4000")?.absoluteString, "http://localhost:4000")
    }
    func testPlainHttpOnlyToTailnetOrLoopback() {
        for ok in ["http://100.64.0.1:4000", "http://100.127.255.254", "http://localhost:4000", "http://127.0.0.1", "http://h.tail1.ts.net", "https://example.com"] { XCTAssertTrue(PairingInput.isAllowed(URL(string: ok)!), ok) }
        for bad in ["http://evil.com", "http://100.63.0.1", "http://100.128.0.1", "http://192.168.1.5", "http://100.64.0.1.evil.com", "http://ts.net.evil.com", "ftp://h"] { XCTAssertFalse(PairingInput.isAllowed(URL(string: bad)!), bad) }
        XCTAssertNil(PairingInput.normalizeURL("http://evil.com"))
        XCTAssertNil(PairingInput.normalizeURL("evil.com:4000"))
        XCTAssertTrue(PairingInput.problem("http://evil.com")!.contains("Plain http"))
        XCTAssertNil(PairingInput.problem("100.99.2.50:4000"))
        XCTAssertNil(PairingInput.link(in: "boathouse://pair?url=http%3A%2F%2Fevil.com&code=123456"))
    }
    func testConnectionFailuresReadInPlainWords() {
        XCTAssertTrue(BoathouseAPI.plainReason(URLError(.appTransportSecurityRequiresSecureConnection), host: "100.99.2.50").contains("blocked a plain http"))
        XCTAssertTrue(BoathouseAPI.plainReason(URLError(.timedOut), host: "sliger").contains("did not answer"))
        XCTAssertTrue(BoathouseAPI.plainReason(URLError(.secureConnectionFailed), host: "x").contains("secure connection"))
    }
    func testDigits() {
        XCTAssertEqual(PairingInput.digits("12 34a5678"), "12345678") // owner codes are 8 digits, device codes 6
        XCTAssertEqual(PairingInput.digits("1234567890"), "12345678")
    }
}
