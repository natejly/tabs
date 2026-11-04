import Foundation

/// What a Bot's presence avatar shows; first matching rule wins (same order as desktop). Pure, so it is testable.
public enum AvatarMood: String, CaseIterable, Sendable {
    case idle, listening, thinking, speaking, working, error, celebrating, surprised, sad, sleeping, approval

    public struct Result: Equatable, Sendable {
        public var mood: AvatarMood
        /// When this mood can next change by time alone (a window ends); nil if only new data changes it.
        public var until: Date?
        public init(mood: AvatarMood, until: Date? = nil) { self.mood = mood; self.until = until }
    }

    /// `entries` are ordered oldest to newest; `createdAt` is epoch ms. `finishedAt` is when the status last went busy -> idle.
    public static func of(status: AgentStatus, needsApproval: Bool = false, entries: [Entry], talking: Bool = false, listening: Bool = false, finishedAt: Date? = nil, now: Date = Date()) -> Result {
        func at(_ e: Entry) -> Date { Date(timeIntervalSince1970: e.createdAt / 1000) }
        func r(_ m: AvatarMood, _ u: Date? = nil) -> Result { Result(mood: m, until: u) }
        if needsApproval || status == .waiting { return r(.approval) }
        let last = entries.last
        if let l = last, case .userMessage(let u) = l.body, u.steering == true, now.timeIntervalSince(at(l)) <= 2.5 { return r(.surprised, at(l).addingTimeInterval(2.5)) }
        if talking { return r(.speaking) }
        if listening { return r(.listening) }
        if let l = last, case .assistantText(let a) = l.body, a.streaming == true { return r(.speaking) }
        if status == .working { return r(.working) }
        if status == .thinking { return r(.thinking) }
        let sleepAt = last.map { at($0).addingTimeInterval(600) }
        // This turn only (after the last user message): a model always replies after a deny, so the newest entry alone would hide it.
        let turn = Array(entries.reversed().prefix(while: { if case .userMessage = $0.body { return false }; return true }))
        // An approval card is created long before the owner decides, so a denied/cancelled call counts from its `endedAt` (the decision), else a slow denial would never show.
        let badAt: Date? = turn.compactMap { e -> Date? in switch e.body {
            case .approval(let a): return a.status == .denied || a.status == .expired ? at(e) : nil
            case .taskEvent(let t): return t.event == "failed" || t.event == "cancelled" ? at(e) : nil
            case .toolCall(let t): return t.status == "cancelled" || t.status == "denied" ? (t.endedAt.map { Date(timeIntervalSince1970: $0 / 1000) } ?? at(e)) : nil
            default: return nil } }.max()
        if let e = entries.last(where: { switch $0.body { case .notice, .eventLine, .thinking, .digest, .plan, .routineEvent, .document, .artifact: return false; default: return true } }),
           case .error = e.body, now <= at(e).addingTimeInterval(300) { return r(.error, at(e).addingTimeInterval(300)) }
        if let b = badAt, now <= b.addingTimeInterval(60) { return r(.sad, b.addingTimeInterval(60)) }
        // Celebrate only when the newest entry itself ends the turn (noise such as a "stopped" notice must not count).
        // ponytail: an owner-interrupted partial reply has no `turn`, a completed one does; replies with zero usage (some local models) also lack it.
        let ended: Bool = last.map { switch $0.body {
            case .assistantText(let a): return a.streaming != true && a.turn != nil
            case .taskEvent(let t): return t.event == "finished"
            default: return false } } ?? false
        if ended, badAt == nil, let f = finishedAt, now.timeIntervalSince(f) <= 6 {
            // A tool that errored may have recovered, so it is not sad, but it must not read as a win.
            let worked = turn.contains { switch $0.body { case .toolCall(let t): return t.status == "done"; case .taskEvent(let t): return t.event == "finished"; default: return false } }
            let failed = turn.contains { if case .toolCall(let t) = $0.body { return t.status == "error" }; return false }
            if worked && !failed { return r(.celebrating, f.addingTimeInterval(6)) }
        }
        guard let s = sleepAt else { return r(.idle) }
        return now > s ? r(.sleeping) : r(.idle, s)
    }
}
