import XCTest
@testable import BoathouseKit

final class SpeakerRunsTests: XCTestCase {
    private func e(_ i: Int, _ author: String?, user: Bool = false) -> Entry {
        let body = user ? #"{"kind":"user_message","initiator":"user","text":"hi"}"# : #"{"kind":"assistant_text","text":"x"}"#
        let a = author.map { #","authorAgentId":"\#($0)""# } ?? ""
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"c1"\#(a),"createdAt":0,"body":\#(body)}"#.utf8))
    }
    func testRuns() {
        let list = [e(1, "cc"), e(2, "cc"), e(3, "cursor"), e(4, nil, user: true), e(5, "cursor")]
        let m = SpeakerRuns.marks(list)
        XCTAssertEqual(m["e1"], .init(speaker: "cc", first: true, last: false))
        XCTAssertEqual(m["e2"], .init(speaker: "cc", first: false, last: true))
        XCTAssertEqual(m["e3"], .init(speaker: "cursor", first: true, last: true))
        XCTAssertNil(m["e4"])
        XCTAssertEqual(m["e5"], .init(speaker: "cursor", first: true, last: true))
    }
}

final class TypingTests: XCTestCase {
    private func s(_ i: Int, _ author: String, _ text: String) -> Entry {
        let t = String(data: try! JSONEncoder().encode(text), encoding: .utf8)!
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"c1","authorAgentId":"\#(author)","createdAt":0,"body":{"kind":"assistant_text","text":\#(t),"streaming":true}}"#.utf8))
    }
    func testBotDotsUntilTextArrives() {
        XCTAssertEqual(Typing.bot("b", busy: true, list: []), ["b"])
        XCTAssertEqual(Typing.bot("b", busy: true, list: [s(1, "b", "")]), ["b"])
        XCTAssertEqual(Typing.bot("b", busy: true, list: [s(1, "b", "Hel")]), [])
        XCTAssertEqual(Typing.bot("b", busy: false, list: []), [])
        XCTAssertTrue(Typing.hidden(s(1, "b", "")))
        XCTAssertFalse(Typing.hidden(s(1, "b", "x")))
    }
    func testCrewOnePerBot() {
        XCTAssertEqual(Typing.crew(thinking: ["cc", "cursor", "cc"], list: [s(1, "cursor", "Hi")]), ["cc"])
        XCTAssertEqual(Typing.crew(thinking: ["cc", "cursor"], list: []), ["cc", "cursor"])
    }
}

final class JpegLatestTests: XCTestCase {
    let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 0xFF, 0xD9])
    func testBareJpegFromURLSession() { XCTAssertEqual(JpegFrames.latest(jpeg), jpeg) }
    func testMultipartBody() {
        var d = Data("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: \(jpeg.count)\r\n\r\n".utf8); d.append(jpeg); d.append(Data("\r\n".utf8))
        XCTAssertEqual(JpegFrames.latest(d), jpeg)
    }
    func testGarbage() { XCTAssertNil(JpegFrames.latest(Data("nope".utf8))) }
}
