import XCTest
@testable import TabsKit

final class TalkTests: XCTestCase {
    func testReplyAndRoute() {
        XCTAssertTrue(TalkAudio.privateRoute(["BluetoothHFP"]))
        XCTAssertTrue(TalkAudio.privateRoute(["Headphones"]))
        XCTAssertFalse(TalkAudio.privateRoute(["Speaker", "MicrophoneBuiltIn"]))
        XCTAssertFalse(TalkAudio.useSpeaker(privateRoute: true))
        XCTAssertTrue(TalkAudio.useSpeaker(privateRoute: false))
        XCTAssertEqual(TalkAudio.rate(wpm: 160), 0.5)
        XCTAssertEqual(TalkAudio.rate(wpm: 400), 0.65)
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

    private func run(_ s: TalkState, _ es: [TalkEvent]) -> (TalkState, [TalkAction]) {
        var s = s, acts: [TalkAction] = []
        for e in es { let r = TalkMachine.reduce(s, e); s = r.state; acts += r.actions }
        return (s, acts)
    }

    func testBargeInStopsSpeechAndInterruptsBusyBot() {
        let (s, a) = run(TalkState(now: 0), [.botBusy(true), .tts(true), .speechStart])
        XCTAssertEqual(a, [.stopSpeech, .interrupt])
        XCTAssertEqual(s.phase, .thinking)
        XCTAssertEqual(run(TalkState(now: 0), [.speechStart]).1, [])
    }

    func testUtteranceSendsAndThinks() {
        let (s, a) = run(TalkState(now: 0), [.utterance("  hi ")])
        XCTAssertEqual(a, [.send("hi")])
        XCTAssertEqual(s.phase, .thinking)
        XCTAssertEqual(run(TalkState(now: 0), [.utterance("  ")]).1, [])
    }

    func testApprovalPausesUntilResolved() {
        var (s, a) = run(TalkState(now: 0), [.botBusy(true), .approvalPending("x")])
        XCTAssertEqual(a, [.say("I need your OK on screen")])
        XCTAssertEqual(s.phase, .waiting)
        (s, a) = run(s, [.approvalPending("x"), .utterance("yes")])
        XCTAssertEqual(a, [])
        (s, _) = run(s, [.approvalResolved("x")])
        XCTAssertEqual(s.phase, .thinking)
    }

    func testIdleEndAfterFiveMinutes() {
        XCTAssertEqual(run(TalkState(now: 0), [.tick(299)]).1, [])
        let (s, a) = run(TalkState(now: 0), [.tick(300)])
        XCTAssertEqual(a, [.say("Ending our call"), .end])
        XCTAssertEqual(s.phase, .ending)
        XCTAssertEqual(run(s, [.utterance("hi")]).1, [])
        XCTAssertEqual(run(TalkState(now: 0), [.botBusy(true), .tick(900)]).1, [])
    }

    func testPillLabel() {
        XCTAssertEqual(TalkMachine.pill(bot: "Pebble", seconds: 192), "Talking with Pebble · 03:12")
        XCTAssertEqual(TalkMachine.elapsed(3723), "1:02:03")
    }

    func testWaveSource() {
        XCTAssertEqual(TalkWave.source(mic: 0.5, out: 0.5), .agent)
        XCTAssertEqual(TalkWave.source(mic: 0.5, out: 0.01), .user)
        XCTAssertEqual(TalkWave.source(mic: 0.02, out: 0.02), .idle)
        XCTAssertEqual(TalkWave.bar(0.5), 1)
        XCTAssertEqual(TalkWave.bar(0.05), 0.4, accuracy: 1e-9)
    }
}

final class GoodbyeTests: XCTestCase {
    func testExactPartingLinesOnly() {
        XCTAssertTrue(TalkReply.isGoodbye("Goodbye!"))
        XCTAssertTrue(TalkReply.isGoodbye("  that's all. "))
        XCTAssertFalse(TalkReply.isGoodbye("bye the way, what's next"))
        XCTAssertFalse(TalkReply.isGoodbye(""))
    }
}

final class OnlyReactedTests: XCTestCase {
    func testNewestOwnerMessageWithABotReaction() {
        let said = { (id: String, seq: Int, by: String?) in
            Entry(seq: seq, entryId: id, agentId: "a", body: .userMessage(UserMessageBody(text: "thanks", initiator: "user", reactions: by.map { [Reaction(emoji: "👍", by: $0)] })))
        }
        let reply = Entry(seq: 2, entryId: "r", agentId: "a", body: .assistantText(AssistantTextBody(text: "Hello.")))
        XCTAssertTrue(TalkReply.onlyReacted([reply, said("m", 3, "bot")]))
        XCTAssertFalse(TalkReply.onlyReacted([said("m", 1, "bot"), reply, said("n", 3, nil)]))
        XCTAssertFalse(TalkReply.onlyReacted([said("m", 1, "owner")]))
        XCTAssertFalse(TalkReply.onlyReacted([]))
    }
}
