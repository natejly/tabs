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

/// Typing dots and shimmer status indicators.
public enum Typing {
    static func streamingText(_ e: Entry) -> Bool? {
        if case .assistantText(let m) = e.body, m.streaming == true { return !m.text.isEmpty }
        return nil
    }
    /// Every streaming reply is hidden (desktop simple mode: the bubble shows once finished); the presence row or typing
    /// bubble fills the gap. A streaming row used to draw a lone "···" that lingered beside the real reply.
    public static func hidden(_ e: Entry) -> Bool { streamingText(e) != nil }

    /// The owner's own message starts a new turn; replies before it don't count.
    static func ownerTurn(_ e: Entry) -> Bool {
        if case .userMessage(let m) = e.body { return m.from == nil }
        return false
    }

    /// Dots: actively outputting tokens. Scans backward for the last assistant_text so a
    /// completed entry (streaming=false) clears dots on stream end, stop, error, or abort.
    public static func bot(_ agentId: String, busy: Bool, list: [Entry]) -> [String] {
        guard busy else { return [] }
        for e in list.reversed() {
            if ownerTurn(e) { break }
            guard case .assistantText(let m) = e.body else { continue }
            return (m.streaming == true && !m.text.isEmpty) ? [agentId] : []
        }
        return []
    }

    /// Shimmer for work still running after the main turn ended: newest child's status, "· +N more" when several run (desktop `childStatus`). A job being stopped is not work in progress.
    public static func childStatus(_ tasks: [TaskItem], agentId: String) -> String? {
        let run = tasks.filter { $0.agentId == agentId && $0.status == "running" && $0.stoppingAt == nil }.sorted { ($0.startedAt ?? 0) > ($1.startedAt ?? 0) }
        guard let t = run.first else { return nil }
        let tail = t.kind == "subagent" ? t.result?.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.last(where: { !$0.isEmpty }) : nil
        let label = Visibility.presenceLine(tail) ?? Visibility.presenceLine(t.title) ?? "Working in the background"
        return run.count > 1 ? "\(label) · +\(run.count - 1) more" : label
    }

    /// Shimmer: active but not yet outputting tokens. Clears when reply completes.
    public static func statusBot(_ agentId: String, busy: Bool, list: [Entry]) -> [String] {
        guard busy else { return [] }
        for e in list.reversed() {
            if ownerTurn(e) { break }
            guard case .assistantText(let m) = e.body else { continue }
            guard m.streaming == true else { return [] }   // done: clear shimmer
            return m.text.isEmpty ? [agentId] : []         // empty stream: shimmer; text: dots handle it
        }
        return [agentId]  // no text entry yet: shimmer
    }

    // MARK: Crew — last-wins per bot so a later done entry overrides an earlier streaming one.

    private enum BotState { case streaming, emptyStream, done }
    private static func crewStates(_ list: [Entry]) -> [String: BotState] {
        var out: [String: BotState] = [:]
        for e in list {
            if ownerTurn(e) { out.removeAll(); continue }
            guard case .assistantText(let m) = e.body else { continue }
            let id = e.authorAgentId ?? e.agentId
            if m.streaming == true { out[id] = m.text.isEmpty ? .emptyStream : .streaming }
            else { out[id] = .done }
        }
        return out
    }

    /// Dots: crew members currently outputting tokens (last-wins per bot).
    public static func crew(thinking: [String], list: [Entry]) -> [String] {
        let states = crewStates(list)
        var seen = Set<String>()
        return thinking.filter { states[$0] == .streaming && seen.insert($0).inserted }
    }

    /// Shimmer: crew members active but not yet outputting tokens (last-wins per bot).
    public static func statusCrew(thinking: [String], list: [Entry]) -> [String] {
        let states = crewStates(list)
        var seen = Set<String>()
        return thinking.filter {
            let s = states[$0]
            return (s == nil || s == .emptyStream) && seen.insert($0).inserted
        }
    }
}
