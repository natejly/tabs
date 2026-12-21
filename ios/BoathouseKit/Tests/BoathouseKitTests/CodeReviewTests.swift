import XCTest
@testable import BoathouseKit

final class CodeReviewTests: XCTestCase {
    func testParseNumbersNewSideAndMessageQuotesLine() {
        let patch = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +10,3 @@\n keep\n-old\n+new\n+more\n"
        let ls = CodeReview.parse(patch)
        XCTAssertEqual(ls.filter { $0.kind == .header }.count, 3)
        XCTAssertEqual(ls.filter(\.commentable).map(\.newLine), [10, nil, 11, 12])
        let add = ls.first { $0.text == "+new" }!
        let m = CodeReview.message([InlineComment(path: "a.ts", line: add, text: "why?")])
        XCTAssertTrue(m.contains("a.ts, line 11: `new`"))
        XCTAssertTrue(m.hasSuffix("why?"))
    }

    func testGuideDecodesOnlyTheNarrative() throws {
        let json = #"{"facts":{"files":[],"commits":[]},"narrative":{"summary":"Adds things.","order":["a.ts"],"checks":["Run tests"],"model":"m","costUsd":0.02,"at":1}}"#
        let r = try JSONDecoder().decode(CodeGuideRes.self, from: Data(json.utf8))
        XCTAssertEqual(r.narrative?.order, ["a.ts"])
        XCTAssertEqual(r.narrative?.costUsd, 0.02)
        XCTAssertNil(try JSONDecoder().decode(CodeGuideRes.self, from: Data(#"{"facts":{}}"#.utf8)).narrative)
    }
}
