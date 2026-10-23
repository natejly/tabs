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
