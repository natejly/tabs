import Foundation

/// Desktop `lib/talk/chunk.ts`, `queue.ts`, `pace.ts`, and `prose.ts` takeSpoken, for the call overlay.
public enum Spoken {
    public static let code = "there's a code block in the chat."
    public static let sentences = 8
    public static let words = 160
    /// OpenAI `speed` for a words-per-minute setting. 1.0 is slower than conversation; 160 wpm is about 1.103.
    public static func openAISpeed(wpm: Int) -> Double {
        min(4, max(0.25, (Double(wpm) / 145 * 1000).rounded() / 1000))
    }

    public static func takeSpoken(_ text: String) -> String {
        let clean = toSpeakable(text)
        if clean.isEmpty { return "" }
        let parts = splitAfterPunctuation(clean)
        var out = ""
        for part in parts {
            if part.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            let next = out.isEmpty ? part : "\(out) \(part)"
            let ws = next.split { $0.isWhitespace }
            if ws.count > words {
                let cut = ws.prefix(words).joined(separator: " ")
                return cut.last.map { ".!?".contains($0) } == true ? cut : "\(cut)."
            }
            out = next
            if splitAfterPunctuation(out).count >= sentences { break }
        }
        return out
    }

    /// Markdown stripped so a chunk can be read aloud. A second pass is idempotent on plain speech.
    public static func toSpeakable(_ text: String) -> String {
        var s = text.replacingOccurrences(of: "\r\n", with: "\n")
        s = replace(s, "```[\\s\\S]*?```", "\n\(code)\n")
        s = replace(s, "```[\\s\\S]*$", "\n\(code)\n")
        s = replace(s, "!\\[[^\\]]*\\]\\([^)]*\\)", " ")
        s = replace(s, "\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
        s = replace(s, "\\[([^\\]]+)\\]", "$1")
        s = replace(s, "^\\s*([-*_])\\1{2,}\\s*$", "", .anchorsMatchLines)
        s = replace(s, "^\\s*\\|.*$", "", .anchorsMatchLines)
        s = replace(s, "^\\s{0,3}#{1,6}\\s+(.*)$", "$1.", .anchorsMatchLines)
        s = replace(s, "^\\s{0,3}>\\s?(.*)$", "$1.", .anchorsMatchLines)
        let lines = s.components(separatedBy: "\n")
        var out: [String] = []
        var items: [String] = []
        func flush() {
            if !items.isEmpty { out.append(joinList(items)); items = [] }
        }
        for line in lines {
            if let item = listItem(line) { items.append(item) }
            else { flush(); out.append(line) }
        }
        flush()
        s = out.joined(separator: "\n")
        s = replace(s, "`([^`]*)`", "$1")
        s = replace(s, "~~([^~]*)~~", "$1")
        s = replace(s, "\\*\\*([^*]*)\\*\\*", "$1")
        s = replace(s, "__([^_]*)__", "$1")
        s = replace(s, "(^|[\\s(])\\*([^*\\n]+)\\*(?=[\\s).,!?]|$)", "$1$2")
        s = replace(s, "(^|[\\s(])_([^_\\n]+)_(?=[\\s).,!?]|$)", "$1$2")
        s = replace(s, "https?://\\S+", "link")
        s = stripPictographs(s)
        s = replace(s, "[*#`~|]", "")
        s = replace(s, "(^|[^\\w])_|_(?=[^\\w]|$)", "$1")
        return s.split { $0.isWhitespace }.joined(separator: " ")
    }

    /// Per-chunk cleaner the desktop speech queue uses: speakable, and a runaway chunk points at the chat.
    public static func clean(_ text: String) -> String {
        let s = toSpeakable(text)
        let max = 1200
        guard s.count > max else { return s }
        let head = String(s.prefix(max))
        let ns = head as NSString
        var cut = -1
        if let re = try? NSRegularExpression(pattern: "[.!?]") {
            for m in re.matches(in: head, range: NSRange(location: 0, length: ns.length)) {
                let after = m.range.location + m.range.length
                if after >= ns.length || isSpace(ns.substring(with: NSRange(location: after, length: 1))) { cut = after }
            }
        }
        if cut < 0 {
            let sp = ns.range(of: " ", options: .backwards).location
            cut = sp == NSNotFound || sp == 0 ? max : sp
        }
        return "\(ns.substring(to: cut)) and more in the chat"
    }

    private static func listItem(_ line: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: "^\\s*(?:[-*+]|\\d+[.)])\\s+(.*)$"),
              let m = re.firstMatch(in: line, range: NSRange(location: 0, length: (line as NSString).length)),
              m.numberOfRanges > 1 else { return nil }
        return (line as NSString).substring(with: m.range(at: 1))
    }

    private static func joinList(_ items: [String]) -> String {
        let parts = items.map { $0.split { $0.isWhitespace }.joined(separator: " ") }.filter { !$0.isEmpty }
        if parts.isEmpty { return "" }
        let short = parts.allSatisfy { $0.rangeOfCharacter(from: CharacterSet(charactersIn: ".!?")) == nil && $0.split { $0.isWhitespace }.count <= 12 }
        if !short { return parts.map(sentence).joined(separator: " ") }
        if parts.count == 1 { return sentence(parts[0]) }
        if parts.count == 2 { return sentence("\(parts[0]) and \(parts[1])") }
        return sentence("\(parts.dropLast().joined(separator: ", ")), and \(parts.last!)")
    }

    private static func sentence(_ raw: String) -> String {
        let t = raw.split { $0.isWhitespace }.joined(separator: " ")
        if t.isEmpty { return "" }
        return t.last.map { ".!?".contains($0) } == true ? t : "\(t)."
    }

    private static func splitAfterPunctuation(_ s: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: "(?<=[.!?])\\s+") else { return [s] }
        let ns = s as NSString
        var parts: [String] = []
        var last = 0
        for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            if m.range.location > last { parts.append(ns.substring(with: NSRange(location: last, length: m.range.location - last))) }
            last = m.range.location + m.range.length
        }
        if last < ns.length { parts.append(ns.substring(from: last)) }
        return parts.isEmpty ? [s] : parts
    }

    private static func replace(_ s: String, _ pattern: String, _ template: String, _ options: NSRegularExpression.Options = []) -> String {
        guard let re = try? NSRegularExpression(pattern: pattern, options: options) else { return s }
        return re.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: template)
    }

    /// Emoji and joiners. `#` and digits stay; they are "emoji" only as keycaps.
    private static func stripPictographs(_ s: String) -> String {
        String(s.unicodeScalars.filter { sc in
            if sc == "\u{200D}" || sc == "\u{FE0F}" { return false }
            if sc.properties.isEmojiPresentation { return false }
            if sc.properties.isEmoji && sc.value > 0xFF { return false }
            return true
        })
    }

    private static func isSpace(_ s: String) -> Bool { s.range(of: "\\s", options: .regularExpression) != nil }
}

// MARK: - Sentence chunker (desktop createSentenceChunker)

public final class SentenceChunker: @unchecked Sendable {
    private let minChars: Int
    private let maxChars: Int
    private let clean: ((String) -> String)?
    private var buf = ""
    private var inFence = false
    private var acc = ""
    private var first = true
    fileprivate static let abbrev: Set<String> = ["mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e", "a.m", "p.m", "inc", "no"]

    public init(minChars: Int = 24, maxChars: Int = 280, clean: ((String) -> String)? = nil) {
        self.minChars = minChars
        self.maxChars = maxChars
        self.clean = clean
    }

    public func push(_ delta: String) -> [String] {
        var out: [String] = []
        buf += delta
        drain(&out, final: false)
        return out
    }

    public func flush() -> [String] {
        var out: [String] = []
        drain(&out, final: true)
        inFence = false
        first = true
        return out
    }

    private func emit(_ out: inout [String], _ text: String) {
        let t = (clean?(text) ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty { out.append(t); first = false }
    }

    private func flushAcc(_ out: inout [String]) {
        let a = acc.trimmingCharacters(in: .whitespacesAndNewlines)
        acc = ""
        if !a.isEmpty { for p in splitLong(a, maxChars) { emit(&out, p) } }
    }

    private func addSentence(_ out: inout [String], _ raw: String) {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return }
        if !acc.isEmpty, acc.count + 1 + s.count > maxChars { flushAcc(&out) }
        acc = acc.isEmpty ? s : "\(acc) \(s)"
        if acc.count >= (first ? 12 : minChars) { flushAcc(&out) }
    }

    private func drain(_ out: inout [String], final: Bool) {
        while true {
            if inFence {
                let k = idx(buf, "```")
                if k < 0 { buf = final ? "" : String((buf as NSString).substring(from: max(0, (buf as NSString).length - 2))); return }
                buf = slice(buf, k + 3)
                inFence = false
                let nl = idx(buf, "\n")
                if nl >= 0, slice(buf, 0, nl).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { buf = slice(buf, nl + 1) }
                continue
            }
            let k = idx(buf, "```")
            var text = k >= 0 ? slice(buf, 0, k) : buf
            var held = ""
            if k < 0, !final, let m = matchEnd(text, "`{1,2}$") {
                held = m
                text = slice(text, 0, (text as NSString).length - (m as NSString).length)
            }
            var rest = text
            while let b = boundary(rest, final: final && k < 0), b >= 0 {
                let sent = slice(rest, 0, b)
                let c = first ? clauseCut(sent, force: false) : -1
                if c > 0, c < (sent as NSString).length {
                    addSentence(&out, slice(sent, 0, c))
                    addSentence(&out, slice(sent, c))
                } else { addSentence(&out, sent) }
                rest = slice(rest, b)
            }
            while first, acc.isEmpty, let c = Optional(clauseCut(rest)), c >= 0 {
                addSentence(&out, slice(rest, 0, c))
                rest = slice(rest, c)
            }
            if k >= 0 {
                addSentence(&out, rest)
                flushAcc(&out)
                out.append(Spoken.code)
                first = false
                buf = slice(buf, k + 3)
                inFence = true
                continue
            }
            buf = rest + held
            if final { addSentence(&out, buf); buf = ""; flushAcc(&out) }
            return
        }
    }
}

public func chunkSentences(_ text: String, minChars: Int = 24, maxChars: Int = 280, clean: ((String) -> String)? = nil) -> [String] {
    let c = SentenceChunker(minChars: minChars, maxChars: maxChars, clean: clean)
    return c.push(text) + c.flush()
}

private let firstClauseWords = 3
private let firstForceWords = 8

private func clauseCut(_ s: String, force: Bool = true) -> Int {
    let n = s as NSString
    var i = 0
    while i < n.length {
        let c = n.substring(with: NSRange(location: i, length: 1))
        let next = i + 1 < n.length ? n.substring(with: NSRange(location: i + 1, length: 1)) : ""
        if ",;:".contains(c), next.range(of: "\\s", options: .regularExpression) != nil, wordCount(n.substring(to: i)) >= firstClauseWords {
            return i + 1
        }
        i += 1
    }
    if !force { return -1 }
    guard let re = try? NSRegularExpression(pattern: "\\S+\\s") else { return -1 }
    let matches = re.matches(in: s, range: NSRange(location: 0, length: n.length))
    if matches.count >= firstForceWords {
        let m = matches[firstForceWords - 1].range
        return m.location + m.length
    }
    return -1
}

private func wordCount(_ t: String) -> Int {
    guard let re = try? NSRegularExpression(pattern: "\\S+") else { return 0 }
    return re.numberOfMatches(in: t, range: NSRange(location: 0, length: (t as NSString).length))
}

private func boundary(_ s: String, final: Bool) -> Int? {
    let n = s as NSString
    var i = 0
    while i < n.length {
        let c = n.substring(with: NSRange(location: i, length: 1))
        if c == "\n" { return i + 1 }
        if c != ".", c != "!", c != "?" { i += 1; continue }
        var j = i + 1
        while j < n.length, "\"')]*_".contains(n.substring(with: NSRange(location: j, length: 1))) { j += 1 }
        if j >= n.length { return final ? j : nil }
        if n.substring(with: NSRange(location: j, length: 1)).range(of: "\\s", options: .regularExpression) == nil {
            i = j
            continue
        }
        if c == "." {
            let head = n.substring(to: i + 1)
            let word = matchGroup(head, "(\\S+)\\.$")?.lowercased().replacingOccurrences(of: "^[(\"\'*_]+", with: "", options: .regularExpression) ?? ""
            if SentenceChunker.abbrev.contains(word) { i = j; continue }
        }
        return j
    }
    return nil
}

private func splitLong(_ s: String, _ max: Int) -> [String] {
    var s = s
    var out: [String] = []
    while (s as NSString).length > max {
        let head = slice(s, 0, max)
        var cut = maxOf(idx(head, ",", last: true), idx(head, ";", last: true), idx(head, ":", last: true))
        if cut < max / 2 { cut = idx(head, " ", last: true) }
        if cut < 1 { cut = max - 1 }
        out.append(slice(s, 0, cut + 1).trimmingCharacters(in: .whitespacesAndNewlines))
        s = slice(s, cut + 1).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    if !s.isEmpty { out.append(s) }
    return out
}

private func idx(_ s: String, _ needle: String, last: Bool = false) -> Int {
    let n = s as NSString
    let r = n.range(of: needle, options: last ? .backwards : [])
    return r.location == NSNotFound ? -1 : r.location
}

private func slice(_ s: String, _ start: Int, _ end: Int? = nil) -> String {
    let n = s as NSString
    let a = max(0, min(start, n.length))
    let b = min(n.length, max(a, end ?? n.length))
    return n.substring(with: NSRange(location: a, length: b - a))
}

private func matchEnd(_ s: String, _ pattern: String) -> String? {
    guard let re = try? NSRegularExpression(pattern: pattern),
          let m = re.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) else { return nil }
    return (s as NSString).substring(with: m.range)
}

private func matchGroup(_ s: String, _ pattern: String) -> String? {
    guard let re = try? NSRegularExpression(pattern: pattern),
          let m = re.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)),
          m.numberOfRanges > 1 else { return nil }
    return (s as NSString).substring(with: m.range(at: 1))
}

private func maxOf(_ a: Int, _ b: Int, _ c: Int) -> Int { max(a, max(b, c)) }

// MARK: - One reply: deltas in, chunks out, never the finished text again

public struct SpokenTail: Equatable, Sendable {
    public var chunks: [String]
    public var line: String
}

/// Desktop `speakDelta`: cap with takeSpoken, chunk, and on finish only flush the tail.
public final class SpokenFeed: @unchecked Sendable {
    private let lock = NSLock()
    private let chunker: SentenceChunker
    private var raw = ""
    private var sent = ""
    private var spoken = ""
    private var muted = false

    public init() { chunker = SentenceChunker(clean: Spoken.clean) }

    public func push(_ delta: String) -> [String] {
        lock.lock(); defer { lock.unlock() }
        if muted { return [] }
        raw += delta
        let allow = Spoken.takeSpoken(raw)
        var extra = allow.hasPrefix(sent) ? String(allow.dropFirst(sent.count)) : ""
        // takeSpoken collapses trailing whitespace; keep it so "Sure, checking that. " closes now, not on the next token.
        if !extra.isEmpty, raw.last?.isWhitespace == true { extra += " " }
        sent = allow
        return absorb(chunker.push(extra))
    }

    /// Tail still in the chunker. Does not include chunks already returned from `push`.
    public func finish() -> SpokenTail {
        lock.lock(); defer { lock.unlock() }
        if muted {
            _ = chunker.flush()
            raw = ""; sent = ""; spoken = ""; muted = false
            return SpokenTail(chunks: [], line: "")
        }
        let chunks = absorb(chunker.flush())
        let line = spoken
        raw = ""; sent = ""; spoken = ""
        return SpokenTail(chunks: chunks, line: line)
    }

    public func cancel() {
        lock.lock(); defer { lock.unlock() }
        muted = true
        _ = chunker.flush()
        raw = ""; sent = ""; spoken = ""
    }

    private func absorb(_ parts: [String]) -> [String] {
        for s in parts { spoken += (spoken.isEmpty ? "" : " ") + s }
        return parts
    }
}

// MARK: - Gapless queue (desktop createSpeechQueue)

public final class SpeechCancel: @unchecked Sendable {
    private let lock = NSLock()
    private var flag = false
    private var handlers: [() -> Void] = []
    public var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return flag }
    public func cancel() {
        lock.lock()
        if flag { lock.unlock(); return }
        flag = true
        let hs = handlers
        handlers.removeAll()
        lock.unlock()
        hs.forEach { $0() }
    }
    public func onCancel(_ f: @escaping () -> Void) {
        lock.lock()
        if flag { lock.unlock(); f(); return }
        handlers.append(f)
        lock.unlock()
    }
}

@MainActor
public final class SpeechQueue {
    private struct Item { var text: String; var pre: Bool }
    private var pending: [Item] = []
    private var running = false
    private var cancel = SpeechCancel()
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private let speak: (String, SpeechCancel) async throws -> Void
    private let prefetch: ((String, SpeechCancel) async -> Void)?
    private let onState: ((Bool) -> Void)?
    private let onError: ((Error, String) -> Void)?

    public init(
        speak: @escaping (String, SpeechCancel) async throws -> Void,
        prefetch: ((String, SpeechCancel) async -> Void)? = nil,
        onState: ((Bool) -> Void)? = nil,
        onError: ((Error, String) -> Void)? = nil
    ) {
        self.speak = speak
        self.prefetch = prefetch
        self.onState = onState
        self.onError = onError
    }

    public func enqueue(_ text: String) {
        let spoken = Spoken.toSpeakable(text)
        guard !spoken.isEmpty else { return }
        pending.append(Item(text: spoken, pre: false))
        if running {
            if pending.count == 1 { prefetchNext() }
            return
        }
        running = true
        onState?(true)
        Task { await run() }
    }

    /// Barge-in: drop everything still queued and abort the utterance in flight.
    public func stop() {
        pending.removeAll()
        cancel.cancel()
        cancel = SpeechCancel()
    }

    public var speaking: Bool { running }

    public func idle() async {
        if !running { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    private func prefetchNext() {
        guard prefetch != nil, !pending.isEmpty, !pending[0].pre else { return }
        pending[0].pre = true
        let text = pending[0].text
        let c = cancel
        Task { await prefetch?(text, c) }
    }

    private func run() async {
        while !pending.isEmpty {
            let it = pending.removeFirst()
            let c = cancel
            prefetchNext()
            do { try await speak(it.text, c) } catch { if !c.cancelled { onError?(error, it.text) } }
        }
        running = false
        onState?(false)
        let ws = waiters
        waiters.removeAll()
        ws.forEach { $0.resume() }
    }
}

// MARK: - Pace (desktop paceChunks)

public struct PaceChunk: Equatable, Sendable {
    public var at: Int
    public var words: Int
    public init(at: Int, words: Int) { self.at = at; self.words = words }
}

public enum SpeechPace {
    public struct Result: Equatable, Sendable {
        public var firstTokenToAudio: Int
        public var gapMs: Int
        public var wpm: Double
        public var words: Int
    }

    public static func pace(_ chunks: [PaceChunk], wpm: Int, synthMs: Int, prefetch: Bool) -> Result {
        var end = 0.0
        var first = 0.0
        var gap = 0.0
        var words = 0
        for i in chunks.indices {
            let ch = chunks[i]
            let ready = Double((prefetch || i == 0 ? ch.at : Int(end)) + synthMs)
            let start = i == 0 ? ready : max(ready, end)
            if i == 0 { first = start } else { gap += start - end }
            end = start + (Double(ch.words) / Double(max(wpm, 1))) * 60_000
            words += ch.words
        }
        let span = max(1, end - first)
        return Result(firstTokenToAudio: Int(first), gapMs: Int(gap), wpm: Double(words) / (span / 60_000), words: words)
    }
}

public enum SpeechTiming {
    public struct Token: Equatable, Sendable {
        public var atMs: Int
        public var text: String
        public init(atMs: Int, text: String) { self.atMs = atMs; self.text = text }
    }
    public struct Result: Equatable, Sendable {
        public var firstAudioMs: Int
        public var gapMs: Int
        public var wpm: Double
        public var spoken: [String]
    }

    /// Old overlay: one speak() after the turn is folded. Stub synth latency is added once, at the end.
    public static func buffered(tokens: [Token], synthMs: Int, wpm: Int = 160) -> Result {
        let lines = tokens.map { VoiceTurnLine.delta($0.text) } + [.done(said: nil, handoff: false, end: false)]
        let said = (try? VoiceTurnResult.fold(lines).said).map(TalkReply.plain) ?? ""
        let at = tokens.map(\.atMs).max() ?? 0
        let words = said.split { $0.isWhitespace }.count
        let paced = SpeechPace.pace(said.isEmpty ? [] : [PaceChunk(at: at, words: words)], wpm: wpm, synthMs: synthMs, prefetch: false)
        return Result(firstAudioMs: said.isEmpty ? at : paced.firstTokenToAudio, gapMs: paced.gapMs, wpm: paced.wpm, spoken: said.isEmpty ? [] : [said])
    }

    /// Streamed overlay: first clause starts a synth; later chunks are prefetched so they do not gap.
    public static func streamed(tokens: [Token], synthMs: Int, wpm: Int = 160) -> Result {
        let feed = SpokenFeed()
        var spoken: [String] = []
        var chunks: [PaceChunk] = []
        for t in tokens {
            for s in feed.push(t.text) {
                spoken.append(s)
                chunks.append(PaceChunk(at: t.atMs, words: s.split { $0.isWhitespace }.count))
            }
        }
        let doneAt = tokens.map(\.atMs).max() ?? 0
        let fin = feed.finish()
        for s in fin.chunks {
            spoken.append(s)
            chunks.append(PaceChunk(at: doneAt, words: s.split { $0.isWhitespace }.count))
        }
        let paced = SpeechPace.pace(chunks, wpm: wpm, synthMs: synthMs, prefetch: true)
        return Result(firstAudioMs: chunks.isEmpty ? doneAt : paced.firstTokenToAudio, gapMs: paced.gapMs, wpm: paced.wpm, spoken: spoken)
    }
}

// MARK: - WAV pull (desktop wavStream.ts) so playback can start before the file ends

public final class WavReader: @unchecked Sendable {
    public private(set) var rate = 24000
    private var buf = Data()
    private var channels = 1
    private var dataAt = -1

    public init() {}

    public func push(_ chunk: Data) -> [Int16]? {
        buf.append(chunk)
        if dataAt < 0 {
            if buf.count < 44 || ascii(0) != "RIFF" || ascii(8) != "WAVE" { return nil }
            var o = 12
            while o + 8 <= buf.count {
                let id = ascii(o)
                let size = Int(u32(o + 4))
                if id == "fmt ", o + 24 <= buf.count {
                    channels = max(1, Int(u16(o + 10)))
                    rate = Int(u32(o + 12)) == 0 ? 24000 : Int(u32(o + 12))
                }
                if id == "data" { dataAt = o + 8; break }
                if size > buf.count { return nil }
                o += 8 + size + (size % 2)
            }
            if dataAt < 0 { return nil }
        }
        let bytes = buf.count - dataAt
        let even = bytes - (bytes % 2)
        if even < 2 { return nil }
        let n = even / 2
        let count = channels > 1 ? n / channels : n
        var pcm = [Int16]()
        pcm.reserveCapacity(count)
        for i in 0..<count {
            let b = dataAt + (channels > 1 ? i * channels : i) * 2
            var v = Int(u16(b))
            if v >= 0x8000 { v -= 0x10000 }
            pcm.append(Int16(v))
        }
        buf = buf.subdata(in: (dataAt + even)..<buf.count)
        dataAt = 0
        return pcm
    }

    private func ascii(_ i: Int) -> String {
        String(bytes: [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]], encoding: .ascii) ?? ""
    }
    private func u16(_ i: Int) -> UInt16 { UInt16(buf[i]) | (UInt16(buf[i + 1]) << 8) }
    private func u32(_ i: Int) -> UInt32 { UInt32(u16(i)) | (UInt32(u16(i + 2)) << 16) }
}

public enum Wav {
    public static func tiny(samples: Int = 16, rate: Int = 16000) -> Data {
        let data = samples * 2
        var b = Data(count: 44 + data)
        func w(_ s: String, _ o: Int) { for (i, c) in s.utf8.enumerated() { b[o + i] = c } }
        func u32(_ v: Int, _ o: Int) { b[o] = UInt8(v & 255); b[o + 1] = UInt8((v >> 8) & 255); b[o + 2] = UInt8((v >> 16) & 255); b[o + 3] = UInt8((v >> 24) & 255) }
        func u16(_ v: Int, _ o: Int) { b[o] = UInt8(v & 255); b[o + 1] = UInt8((v >> 8) & 255) }
        w("RIFF", 0); u32(36 + data, 4); w("WAVE", 8)
        w("fmt ", 12); u32(16, 16); u16(1, 20); u16(1, 22); u32(rate, 24); u32(rate * 2, 28); u16(2, 32); u16(16, 34)
        w("data", 36); u32(data, 40)
        return b
    }
}
