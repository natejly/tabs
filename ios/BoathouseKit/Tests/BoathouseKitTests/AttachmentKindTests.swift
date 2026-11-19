import XCTest
@testable import BoathouseKit

final class AttachmentKindTests: XCTestCase {
    func testClassifiesByKindThenExtension() {
        XCTAssertEqual(AttachmentKind(kind: "pdf", name: "x"), .pdf)
        XCTAssertEqual(AttachmentKind(kind: nil, name: "Photo.JPG"), .image)
        XCTAssertEqual(AttachmentKind(kind: "csv", name: "a.csv"), .sheet)
        XCTAssertEqual(AttachmentKind(kind: nil, name: "noext"), .other)
        XCTAssertTrue(AttachmentKind.pdf.hasThumbnail)
        XCTAssertEqual(AttachmentKind(kind: "pptx", name: "deck.pptx"), .slides)
        XCTAssertEqual(AttachmentKind(kind: nil, name: "Old.PPT"), .slides)
        XCTAssertEqual(AttachmentKind(kind: "docx", name: "m.docx"), .doc)
        XCTAssertTrue(AttachmentKind.slides.hasThumbnail && AttachmentKind.doc.hasThumbnail && AttachmentKind.sheet.hasThumbnail)
        XCTAssertFalse(AttachmentKind.text.hasThumbnail)
        XCTAssertFalse(AttachmentKind.other.hasThumbnail)
        XCTAssertEqual(AttachmentKind.slides.symbol, "rectangle.on.rectangle")
    }
    func testDetailPrefersPagesThenSize() {
        XCTAssertEqual(AttachmentKind.detail(size: 20480, pages: 3), "3 p")
        XCTAssertNotNil(AttachmentKind.detail(size: 20480, pages: nil))
        XCTAssertNil(AttachmentKind.detail(size: nil, pages: nil))
    }
}
