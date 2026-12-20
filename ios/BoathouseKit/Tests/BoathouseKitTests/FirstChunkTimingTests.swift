import XCTest
@testable import BoathouseKit

/// First-chunk timing parity with desktop createSentenceChunker: feed one token at a time,
/// a chunk must appear at the earliest cut (clause, sentence, or 8-word force cut).
final class FirstChunkTimingTests: XCTestCase {
    private func firstChunk(_ tokens: [String], feed: Bool = false) -> (idx: Int, text: String)? {
        let c = SentenceChunker(clean: Spoken.clean)
        let f = SpokenFeed()
        for (i, t) in tokens.enumerated() {
            let out = feed ? f.push(t) : c.push(t)
            if let s = out.first { return (i, s) }
        }
        return nil
    }
    private func toks(_ s: String) -> [String] { s.split(separator: " ").map { $0 + " " } }

    func testShortAckEmitsWhenSpaceFollowsSentence() {
        let r = firstChunk(["Sure,", " checking", " that.", " "])
        XCTAssertEqual(r?.idx, 3)
        XCTAssertEqual(r?.text, "Sure, checking that.")
    }
    func testAckThroughSpokenFeed() {
        let r = firstChunk(["Sure, ", "checking ", "that. "], feed: true)
        XCTAssertEqual(r?.text, "Sure, checking that.")
        XCTAssertEqual(r?.idx, 2)
    }
    func testCommaAfterThreeWordsCutsFirstClause() {
        let r = firstChunk(toks("Well I think, that works fine for me and the team."))
        XCTAssertEqual(r?.text, "Well I think,")
        XCTAssertEqual(r?.idx, 2)
    }
    func testNoCutAfterTwoWordComma() {
        XCTAssertNil(firstChunk(toks("Sure, ok")))
    }
    func testEightWordForceCut() {
        let r = firstChunk(toks("one two three four five six seven eight nine ten eleven"))
        XCTAssertEqual(r?.text, "one two three four five six seven eight")
        XCTAssertEqual(r?.idx, 7)
    }
    func testLaterChunksUseNormalMin() {
        let c = SentenceChunker()
        XCTAssertEqual(c.push("Well I think, "), ["Well I think,"])
        XCTAssertTrue(c.push("ok. ").isEmpty)
    }
}
