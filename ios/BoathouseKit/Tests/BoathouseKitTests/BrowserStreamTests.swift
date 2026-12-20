import CoreGraphics
import XCTest
@testable import BoathouseKit

final class BrowserStreamTests: XCTestCase {
    func testDecodesFrameStateDialogSelect() {
        let jpeg = Data([1, 2, 3]).base64EncodedString()
        XCTAssertEqual(BrowserServerMsg.decode(#"{"t":"frame","w":390,"h":844,"data":"\#(jpeg)"}"#), .frame(w: 390, h: 844, jpeg: Data([1, 2, 3])))
        XCTAssertEqual(BrowserServerMsg.decode(#"{"t":"dialog","open":true,"kind":"confirm","message":"Leave?"}"#), .dialog(open: true, kind: .confirm, message: "Leave?", prompt: ""))
        XCTAssertEqual(BrowserServerMsg.decode(#"{"t":"select","multiple":false,"options":[{"label":"A","selected":true,"disabled":false}]}"#), .select(multiple: false, options: [BrowserSelectOption(label: "A", selected: true, disabled: false)]))
        XCTAssertEqual(BrowserServerMsg.decode(#"{"t":"copied","text":"hi"}"#), .copied("hi"))
        guard case .state(let s)? = BrowserServerMsg.decode(#"{"t":"state","running":true,"held":true,"url":"https://a.example","title":"A"}"#) else { return XCTFail("state") }
        XCTAssertTrue(s.held); XCTAssertEqual(s.url, "https://a.example")
        XCTAssertNil(BrowserServerMsg.decode(#"{"t":"bogus"}"#))
    }
    func testTapIsPressAndReleaseAndDialogAnswerCarriesText() {
        XCTAssertEqual(BrowserClientMsg.tap(x: 10, y: 20, clicks: 1).frames.count, 2)
        XCTAssertTrue(BrowserClientMsg.dialog(accept: true, text: "x").frames[0].contains(#""text":"x""#))
        XCTAssertEqual(BrowserClientMsg.control(on: true).frames, [#"{"on":true,"t":"control"}"#])
    }
    func testFitMapsTouchToPagePixelsAndRejectsLetterbox() {
        // a 400x800 page in a 400x400 box is drawn 200x400 at x offset 100
        let box = CGSize(width: 400, height: 400), page = CGSize(width: 400, height: 800)
        XCTAssertEqual(BrowserFit.page(CGPoint(x: 200, y: 200), box: box, page: page), CGPoint(x: 200, y: 400))
        XCTAssertNil(BrowserFit.page(CGPoint(x: 50, y: 200), box: box, page: page))
    }
}
