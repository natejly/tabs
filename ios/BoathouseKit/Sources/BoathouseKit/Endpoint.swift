import Foundation

/// Adaptive end-of-turn, ported from the desktop voice plugin (`lib/talk/endpoint.ts`).
/// A finished phrase ends the turn after the short hold (~300 ms); a line that trails off waits for the pause setting.
public enum Endpoint {
    public static let minHoldMs = 300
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

    /// Milliseconds of silence before the turn is over. `maxMs` is the owner's pause setting.
    public static func holdMs(text: String?, maxMs: Int, minMs: Int = minHoldMs) -> Int {
        let mx = max(minMs, maxMs), mid = (minMs + mx + 1) / 2
        let ms: Int
        switch completeness(text) {
        case .complete: ms = minMs
        case .open: ms = mx
        default: let n = words(text); ms = (n >= 2 && n <= shortWords) ? minMs : mid
        }
        return min(mx, max(minMs, ms))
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
