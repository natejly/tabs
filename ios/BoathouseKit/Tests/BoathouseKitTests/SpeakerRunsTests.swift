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
    /// streaming=true entry
    private func s(_ i: Int, _ author: String, _ text: String) -> Entry {
        let t = String(data: try! JSONEncoder().encode(text), encoding: .utf8)!
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"c1","authorAgentId":"\#(author)","createdAt":0,"body":{"kind":"assistant_text","text":\#(t),"streaming":true}}"#.utf8))
    }
    /// streaming=false (completed) entry
    private func done(_ i: Int, _ author: String, _ text: String = "done") -> Entry {
        let t = String(data: try! JSONEncoder().encode(text), encoding: .utf8)!
        return try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"c1","authorAgentId":"\#(author)","createdAt":0,"body":{"kind":"assistant_text","text":\#(t)}}"#.utf8))
    }
    func testBotDotsOnlyWhileStreaming() {
        XCTAssertEqual(Typing.bot("b", busy: true, list: []), [])                  // pre-text: no dots
        XCTAssertEqual(Typing.bot("b", busy: true, list: [s(1, "b", "")]), [])     // empty stream: no dots
        XCTAssertEqual(Typing.bot("b", busy: true, list: [s(1, "b", "Hel")]), ["b"]) // streaming: dots
        XCTAssertEqual(Typing.bot("b", busy: false, list: []), [])
        XCTAssertTrue(Typing.hidden(s(1, "b", "")))
        XCTAssertTrue(Typing.hidden(s(1, "b", "x")))  // streaming text has no row either (no lone "···")
        XCTAssertTrue(Typing.hidden(s(1, "b", "…")))
        XCTAssertFalse(Typing.hidden(done(2, "b", "x")))
        // Clears on stream end: last entry is done, overrides earlier streaming entry
        XCTAssertEqual(Typing.bot("b", busy: true, list: [s(1, "b", "Hi"), done(2, "b")]), [])
    }
    func testBotStatusClears() {
        XCTAssertEqual(Typing.statusBot("b", busy: true, list: []), ["b"])           // pre-text: shimmer
        XCTAssertEqual(Typing.statusBot("b", busy: true, list: [s(1, "b", "")]), ["b"]) // empty stream: shimmer
        XCTAssertEqual(Typing.statusBot("b", busy: true, list: [s(1, "b", "Hi")]), []) // streaming: no shimmer
        XCTAssertEqual(Typing.statusBot("b", busy: false, list: []), [])
        // Clears on turn completion: done entry ends shimmer even if busy flag lags
        XCTAssertEqual(Typing.statusBot("b", busy: true, list: [done(1, "b")]), [])
        XCTAssertEqual(Typing.statusBot("b", busy: true, list: [s(1, "b", ""), done(2, "b")]), [])
    }
    func testCrewDotsOnlyWhileStreaming() {
        XCTAssertEqual(Typing.crew(thinking: ["cc", "cursor", "cc"], list: [s(1, "cursor", "Hi")]), ["cursor"])
        XCTAssertEqual(Typing.crew(thinking: ["cc", "cursor"], list: []), [])  // no tokens: no dots
        // Clears when done entry overwrites streaming entry (last-wins)
        XCTAssertEqual(Typing.crew(thinking: ["cc"], list: [s(1, "cc", "Hi"), done(2, "cc")]), [])
        XCTAssertEqual(Typing.crew(thinking: ["cc"], list: [done(1, "cc"), s(2, "cc", "Hi")]), ["cc"])
    }
    func testCrewStatusClears() {
        XCTAssertEqual(Typing.statusCrew(thinking: ["cc", "cursor"], list: []), ["cc", "cursor"])
        XCTAssertEqual(Typing.statusCrew(thinking: ["cc", "cursor"], list: [s(1, "cursor", "Hi")]), ["cc"])
        // Done entry clears shimmer for that bot
        XCTAssertEqual(Typing.statusCrew(thinking: ["cc"], list: [done(1, "cc")]), [])
        XCTAssertEqual(Typing.statusCrew(thinking: ["cc"], list: [s(1, "cc", ""), done(2, "cc")]), [])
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

final class ChildStatusTests: XCTestCase {
    private func t(_ title: String, _ status: String, _ started: Double, agent: String = "a", extra: String = "") -> TaskItem {
        try! JSONDecoder().decode(TaskItem.self, from: Data(#"{"id":"\#(title)","agentId":"\#(agent)","kind":"subagent","title":"\#(title)","status":"\#(status)","startedAt":\#(started)\#(extra)}"#.utf8))
    }
    func testChildStatus() {
        XCTAssertNil(Typing.childStatus([t("x", "done", 1), t("y", "running", 1, agent: "b")], agentId: "a"))
        XCTAssertEqual(Typing.childStatus([t("Old", "running", 1), t("Researching WHOOP churn…", "running", 5)], agentId: "a"), "Researching WHOOP churn · +1 more")
        XCTAssertNil(Typing.childStatus([t("npm run dev", "running", 1, extra: #","stoppingAt":9"#)], agentId: "a"))
    }
}

final class ArtifactDedupeTests: XCTestCase {
    private func a(_ i: Int, _ id: String, _ v: Int) -> Entry {
        try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":\#(i),"entryId":"e\#(i)","agentId":"a","createdAt":0,"body":{"kind":"artifact","type":"file","id":"\#(id)","title":"\#(id)","version":\#(v)}}"#.utf8))
    }
    func testOneCardPerArtifact() {
        let list = [a(1, "a", 1), a(2, "b", 1), a(3, "a", 2)]
        XCTAssertEqual(Visibility.feed(list).map(\.entryId), ["e2", "e3"])
    }
}
