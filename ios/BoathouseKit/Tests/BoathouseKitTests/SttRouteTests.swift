import XCTest
@testable import BoathouseKit

final class SttRouteTests: XCTestCase {
    func testAppleIsTheDefaultAndLiveNeedsTheMacToSayReady() {
        func info(_ live: String?) -> VoiceInfo? {
            let l = live.map { #","live":\#($0)"# } ?? ""
            return try? JSONDecoder().decode(VoiceInfo.self, from: Data(#"{"dictation":{"available":true},"transcriber":{}\#(l)}"#.utf8))
        }
        XCTAssertEqual(SttRoute.choice(nil), .apple)
        XCTAssertEqual(SttRoute.choice(info(nil)), .apple)
        XCTAssertEqual(SttRoute.choice(info(#"{"enabled":true,"ready":false}"#)), .apple)
        XCTAssertEqual(SttRoute.choice(info(#"{"enabled":true,"ready":true}"#)), .live)
    }
    func testDefaultsToLiveWhenUp() {
        XCTAssertEqual(SttRoute.pick(.live, liveUp: true, appleUp: true), .live)
        XCTAssertEqual(SttRoute.pick(.live, liveUp: true, appleUp: false), .live)
    }
    func testFallsBackToAppleWhenLiveIsDown() {
        XCTAssertEqual(SttRoute.pick(.live, liveUp: false, appleUp: true), .apple)
    }
    func testReturnsToLiveNextTurnAfterRecovery() {
        let turns: [(Bool, Bool)] = [(false, true), (false, true), (true, true)]
        XCTAssertEqual(turns.map { SttRoute.pick(.live, liveUp: $0.0, appleUp: $0.1) }, [.apple, .apple, .live])
    }
    func testAppleChoiceAndItsFallback() {
        XCTAssertEqual(SttRoute.pick(.apple, liveUp: true, appleUp: true), .apple)
        XCTAssertEqual(SttRoute.pick(.apple, liveUp: true, appleUp: false), .live)
    }
    func testNilWhenNeitherIsUp() {
        XCTAssertNil(SttRoute.pick(.live, liveUp: false, appleUp: false))
        XCTAssertNil(SttRoute.pick(.apple, liveUp: false, appleUp: false))
    }
    func testRetryBacksOffAndCaps() {
        XCTAssertEqual([0, 1, 2, 10, 99].map(SttRoute.retryMs), [1000, 2000, 4000, 30000, 30000])
    }
    func testParsesServerMessages() {
        XCTAssertEqual(LiveSttMessage.parse(#"{"type":"ready"}"#), .ready)
        XCTAssertEqual(LiveSttMessage.parse(#"{"type":"delta","text":"hi "}"#), .delta("hi "))
        XCTAssertEqual(LiveSttMessage.parse(#"{"type":"final","text":" hi there "}"#), .final("hi there"))
        XCTAssertEqual(LiveSttMessage.parse(#"{"type":"turn_error"}"#), .turnError)
        XCTAssertEqual(LiveSttMessage.parse(#"{"type":"error","message":"x"}"#), .error("x"))
        XCTAssertNil(LiveSttMessage.parse("junk"))
    }
    func testSocketURLKeepsTokenOut() {
        let u = LiveTranscriber.url(base: URL(string: "https://mac.example:8443")!, agentId: "a 1")
        XCTAssertEqual(u?.absoluteString, "wss://mac.example:8443/api/voice/live/ws?agentId=a%201")
    }
}
