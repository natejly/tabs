import XCTest
@testable import BoathouseKit

final class LongDraftTests: XCTestCase {
    /// The box's lines are a little taller than the font's own line height, whatever the text size.
    func testTheEditorIsOfferedFromTheFourthLine() {
        for font in [16.7, 20.3, 63.0] as [CGFloat] {
            for spacing in [1.0, 1.09] as [CGFloat] {
                let line = font * spacing
                XCTAssertFalse(LongDraft.isLong(height: line, lineHeight: font))
                XCTAssertFalse(LongDraft.isLong(height: line * 3, lineHeight: font), "three lines of \(font)")
                XCTAssertTrue(LongDraft.isLong(height: line * 4, lineHeight: font), "four lines of \(font)")
                XCTAssertTrue(LongDraft.isLong(height: line * 6, lineHeight: font), "the box stops growing at six")
            }
        }
    }

    func testABoxNotLaidOutYetIsNotLong() {
        XCTAssertFalse(LongDraft.isLong(height: 0, lineHeight: 20))
        XCTAssertFalse(LongDraft.isLong(height: 100, lineHeight: 0))
    }
}
