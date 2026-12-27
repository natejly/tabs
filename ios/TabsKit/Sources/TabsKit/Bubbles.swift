import Foundation

/// The texting UI: port of desktop lib/bubbles.ts (`bubblesOn`, `sideOf`, `bubbleRuns`) plus the timestamp breaks between groups.
public enum Bubbles {
    public enum Side: Equatable, Sendable { case user, agent }

    /// Settings.messageBubbles: a missing value counts as on; 'auto' is on unless Dev mode, which the phone never has.
    public static func on(_ setting: String?) -> Bool { setting == nil || setting == "on" || setting == "auto" }

    public struct Mark: Equatable, Sendable {
        public var side: Side
        /// The previous bubble (tool folds and thinking do not count) is on the same side: 2pt apart, squared corner where they join.
        public var joinsPrevious: Bool
        /// Last bubble of its run: the full-radius corner.
        public var tail: Bool
        /// First of its run: the speaker avatar goes here.
        public var first: Bool { !joinsPrevious }
    }

    /// A bubble's side; nil = a card, notice or system line, which stays full width.
    public static func side(_ e: Entry) -> Side? {
        switch e.body {
        case .userMessage(let m): return m.from == nil && m.initiator == "user" ? .user : nil
        case .assistantText, .routineReport: return .agent
        default: return nil
        }
    }

    /// Rows that sit inside a run without breaking it.
    static func quiet(_ e: Entry) -> Bool {
        switch e.body { case .thinking, .toolCall, .routineEvent: return true; default: return false }
    }

    public static func runs(_ list: [Entry]) -> [String: Mark] {
        var out: [String: Mark] = [:]
        for (i, e) in list.enumerated() {
            guard let s = side(e) else { continue }
            // The nearest row that is not a tool fold or thinking: a card or notice there ends the run.
            let prev: Side? = list[..<i].last(where: { !quiet($0) }).flatMap(side)
            let next: Side? = list[(i + 1)...].first(where: { !quiet($0) }).flatMap(side)
            out[e.entryId] = Mark(side: s, joinsPrevious: prev == s, tail: next != s)
        }
        return out
    }

    /// Entries that open a new group by time (the first one, or `gap` seconds after the previous message): a centered timestamp goes above them.
    public static func timestampBreaks(_ list: [Entry], gap: TimeInterval = 30 * 60) -> [String: Double] {
        var out: [String: Double] = [:]
        var last: Double?
        for e in list where e.createdAt > 0 && (side(e) != nil || { if case .approval = e.body { return true }; return false }()) {
            if last == nil || (e.createdAt - last!) / 1000 > gap { out[e.entryId] = e.createdAt }
            last = e.createdAt
        }
        return out
    }
}
