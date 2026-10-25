import Foundation

/// iMessage-style group chat: which bot said each message, and where each run of the same bot starts and ends.
public enum SpeakerRuns {
    public struct Mark: Equatable, Sendable {
        public var speaker: String
        public var first: Bool
        public var last: Bool
        public init(speaker: String, first: Bool, last: Bool) { self.speaker = speaker; self.first = first; self.last = last }
    }

    /// The bot behind a message, or nil for the owner's own messages and non-message rows.
    public static func speaker(_ e: Entry) -> String? {
        switch e.body {
        case .assistantText: return e.authorAgentId ?? e.agentId
        case .userMessage(let m): return m.from?.agentId
        default: return nil
        }
    }

    public static func marks(_ list: [Entry]) -> [String: Mark] {
        let who = list.map(speaker)
        var out: [String: Mark] = [:]
        for (i, e) in list.enumerated() {
            guard let s = who[i] else { continue }
            let prev = i > 0 ? who[i - 1] : nil, next = i + 1 < who.count ? who[i + 1] : nil
            out[e.entryId] = Mark(speaker: s, first: prev != s, last: next != s)
        }
        return out
    }
}

/// iMessage-style typing dots: which bots are working with no streamed text yet.
public enum Typing {
    static func streamingText(_ e: Entry) -> Bool? {
        if case .assistantText(let m) = e.body, m.streaming == true { return !m.text.isEmpty }
        return nil
    }
    /// Empty streaming replies are drawn as the dots instead of an empty bubble.
    public static func hidden(_ e: Entry) -> Bool { streamingText(e) == false }

    /// One bot chat: the bot is busy and its reply has not started showing text.
    public static func bot(_ agentId: String, busy: Bool, list: [Entry]) -> [String] {
        guard busy else { return [] }
        if let last = list.last, streamingText(last) == true { return [] }
        return [agentId]
    }

    /// A crew: one indicator per thinking member whose streamed reply has no text yet.
    public static func crew(thinking: [String], list: [Entry]) -> [String] {
        var talking = Set<String>()
        for e in list where streamingText(e) == true { talking.insert(e.authorAgentId ?? e.agentId) }
        var seen = Set<String>()
        return thinking.filter { !talking.contains($0) && seen.insert($0).inserted }
    }
}
