import XCTest
@testable import BoathouseKit

final class CodeTranscriptTests: XCTestCase {
    func testToolPairsWithResultAndRewindVoids() throws {
        let ev = try JSONDecoder().decode([CodeEvent].self, from: Data(#"""
        [{"seq":1,"at":1,"kind":"note","text":"fix it","from":"owner"},
         {"seq":2,"at":1,"kind":"tool_use","id":"t1","name":"Bash","input":{"command":"ls\nmore"}},
         {"seq":3,"at":1,"kind":"tool_result","toolUseId":"t1","tail":"a b","isError":false},
         {"seq":4,"at":1,"kind":"text","text":"done"},
         {"seq":5,"at":1,"kind":"future_kind","x":1},
         {"seq":6,"at":1,"kind":"rewind","to":1,"after":1}]
        """#.utf8))
        let r = CodeTranscript.rows(ev)
        XCTAssertEqual(r.map(\.id), [1]) // the rewind voids 2...5
        let r2 = CodeTranscript.rows(Array(ev.prefix(4)))
        XCTAssertEqual(r2.count, 3)
        XCTAssertEqual(r2[1].kind, .tool(name: "Bash", summary: "ls", result: "a b", isError: false))
    }

    func testMergeDedupesAndSorts() {
        let a = CodeEvent(seq: 2, kind: "text", text: "x"), b = CodeEvent(seq: 1, kind: "text", text: "y")
        XCTAssertEqual(CodeTranscript.merge([a], [b, a]).map(\.seq), [1, 2])
    }

    func testQueuedNotesReleaseWithdrawAndNest() throws {
        let ev = try JSONDecoder().decode([CodeEvent].self, from: Data(#"""
        [{"seq":1,"at":1,"kind":"status","state":"running"},
         {"seq":2,"at":1,"kind":"note","text":"Owner (queued): one","from":"owner"},
         {"seq":3,"at":1,"kind":"note","text":"Owner (queued): two","from":"owner"},
         {"seq":4,"at":1,"kind":"tool_use","id":"t1","name":"Read","input":{"file_path":"a"},"agent":"Explore","parent":"p"},
         {"seq":5,"at":1,"kind":"tool_result","toolUseId":"t1","tail":"x","isError":false,"images":[{"id":"img1.png","name":"s"}]},
         {"seq":6,"at":1,"kind":"media","items":[{"id":"m.png","name":"m","kind":"image"}],"caption":"here"}]
        """#.utf8))
        var r = CodeTranscript.rows(ev)
        XCTAssertEqual(r.filter(\.queued).map(\.id), [2, 3])
        XCTAssertEqual(r[0].text, "one")
        XCTAssertEqual(r[2].depth, 1)
        XCTAssertEqual(r[2].images.map(\.id), ["img1.png"])
        XCTAssertEqual(r[3].kind, .media)
        let more = try JSONDecoder().decode([CodeEvent].self, from: Data(#"""
        [{"seq":7,"at":1,"kind":"queue","state":"withdrawn","count":1,"of":3},
         {"seq":8,"at":1,"kind":"queue","state":"sent","count":1}]
        """#.utf8))
        r = CodeTranscript.rows(ev + more)
        XCTAssertEqual(r.map(\.id).sorted(), [2, 4, 6].sorted()) // "two" was taken back; "one" went in
        XCTAssertFalse(r.contains { $0.queued })
        XCTAssertEqual(r.last?.id, 2) // a delivered message moves to where the session read it
    }

    func testStreamFrames() {
        XCTAssertEqual(CodeStreamFrame(sse: SSEEvent(event: "snapshot", data: #"{"seq":9}"#)), .snapshot(9))
        XCTAssertEqual(CodeStreamFrame(sse: SSEEvent(event: "partial", data: #"{"text":"hi"}"#)), .partial("hi"))
        XCTAssertEqual(CodeStreamFrame(sse: SSEEvent(event: "partial", data: #"{"text":null}"#)), .partial(nil))
        if case .event(let e)? = CodeStreamFrame(sse: SSEEvent(event: "ev", data: #"{"seq":3,"at":1,"kind":"text","text":"a"}"#)) { XCTAssertEqual(e.seq, 3) } else { XCTFail() }
        XCTAssertNil(CodeStreamFrame(sse: SSEEvent(event: "ping", data: "{}")))
    }
}
