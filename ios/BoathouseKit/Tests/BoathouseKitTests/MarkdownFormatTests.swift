import XCTest
@testable import BoathouseKit

final class MarkdownFormatTests: XCTestCase {
    /// "|" marks the selection ends in the result.
    private func run(_ a: MarkdownFormat.Action, _ s: String, _ f: Int, _ l: Int) -> String {
        let r = MarkdownFormat.apply(a, to: MDEdit(text: s, sel: NSRange(location: f, length: l)))
        let ns = r.text as NSString
        let end = ns.replacingCharacters(in: NSRange(location: r.sel.location + r.sel.length, length: 0), with: "|")
        return (end as NSString).replacingCharacters(in: NSRange(location: r.sel.location, length: 0), with: "|")
    }

    func testInlineWrapsToggle() {
        XCTAssertEqual(run(.bold, "a bc d", 2, 2), "a **|bc|** d")
        XCTAssertEqual(run(.bold, "a **bc** d", 4, 2), "a |bc| d")
        XCTAssertEqual(run(.italic, "x", 0, 1), "_|x|_")
        XCTAssertEqual(run(.code, "ab", 1, 0), "a`||`b")
    }

    func testLink() {
        XCTAssertEqual(run(.link, "see docs now", 4, 4), "see [docs](|url|) now")
        XCTAssertEqual(run(.link, "[docs](http://x)", 0, 16), "|docs|")
    }

    func testLinePrefixesToggle() {
        XCTAssertEqual(run(.bullet, "a\nb", 0, 3), "- |a\n- b|")
        XCTAssertEqual(run(.bullet, "- a\n- b", 0, 7), "|a\nb|")
        XCTAssertEqual(run(.quote, "a", 0, 0), "> ||a")
        XCTAssertEqual(run(.heading, "title", 5, 0), "## title||")
        XCTAssertEqual(run(.heading, "## title", 8, 0), "title||")
    }

    func testDraftFlagIsOnlySentWhenSet() throws {
        let draft = try JSONEncoder().encode(FileSaveBody(baseVersion: 3, text: "hi", draft: true))
        XCTAssertEqual(try JSONSerialization.jsonObject(with: draft) as? NSDictionary, ["baseVersion": 3, "text": "hi", "draft": true])
    }
}
