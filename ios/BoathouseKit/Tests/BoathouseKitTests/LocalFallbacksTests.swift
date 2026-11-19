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
        XCTAssertEqual(LocalFallback.list(openaiKey: false, retrieval: "openai").map(\.feature), [.voice, .dictation, .search])
        XCTAssertEqual(LocalFallback.list(openaiKey: false, fireworksKey: true).map(\.feature), [.voice, .dictation])
    }
    func testQuickChecksOffUnlessLocalQuickModelReady() {
        func note(_ local: Bool) -> String? { LocalFallback.list(openaiKey: false, quickModel: "openai:gpt-6-luna", quickLocal: local).first { $0.feature == .quickChecks }?.note }
        XCTAssertTrue(note(false)!.contains("quick checks are off. Pick a local model under Quick checks to download one (about 2 GB)."))
        XCTAssertTrue(note(true)!.contains("run on a small local model"))
    }
    func testBackgroundJobsNeedARunningLocalRuntime() {
        func note(_ running: Bool) -> String? { LocalFallback.list(openaiKey: true, backgroundModel: "anthropic:claude-haiku-5-5", localRuntime: running).first { $0.feature == .background }?.note }
        XCTAssertTrue(note(false)!.contains("will not run until you add a key or start a local model runtime"))
        XCTAssertTrue(note(true)!.contains("run on a local model"))
    }
    func testUnknownUntilTheMacAnswers() {
        XCTAssertTrue(LocalFallback.list(for: nil).isEmpty)
    }
}
