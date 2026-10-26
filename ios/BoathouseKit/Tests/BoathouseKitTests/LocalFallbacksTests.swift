import XCTest
@testable import BoathouseKit

final class LocalFallbacksTests: XCTestCase {
    func testNoKeyListsVoiceDictationSearch() {
        XCTAssertEqual(LocalFallback.list(openaiKey: false).map(\.feature), [.voice, .dictation, .search])
    }
    func testKeyClearsEverything() {
        XCTAssertTrue(LocalFallback.list(openaiKey: true).isEmpty)
    }
    func testSearchNeedsLocalEngineAndNoCloudKey() {
        XCTAssertEqual(LocalFallback.list(openaiKey: false, retrieval: "keyword").map(\.feature), [.voice, .dictation])
        XCTAssertEqual(LocalFallback.list(openaiKey: false, fireworksKey: true).map(\.feature), [.voice, .dictation])
    }
    func testUnknownUntilTheMacAnswers() {
        XCTAssertTrue(LocalFallback.list(for: nil).isEmpty)
    }
}
