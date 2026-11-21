import Foundation

/// Adaptive end-of-turn for hands-free talk. Natural pauses mid-thought (a breath, a search for the word) must not end the turn,
/// so even a finished-looking phrase waits `minHoldMs`, trailing-off lines wait longer, and the hold grows with the utterance.
/// Plain dictation into the composer never uses this: it only fills the box, the owner sends.
public enum Endpoint {
    public static let minHoldMs = 1300
    /// A trailing "and", a comma or "..." means more is coming.
    public static let openHoldMs = 2200
    /// Extra hold per word past `growAfterWords`, capped: a long thought has more room to pause.
    static let growAfterWords = 8, growMsPerWord = 60, growCapMs = 1500
    static let shortWords = 12
    static let open: Set<String> = ["and", "but", "so", "because", "or", "if", "the", "a", "an", "to", "of", "with", "that", "which", "then", "when", "for", "in", "on", "at", "my", "your", "is", "are", "um", "uh", "like", "also", "plus", "about"]

    public enum Completeness: Equatable { case unknown, complete, open, neutral }

    public static func completeness(_ text: String?) -> Completeness {
        let t = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return .unknown }
        if t.range(of: #"(\.\.\.|…|[,;:—-])$"#, options: .regularExpression) != nil { return .open }
        if t.range(of: #"[.!?]["')\]]*$"#, options: .regularExpression) != nil { return .complete }
        if let r = t.range(of: #"[A-Za-z']+$"#, options: .regularExpression), open.contains(t[r].lowercased()) { return .open }
        return .neutral
    }

    static func words(_ text: String?) -> Int { (text ?? "").split(whereSeparator: \.isWhitespace).count }

    /// Milliseconds of silence before the turn is over. `maxMs` is the owner's pause setting, a floor for trailing-off lines.
    public static func holdMs(text: String?, maxMs: Int, minMs: Int = minHoldMs) -> Int {
        let grow = min(growCapMs, growMsPerWord * max(0, words(text) - growAfterWords))
        let base: Int
        switch completeness(text) {
        case .open: base = max(openHoldMs, maxMs)
        case .neutral: base = (minMs + max(openHoldMs, maxMs)) / 2
        default: base = minMs
        }
        return max(minMs, base + grow)
    }
}

/// Speech-recognition text across task resets. SFSpeechRecognizer ends a task at ~1 minute, on `isFinal`, or after a long
/// pause, and the next task starts from an empty transcript. Keep what a finished task heard and append the live partial.
public struct TranscriptMerge: Equatable, Sendable {
    public private(set) var committed: String
    public private(set) var partial = ""
    public init(committed: String = "") { self.committed = committed }

    public var full: String { [committed, partial].filter { !$0.isEmpty }.joined(separator: " ") }

    /// A new partial from the running task. A transcript that restarts without the task ending (a different opening word and
    /// shorter than before) is a reset: the old partial is committed first so it is never dropped.
    public mutating func update(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !partial.isEmpty, !t.isEmpty, Self.looksReset(old: partial, new: t) { commit() }
        partial = t
    }

    /// The task ended (final, error, or about to be restarted): fold the partial in.
    public mutating func commit() {
        committed = full
        partial = ""
    }

    // ponytail: first-word heuristic; a recognizer that rewrites its opening word AND shortens would be split, upgrade to token diff
    static func looksReset(old: String, new: String) -> Bool {
        let o = old.split(whereSeparator: \.isWhitespace), n = new.split(whereSeparator: \.isWhitespace)
        guard let of = o.first, let nf = n.first else { return false }
        return n.count < o.count && of.lowercased() != nf.lowercased() && !old.lowercased().hasPrefix(new.lowercased())
    }
}

/// Barge-in, as on desktop: ignore the first 150 ms of each playback so our own echo onset can't cut in.
public enum BargeIn {
    public static let graceMs = 150
    public static func allowed(playbackStartedAt start: Date?, now: Date = Date()) -> Bool {
        guard let start else { return true }
        return now.timeIntervalSince(start) * 1000 >= Double(graceMs)
    }
}

extension Endpoint {
    /// First quiet that starts a speculative answer (not the end of the turn), as on desktop.
    public static let quietMs = 80
    /// A phrase we can answer early. Trailing-off lines and long unfinished ones wait.
    public static func canSpeculate(_ text: String?) -> Bool {
        let c = completeness(text)
        guard c == .complete || c == .neutral else { return false }
        let n = words(text)
        return n >= 2 && n <= shortWords
    }
}

/// Barge-in while our own voice plays, ported from desktop `bargein.ts`. Time comes from frame lengths, never a clock.
/// The first `echoMs` of each playback are ignored; a loud frame ducks at once; `confirmMs` of speech cuts;
/// a short spike that goes quiet for `spikeEndMs` restores the volume.
public struct BargeGate {
    public enum Action: Equatable { case none, duck, restore, cut }
    public var level = 0.04, echoMs = 150.0, confirmMs = 120.0, spikeEndMs = 150.0
    private var playing = false, sincePlay = 0.0, voiced = 0.0, quiet = 0.0, cutDone = false
    public private(set) var ducked = false
    public init() {}

    private mutating func settle() -> Action {
        let a: Action = ducked && !cutDone ? .restore : .none
        ducked = false; voiced = 0; quiet = 0
        return a
    }
    public mutating func playbackStarted() -> Action { playing = true; sincePlay = 0; let a = settle(); cutDone = false; return a }
    public mutating func playbackStopped() -> Action { playing = false; return settle() }
    public mutating func frame(rms: Double, ms: Double) -> Action {
        guard playing, !cutDone else { return .none }
        sincePlay += ms
        if sincePlay <= echoMs { return .none }
        if rms >= level {
            quiet = 0; voiced += ms
            if voiced >= confirmMs { cutDone = true; return .cut }
            if !ducked { ducked = true; return .duck }
        } else if ducked {
            quiet += ms
            if quiet >= spikeEndMs { return settle() }
        }
        return .none
    }
}

/// One voice turn started early when a speculative transcript looks finished (desktop `early.ts`).
/// `take` with the same text adopts it (buffered deltas replay first); anything else drops it.
@MainActor
public final class EarlyTurn<R: Sendable> {
    public typealias Run = @Sendable (String, @escaping @Sendable (String) async -> Void) async throws -> R
    private let run: Run
    private var key = ""
    private var task: Task<R, Error>?
    private var token = 0
    private var buf = ""
    private var live: [Int: (String) -> Void] = [:]
    public private(set) var started = 0
    public init(run: @escaping Run) { self.run = run }

    public var pendingText: String? { task == nil ? nil : key }

    public func note(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Endpoint.canSpeculate(t) else { stop(); return }
        if t == key, task != nil { return }
        stop()
        token += 1
        let me = token
        key = t; buf = ""; started += 1
        let run = self.run
        task = Task { try await run(t) { d in await MainActor.run { self.deliver(d, me) } } }
    }

    private func deliver(_ d: String, _ me: Int) {
        if let f = live[me] { f(d) } else if me == token, task != nil { buf += d }
    }

    /// Drop the speculative call (barge-in, or the text changed).
    public func stop() {
        task?.cancel(); task = nil; key = ""; buf = ""
    }

    public func take(_ text: String, onDelta: @escaping (String) -> Void) -> Task<R, Error>? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let task, t == key else { stop(); return nil }
        let me = token
        self.task = nil; key = ""
        let already = buf; buf = ""
        live[me] = onDelta
        if !already.isEmpty { onDelta(already) }
        Task { _ = try? await task.value; self.live[me] = nil }
        return task
    }
}
