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
}
