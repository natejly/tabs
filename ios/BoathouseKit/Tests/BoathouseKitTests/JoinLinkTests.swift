import XCTest
@testable import BoathouseKit

final class JoinLinkTests: XCTestCase {
    private func link(_ json: String, v: String = "1") -> URL {
        let n = Data(json.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        return URL(string: "boathouse://join?v=\(v)&n=\(n)")!
    }
    private let four = #"[{"name":"My Mac","url":"http://100.99.2.10:4000","code":"12345678"},{"name":"sliger-ubuntu","url":"http://100.99.2.50:4000","code":"87654321"},{"name":"studio","url":"https://studio.tail1234.ts.net","code":"11223344"},{"name":"laptop","url":"http://box.tail1234.ts.net:4000","code":"44332211"}]"#

    func testParsesFourNodesInOrder() {
        let n = JoinLink.parse(link(four))
        XCTAssertEqual(n?.map(\.name), ["My Mac", "sliger-ubuntu", "studio", "laptop"])
        XCTAssertEqual(n?.first, JoinNode(name: "My Mac", url: URL(string: "http://100.99.2.10:4000")!, code: "12345678"))
        XCTAssertEqual(DeepLink.parse(link(four)), .join(nodes: n!))
    }

    func testRefusesBadInput() {
        XCTAssertNil(JoinLink.parse(link(four, v: "2")))
        XCTAssertNil(JoinLink.parse(URL(string: "boathouse://join?v=1")!))
        XCTAssertNil(JoinLink.parse(URL(string: "boathouse://join?v=1&n=@@@")!))
        XCTAssertNil(JoinLink.parse(URL(string: "boathouse://join?v=1&n=bm90anNvbg")!)) // "notjson"
        XCTAssertNil(JoinLink.parse(link("[]")))
        XCTAssertNil(JoinLink.parse(link(#"{"a":1}"#)))
        XCTAssertNil(JoinLink.parse(link(#"[{"name":"a","url":"http://evil.com","code":"12345678"}]"#)))
        XCTAssertNil(JoinLink.parse(link(#"[{"name":"a","url":"http://100.200.1.1","code":"12345678"}]"#))) // outside 100.64/10
        XCTAssertNil(JoinLink.parse(link(#"[{"name":"a","url":"https://h.ts.net","code":"12ab"}]"#)))
        XCTAssertNil(JoinLink.parse(link(#"[{"name":"a","url":"ftp://h.ts.net","code":"123456"}]"#)))
        let many = "[" + Array(repeating: #"{"name":"a","url":"https://h.ts.net","code":"123456"}"#, count: 17).joined(separator: ",") + "]"
        XCTAssertNil(JoinLink.parse(link(many)))
        XCTAssertNil(JoinLink.parse(URL(string: "boathouse://join?v=1&n=" + String(repeating: "A", count: 9000))!)) // oversize
        XCTAssertNil(DeepLink.parse(URL(string: "boathouse://join?v=1")!))
    }

    func testFoundInsidePastedText() {
        let text = "here you go \(link(four).absoluteString) thanks"
        XCTAssertEqual(PairingInput.joinLink(in: text)?.count, 4)
        XCTAssertNil(PairingInput.joinLink(in: "nothing here"))
    }

    func testBlankNameFallsBackToHost() {
        XCTAssertEqual(JoinLink.parse(link(#"[{"name":"","url":"https://h.ts.net","code":"123456"}]"#))?.first?.name, "h.ts.net")
    }
}
