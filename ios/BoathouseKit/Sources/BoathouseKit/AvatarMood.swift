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
        if let e = entries.last(where: { switch $0.body { case .notice, .eventLine, .thinking, .digest, .plan, .routineEvent, .document, .artifact: return false; default: return true } }) {
            let end: TimeInterval
            switch e.body {
            case .error: end = 300
            case .approval(let a) where a.status == .denied || a.status == .expired: end = 60
            case .taskEvent(let t) where t.event == "failed" || t.event == "cancelled": end = 60
            case .toolCall(let t) where t.status == "cancelled" || t.status == "denied": end = 60
            default: end = 0
            }
            let until = at(e).addingTimeInterval(end)
            if end > 0, now <= until {
                if case .error = e.body { return r(.error, until) }
                return r(.sad, until)
            }
        }
        // Celebrate only when the newest entry itself ends the turn (noise such as a "stopped" notice must not count).
        // ponytail: an owner-interrupted partial reply has no `turn`, a completed one does; replies with zero usage (some local models) also lack it.
        let ended: Bool = last.map { switch $0.body {
            case .assistantText(let a): return a.streaming != true && a.turn != nil
            case .taskEvent(let t): return t.event == "finished"
            default: return false } } ?? false
        if ended, let f = finishedAt, now.timeIntervalSince(f) <= 6 {
            let turn = entries.reversed().prefix(while: { if case .userMessage = $0.body { return false }; return true })
            let worked = turn.contains { switch $0.body { case .toolCall: return true; case .taskEvent(let t): return t.event == "finished"; default: return false } }
            if worked { return r(.celebrating, f.addingTimeInterval(6)) }
        }
        guard let s = sleepAt else { return r(.idle) }
        return now > s ? r(.sleeping) : r(.idle, s)
    }
}
