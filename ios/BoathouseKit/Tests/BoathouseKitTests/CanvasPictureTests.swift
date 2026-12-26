import XCTest
@testable import BoathouseKit

final class CanvasPictureTests: XCTestCase {
    private func dec<T: Decodable>(_ t: T.Type, _ s: String) throws -> T { try JSONDecoder().decode(t, from: Data(s.utf8)) }

    func testWidgetDecodesToItsFallbackText() throws {
        let w = try dec(WidgetDoc.self, #"{"id":"u1","agentId":"a1","title":"Tip calculator","version":2,"spec":"root = Stack([])","fallback":"Tip: 16 USD","createdAt":1,"updatedAt":2,"sessionId":"s"}"#)
        XCTAssertEqual(w.title, "Tip calculator")
        XCTAssertEqual(w.fallback, "Tip: 16 USD")
    }

    func testCodeIsNeverOfferedAsAPage() throws {
        let code = try dec(CanvasDoc.self, #"{"id":"c","title":"T","format":"tsx","html":"export default function Canvas() {}","version":1}"#)
        XCTAssertNil(code.offlinePage)
        let page = try dec(CanvasDoc.self, #"{"id":"c","title":"T","html":"<p>hi</p>","version":1}"#)
        XCTAssertEqual(page.offlinePage, "<p>hi</p>")
    }

    func testEmbedFollowsThePictureUpToTheCap() {
        XCTAssertEqual(CanvasPicture.height(width: 360, pictureWidth: 780, pictureHeight: 390), 180)
        XCTAssertEqual(CanvasPicture.height(width: 360, pictureWidth: 780, pictureHeight: 4800), 360)
        XCTAssertEqual(CanvasPicture.height(width: 0, pictureWidth: 780, pictureHeight: 390), 0)
    }
}
