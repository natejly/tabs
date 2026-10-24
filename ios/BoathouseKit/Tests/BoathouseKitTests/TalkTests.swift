import XCTest
@testable import BoathouseKit

final class TalkTests: XCTestCase {
    func testPcmRoundTripAndWire() {
        let b64 = TalkPCM.encode([0, 1, -1])
        let back = TalkPCM.decode(b64)
        XCTAssertEqual(back[0], 0, accuracy: 0.001)
        XCTAssertEqual(back[1], 1, accuracy: 0.001)
        XCTAssertEqual(back[2], -1, accuracy: 0.001)
        XCTAssertEqual(TalkSignal.speechStarted, TalkWire.parse(#"{"type":"input_audio_buffer.speech_started"}"#))
        XCTAssertEqual(TalkWire.parse(#"{"type":"conversation.item.input_audio_transcription.completed","transcript":" hi "}"#), .transcript("hi"))
        XCTAssertEqual(TalkWire.parse(#"{"type":"response.output_audio.delta","delta":"QQ=="}"#), .audio("QQ=="))
        XCTAssertEqual(TalkWire.parse(#"{"type":"error","error":{"code":"response_cancel_not_active"}}"#), .other)
        let spoken = TalkWire.speak(#"say "hi""#)
        let obj = try! JSONSerialization.jsonObject(with: Data(spoken.utf8)) as! [String: Any]
        XCTAssertEqual(obj["type"] as? String, "response.create")
        XCTAssertFalse(spoken.contains("sk-"))
        XCTAssertTrue(TalkBarge.cut(playing: true, botBusy: false, event: .speechStarted))
        XCTAssertFalse(TalkBarge.cut(playing: false, botBusy: false, event: .speechStarted))
        XCTAssertTrue(TalkBarge.cut(playing: false, botBusy: true, event: .speechStarted))
    }

    func testReplyAndRoute() {
        XCTAssertEqual(TalkVoice.realtime("openai:coral"), "coral")
        XCTAssertEqual(TalkVoice.realtime("device:Samantha"), "alloy")
        XCTAssertTrue(TalkAudio.bluetooth(["BluetoothHFP"]))
        XCTAssertFalse(TalkAudio.useSpeaker(bluetooth: true))
        XCTAssertTrue(TalkAudio.useSpeaker(bluetooth: false))
        let items = [
            TalkReplyItem(id: "old", text: "earlier", streaming: false, proactive: false),
            TalkReplyItem(id: "new", text: "Hello **there**", streaming: false, proactive: false),
        ]
        XCTAssertEqual(TalkReply.next(items, baseline: ["old"], already: nil), "Hello there")
        XCTAssertNil(TalkReply.next(items, baseline: ["old"], already: "Hello there"))
        XCTAssertNil(TalkReply.next([TalkReplyItem(id: "n", text: "wait", streaming: true, proactive: false)], baseline: [], already: nil))
        XCTAssertNil(TalkReply.next([TalkReplyItem(id: "p", text: "routine", streaming: false, proactive: true)], baseline: [], already: nil))
        XCTAssertEqual(TalkReply.plain("See [docs](https://x.test/a) and ```code```"), "See docs and there's a code block in the chat.")
    }
}
