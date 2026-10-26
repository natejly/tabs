import XCTest
@testable import BoathouseKit

/// Same token clock for the old path (speak once the turn is folded) and the streamed path.
enum SpeechFixture {
    static let synthMs = 140
    static let wpm = 160
    /// A reply that arrives clause by clause. Times are ms from the first token.
    static let tokens: [(Int, String)] = [
        (0, "Well "),
        (40, "I "),
        (80, "think, "),
        (160, "that "),
        (200, "works "),
        (240, "fine "),
        (280, "for "),
        (320, "me "),
        (360, "and "),
        (400, "the "),
        (440, "team. "),
        (560, "See "),
        (600, "you "),
        (640, "tomorrow."),
    ]
    static var timed: [SpeechTiming.Token] { tokens.map { SpeechTiming.Token(atMs: $0.0, text: $0.1) } }
}

/// What the overlay did before streaming: ignore deltas, speak once `voiceTurn` returns.
/// The stub synthesizer's first PCM byte is `synthMs` after that single `speak` call.
enum OldSpeakHarness {
    static func firstAudioMs(tokens: [(Int, String)] = SpeechFixture.tokens, synthMs: Int = SpeechFixture.synthMs) throws -> Int {
        let lines = tokens.map { VoiceTurnLine.delta($0.1) } + [.done(said: nil, handoff: false, end: false)]
        let said = TalkReply.plain(try VoiceTurnResult.fold(lines).said)
        precondition(!said.isEmpty)
        let doneAt = tokens.map(\.0).max() ?? 0
        var first: Int?
        StubSynth(latencyMs: synthMs).speak(text: said, at: doneAt) { audioAt, _ in first = audioAt }
        return first!
    }
}

struct StubSynth {
    var latencyMs: Int
    func speak(text: String, at requestMs: Int, onFirstByte: (Int, String) -> Void) {
        guard !text.isEmpty else { return }
        onFirstByte(requestMs + latencyMs, text)
    }
}

final class SpeechStreamTests: XCTestCase {
    func testTimeToFirstAudio() throws {
        let before = try OldSpeakHarness.firstAudioMs()
        let buffered = SpeechTiming.buffered(tokens: SpeechFixture.timed, synthMs: SpeechFixture.synthMs, wpm: SpeechFixture.wpm)
        let after = SpeechTiming.streamed(tokens: SpeechFixture.timed, synthMs: SpeechFixture.synthMs, wpm: SpeechFixture.wpm)
        print("TTFA before \(before) ms")
        print("TTFA after \(after.firstAudioMs) ms")
        XCTAssertEqual(before, 780)
        XCTAssertEqual(buffered.firstAudioMs, before)
        // "think, " (80 ms) closes the first clause now that trailing whitespace reaches the chunker: 80 + 140 synth.
        XCTAssertEqual(after.firstAudioMs, 220)
        XCTAssertEqual(after.gapMs, 0)
        XCTAssertGreaterThanOrEqual(after.wpm, 150)
        XCTAssertLessThanOrEqual(after.wpm, 170)
        XCTAssertGreaterThan(after.spoken.count, 1)
        let full = buffered.spoken[0]
        XCTAssertFalse(after.spoken.contains(full), "the finished reply must not be spoken again")
        XCTAssertEqual(after.spoken.joined(separator: " "), full)
    }

    func testChunkerMatchesDesktop() {
        XCTAssertEqual(chunkSentences("Dr. Smith pays 3.5 dollars, e.g. today. See https://a.com/x.html for more. Bye now!"),
                       ["Dr. Smith pays 3.5 dollars,", "e.g. today. See https://a.com/x.html for more.", "Bye now!"])
        let c = SentenceChunker()
        XCTAssertEqual(c.push("Sure thing, boss. "), ["Sure thing, boss."])
        XCTAssertEqual(c.push("Ok. Yes. "), [])
        XCTAssertEqual(c.push("Now the longer sentence goes here. "), ["Ok. Yes. Now the longer sentence goes here."])
        XCTAssertEqual(c.flush(), [])

        let stream = SentenceChunker()
        var out: [String] = []
        var rest = "Hello there, my friend. This is the tail"
        while !rest.isEmpty {
            let n = min(3, rest.count)
            let i = rest.index(rest.startIndex, offsetBy: n)
            out += stream.push(String(rest[..<i]))
            rest = String(rest[i...])
        }
        XCTAssertEqual(out, ["Hello there, my friend."])
        XCTAssertEqual(stream.flush(), ["This is the tail"])

        let fence = SentenceChunker()
        var fenced: [String] = []
        for d in ["Here you go. ", "``", "`js\nconst a = 1. b\n``", "`\nThat is all, thanks. "] { fenced += fence.push(d) }
        fenced += fence.flush()
        XCTAssertEqual(fenced, ["Here you go.", Spoken.code, "That is all, thanks."])

        XCTAssertEqual(chunkSentences("# Title here for you\nBody text of reasonable size"), ["# Title here for you", "Body text of reasonable size"])
        XCTAssertEqual(chunkSentences("**Hello there, friend.** Next: `x`.", clean: { $0.replacingOccurrences(of: "[*`]", with: "", options: .regularExpression) }),
                       ["Hello there, friend.", "Next: x."])
        XCTAssertEqual(chunkSentences("Real words here, ok. ```\ncode\n```", clean: { $0.replacingOccurrences(of: "code", with: "") }),
                       ["Real words here,", "ok.", Spoken.code])

        let eager = SentenceChunker()
        XCTAssertEqual(eager.push("Well I think, that works fine for me and the"), ["Well I think,"])
        XCTAssertEqual(eager.push(" team. "), ["that works fine for me and the team."])
        let forced = SentenceChunker()
        XCTAssertEqual(forced.push("one two three four five six seven eig"), [])
        XCTAssertEqual(forced.push("ht nine ten"), ["one two three four five six seven eight"])
        XCTAssertEqual(chunkSentences("Yes, that is right."), ["Yes, that is right."])
    }

    func testSpeakableAndSpeed() {
        let s = Spoken.toSpeakable("# Title\n\nSee [the docs](https://x.io/a) or https://y.io now.\n\n```ts\nconst a = 1\n```\n\n- apples\n- bananas\n\n> a quote\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![pic](p.png) **Bold** and `code` \u{1F389} done")
        XCTAssertEqual(s, "Title. See the docs or link now. \(Spoken.code) apples and bananas. a quote. Bold and code done")
        XCTAssertEqual(Spoken.toSpeakable("1. red\n2. green\n3. blue"), "red, green, and blue.")
        XCTAssertEqual(Spoken.toSpeakable("use snake_case and *not* this"), "use snake_case and not this")
        XCTAssertLessThanOrEqual(Spoken.takeSpoken(String(repeating: "word ", count: 400)).split { $0.isWhitespace }.count, 160)
        XCTAssertEqual(Spoken.openAISpeed(wpm: 160), 1.103, accuracy: 0.0001)
        XCTAssertEqual(TalkAudio.rate(wpm: 160), 0.5)
    }

    func testFinishDoesNotRepeat() {
        let feed = SpokenFeed()
        var chunks: [String] = []
        for t in SpeechFixture.tokens { chunks += feed.push(t.1) }
        let fin = feed.finish()
        chunks += fin.chunks
        XCTAssertEqual(chunks.joined(separator: " "), fin.line)
        XCTAssertGreaterThan(chunks.count, 1)
        XCTAssertEqual(feed.finish().chunks, [])
        feed.cancel()
        XCTAssertEqual(feed.push("more words here, still going on"), [])
    }

    func testWavStartsBeforeTheFileEnds() {
        let wav = Wav.tiny(samples: 8, rate: 16000)
        var bytes = [UInt8](wav)
        bytes[44] = 0xff; bytes[45] = 0x7f
        let data = Data(bytes)
        let r = WavReader()
        XCTAssertNil(r.push(data.prefix(20)))
        let pcm = r.push(data.dropFirst(20))
        XCTAssertEqual(r.rate, 16000)
        XCTAssertEqual(pcm?.count, 8)
        XCTAssertEqual(pcm?.first, 32767)
    }

    func testPacePrefetchHasNoGap() {
        let paced = SpeechPace.pace([PaceChunk(at: 40, words: 4), PaceChunk(at: 120, words: 12)], wpm: 160, synthMs: 140, prefetch: true)
        XCTAssertEqual(paced.gapMs, 0)
        XCTAssertLessThan(paced.firstTokenToAudio, 500)
        XCTAssertGreaterThanOrEqual(paced.wpm, 150)
        XCTAssertLessThanOrEqual(paced.wpm, 170)
        XCTAssertGreaterThan(SpeechPace.pace([PaceChunk(at: 40, words: 4), PaceChunk(at: 120, words: 12)], wpm: 200, synthMs: 140, prefetch: false).gapMs, 0)
    }
}

@MainActor
final class SpeechQueueTests: XCTestCase {
    func testQueueOrderPrefetchAndStop() async {
        var log: [String] = []
        var gates: [String: CheckedContinuation<Void, Never>] = [:]
        let q = SpeechQueue(
            speak: { t, sig in
                log.append("speak \(t)")
                await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                    gates[t] = c
                    sig.onCancel {
                        if let g = gates.removeValue(forKey: t) { g.resume() }
                    }
                }
            },
            prefetch: { t, _ in log.append("pre \(t)") },
            onState: { log.append($0 ? "on" : "off") }
        )
        q.enqueue("a"); q.enqueue("b"); q.enqueue("c")
        await until { log.contains("pre b") }
        XCTAssertEqual(log, ["on", "speak a", "pre b"])
        gates.removeValue(forKey: "a")?.resume()
        await until { log.contains("pre c") }
        XCTAssertEqual(Array(log.dropFirst(3)), ["speak b", "pre c"])
        gates.removeValue(forKey: "b")?.resume()
        await until { log.contains("speak c") }
        gates.removeValue(forKey: "c")?.resume()
        await q.idle()
        XCTAssertEqual(log.last, "off")
        XCTAssertFalse(q.speaking)

        var spoken: [String] = []
        var aborted = false
        let stopQ = SpeechQueue(speak: { t, sig in
            spoken.append(t)
            await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                sig.onCancel { aborted = true; c.resume() }
            }
        })
        stopQ.enqueue("a"); stopQ.enqueue("b")
        await until { spoken == ["a"] }
        stopQ.stop()
        await stopQ.idle()
        XCTAssertTrue(aborted)
        XCTAssertEqual(spoken, ["a"])
        stopQ.enqueue("c")
        await until { spoken == ["a", "c"] }
    }

    func testQueueStripsMarkdownAndContinuesAfterError() async {
        var spoken: [String] = []
        let q = SpeechQueue(speak: { t, _ in spoken.append(t) })
        q.enqueue("**Hello** there")
        await q.idle()
        XCTAssertEqual(spoken, ["Hello there"])

        var errs: [String] = []
        let bad = SpeechQueue(
            speak: { t, _ in
                spoken.append(t)
                if t == "a" { throw TestErr.boom }
            },
            onError: { e, t in errs.append("\(t):\((e as? TestErr) == .boom ? "boom" : "other")") }
        )
        spoken.removeAll()
        bad.enqueue("a"); bad.enqueue("b")
        await bad.idle()
        XCTAssertEqual(spoken, ["a", "b"])
        XCTAssertEqual(errs, ["a:boom"])
    }

    private func until(_ pred: () -> Bool) async {
        for _ in 0..<100 {
            if pred() { return }
            await Task.yield()
        }
    }
}

private enum TestErr: Error, Equatable { case boom }
