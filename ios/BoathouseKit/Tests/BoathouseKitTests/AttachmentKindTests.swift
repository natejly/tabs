import XCTest
@testable import BoathouseKit

final class AttachmentKindTests: XCTestCase {
    func testClassifiesByKindThenExtension() {
        XCTAssertEqual(AttachmentKind(kind: "pdf", name: "x"), .pdf)
        XCTAssertEqual(AttachmentKind(kind: nil, name: "Photo.JPG"), .image)
        XCTAssertEqual(AttachmentKind(kind: "csv", name: "a.csv"), .sheet)
        XCTAssertEqual(AttachmentKind(kind: nil, name: "noext"), .other)
        XCTAssertTrue(AttachmentKind.pdf.hasThumbnail)
        XCTAssertFalse(AttachmentKind.sheet.hasThumbnail)
    }
    func testDetailPrefersPagesThenSize() {
        XCTAssertEqual(AttachmentKind.detail(size: 20480, pages: 3), "3 p")
        XCTAssertNotNil(AttachmentKind.detail(size: 20480, pages: nil))
        XCTAssertNil(AttachmentKind.detail(size: nil, pages: nil))
    }
}
