import XCTest
@testable import BoathouseKit

final class VoiceTests: XCTestCase {
    func testInfoDecodesServerShape() throws {
        let j = #"{"dictation":{"available":true},"transcriber":{"chosen":"openai","effective":"local","openaiReady":false},"local":{},"streaming":false,"language":"en","tts":{"engine":"openai","voices":["alloy","nova"]}}"#
        let info = try JSONDecoder().decode(VoiceInfo.self, from: Data(j.utf8))
        XCTAssertEqual(info.openaiVoices, ["alloy", "nova"])
        XCTAssertEqual(VoicePick.engine(info), "Whisper on your Mac")
        let local = try JSONDecoder().decode(VoiceInfo.self, from: Data(#"{"dictation":{"available":false},"transcriber":{},"tts":{"engine":"local","voices":[]}}"#.utf8))
        XCTAssertEqual(local.openaiVoices, [])
    }
    func testRoutePicksServerOnlyForOfferedVoices() {
        XCTAssertEqual(VoicePick.route(picked: "openai:nova", openaiVoices: ["nova"]), .server("nova"))
        XCTAssertEqual(VoicePick.route(picked: "openai:nova", openaiVoices: []), .device(nil))
        XCTAssertEqual(VoicePick.route(picked: "device:x.y", openaiVoices: []), .device("x.y"))
        XCTAssertEqual(VoicePick.route(picked: "device:", openaiVoices: []), .device(nil))
    }
}
