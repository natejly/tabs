import XCTest
@testable import BoathouseKit

final class MarkdownBlocksTests: XCTestCase {
    func testParagraphsAndFence() {
        let t = "Hello **there**\nsecond line\n\nNext\n\n```swift\nlet x = 1\n\nlet y = 2\n```\nafter"
        XCTAssertEqual(MarkdownBlocks.split(t), [
            .paragraph("Hello **there**\nsecond line"), .paragraph("Next"),
            .code(language: "swift", text: "let x = 1\n\nlet y = 2"), .paragraph("after"),
        ])
    }
    func testUnclosedFenceWhileStreaming() {
        XCTAssertEqual(MarkdownBlocks.split("a\n```\nx = 1"), [.paragraph("a"), .code(language: nil, text: "x = 1")])
    }
    func testEmpty() { XCTAssertEqual(MarkdownBlocks.split(""), []) }
}

final class MarkdownGFMTests: XCTestCase {
    func testHeadingsListsQuoteRule() {
        let t = "# Title\n## Sub ##\nSome *it* and **bold**\n\n- one\n- two\n  wrapped\n1. first\n2) second\n- [x] done\n\n> quoted\n> more\n\n---\nend"
        XCTAssertEqual(MarkdownBlocks.split(t), [
            .heading(level: 1, text: "Title"), .heading(level: 2, text: "Sub"), .paragraph("Some *it* and **bold**"),
            .list([.init(marker: "•", text: "one"), .init(marker: "•", text: "two wrapped"), .init(marker: "1.", text: "first"), .init(marker: "2.", text: "second"), .init(marker: "☑", text: "done")]),
            .quote("quoted\nmore"), .rule, .paragraph("end"),
        ])
    }
    func testTable() {
        let t = "| Name | Size |\n|:--|--:|\n| a | 1 |\n| b \\| c |\n\nafter"
        XCTAssertEqual(MarkdownBlocks.split(t), [.table(header: ["Name", "Size"], rows: [["a", "1"], ["b | c", ""]]), .paragraph("after")])
    }
    func testMath() {
        XCTAssertEqual(MarkdownBlocks.split("$$x^2$$\n\n$$\n\\frac{a}{b}\n$$"), [.math("x^2"), .math("\\frac{a}{b}")])
        XCTAssertEqual(MarkdownBlocks.split("$$\na"), [.math("a")])
    }
    func testNotAHeadingOrList() {
        XCTAssertEqual(MarkdownBlocks.split("#hashtag\n-not a list\n3.14 is pi"), [.paragraph("#hashtag\n-not a list\n3.14 is pi")])
    }
    func testNestedListDepth() {
        XCTAssertEqual(MarkdownBlocks.split("- a\n  - b"), [.list([.init(marker: "•", text: "a"), .init(marker: "•", text: "b", depth: 1)])])
    }
    func testInlineSyntaxParsesNatively() throws {
        let a = try AttributedString(markdown: "**b** _i_ `code` [link](https://x.dev)", options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        XCTAssertEqual(String(a.characters), "b i code link")
        XCTAssertTrue(a.runs.contains { $0.link == URL(string: "https://x.dev") })
    }
}
