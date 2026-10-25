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
