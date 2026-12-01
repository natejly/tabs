import XCTest
@testable import BoathouseKit

final class InlineImageDecodeTests: XCTestCase {
    /// A 3x2 red PNG.
    private let png = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGP4z8AAQQxwFgBB0gX7h/C5SAAAAABJRU5ErkJggg=="

    /// A sent photo as the transcript carries it: user_message.images[].dataBase64.
    func testDecodesTheTranscriptShape() throws {
        let json = "{\"text\":\"\",\"initiator\":\"user\",\"images\":[{\"mediaType\":\"image/png\",\"dataBase64\":\"\(png)\"}]}"
        let m = try JSONDecoder().decode(UserMessageBody.self, from: Data(json.utf8))
        let b64 = try XCTUnwrap(m.images?.first?.dataBase64)
        let img = try XCTUnwrap(InlineImageDecode.thumbnail(b64, maxPixel: 220))
        XCTAssertEqual(img.width, 3)
        XCTAssertEqual(img.height, 2)
    }

    func testToleratesDataURLPrefixAndLineBreaks() {
        XCTAssertNotNil(InlineImageDecode.thumbnail("data:image/png;base64," + png, maxPixel: 220))
        let wrapped = stride(from: 0, to: png.count, by: 16).map { i in String(png.dropFirst(i).prefix(16)) }.joined(separator: "\r\n")
        XCTAssertNotNil(InlineImageDecode.thumbnail(wrapped, maxPixel: 220))
    }

    func testDownscalesToTheLongSide() throws {
        let img = try XCTUnwrap(InlineImageDecode.thumbnail(png, maxPixel: 1))
        XCTAssertLessThanOrEqual(max(img.width, img.height), 1)
    }

    func testGarbageIsNil() {
        XCTAssertNil(InlineImageDecode.thumbnail("not an image", maxPixel: 220))
        XCTAssertNil(InlineImageDecode.thumbnail("", maxPixel: 220))
    }
}
