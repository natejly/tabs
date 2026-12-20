import XCTest
@testable import BoathouseKit

final class PullRequestsTests: XCTestCase {
    func testListDecodesAndLabels() throws {
        let j = #"{"me":"me","review":[{"url":"https://github.com/o/r/pull/3","number":3,"title":"Fix","repo":"o/r","author":"a","draft":true,"state":"open","updatedAt":"2026-12-01","checks":"passed","decision":"","additions":4,"deletions":1}],"authored":[],"others":[]}"#
        let l = try JSONDecoder().decode(PrLists.self, from: Data(j.utf8))
        XCTAssertEqual(l.all.count, 1)
        XCTAssertEqual(l.all[0].stateLabel, "Draft")
        XCTAssertEqual(l.all[0].short, "o/r #3")
        XCTAssertTrue(PullRequests.workPrompt(l.all[0]).contains("o/r #3"))
    }
    func testFrameDecodesJpeg() throws {
        let j = #"{"data":"/9j/","w":390,"h":844,"url":"https://x.test","title":"T"}"#
        let f = try JSONDecoder().decode(BrowserFrame.self, from: Data(j.utf8))
        XCTAssertEqual(f.jpeg?.count, 3)
        XCTAssertEqual(f.w, 390)
    }
    func testStartBodyCarriesPr() throws {
        let d = try JSONEncoder().encode(PrStartReq(repoId: "r", machineId: nil, engine: "claude-code", prompt: "p", pr: "https://github.com/o/r/pull/3"))
        let s = String(decoding: d, as: UTF8.self)
        XCTAssertTrue(s.contains("\"pr\":\"https:\\/\\/github.com\\/o\\/r\\/pull\\/3\""))
        XCTAssertTrue(s.contains("\"workspace\":\"new\""))
    }
}
