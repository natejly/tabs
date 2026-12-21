import Foundation

/// The floating call overlay's thread: only the last few turns, the way the desktop widget caps it.
public enum VoiceThread {
    public static let maxTurns = 4
    /// The tail of the thread starting at the `turns`-th most recent owner line (status lines ride along).
    public static func visible(_ lines: [TalkLine], turns: Int = maxTurns) -> [TalkLine] {
        var seen = 0
        for i in lines.indices.reversed() where lines[i].who == .user {
            seen += 1
            if seen == turns { return Array(lines[i...]) }
        }
        return lines
    }
}
