import Foundation

/// Simple-mode (Dev mode off) transcript rules; mirrors `visibleEntry(e, false)` in desktop lib/visibility.ts.
public enum Visibility {
    /// What a Bot-to-Bot tool call is: `message_bot`, `ask_bot` (or the old `task {agent}`), or neither.
    public static func botToolKind(name: String, input: JSONValue?) -> String? {
        if name == "message_bot" { return "message" }
        if name == "ask_bot" { return "ask" }
        if name == "task", let a = input?["agent"]?.stringValue, !a.isEmpty { return "ask" }
        return nil
    }

    public static func isShown(_ e: Entry) -> Bool {
        switch e.body {
        case .toolCall(let t):
            if t.name == "pass" { return false }
            if botToolKind(name: t.name, input: t.input) != nil { return t.via == nil }
            return false
        case .userMessage(let m):
            if isCardAnswer(m.text) { return false } // the answer sits on the question card
            return m.initiator == "user" || m.from != nil // "Routine fired" prompts are noise
        case .assistantText(let m):
            if m.streaming != true && m.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return false } // a dropped narration
            if !m.text.isEmpty && NoReply.strip(m.text).isEmpty { return false } // NO_REPLY
            return !isStockAck(m.text) // the status line shows the wait; the real reply is the bubble
        case .widget(let w):
            if isHiddenNotice(w) { return false }
            return isDecisionWidget(w.type) // any other widget is a tool line
        case .notice(let n):
            return n.fresh != true // /clear's cut marker: no row (desktop visibility.ts); Show earlier messages is its only trace
        case .approval, .outbox, .suggestion, .artifact, .document, .digest, .error, .routineReport, .eventLine, .crewEvent:
            return true
        case .taskEvent(let t):
            return t.event == "failed" // only so a retryable failure can offer Retry
        case .thinking, .plan, .routineEvent:
            return false
        case .unknown:
            return true // rendered as "Open on your Mac to see this."
        }
    }

    private static let stockAcks: Set<String> = ["on it", "on it, checking now", "working on it", "working on it in the main chat", "checking now"]

    /// A whole reply or status line that is only a stock acknowledgement (`isStockAck` in desktop lib/visibility.ts).
    public static func isStockAck(_ text: String) -> Bool {
        let parts = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            .components(separatedBy: CharacterSet(charactersIn: ".!")).flatMap { $0.components(separatedBy: "…") }
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
        return !parts.isEmpty && parts.allSatisfy(stockAcks.contains)
    }

    /// A tap on an ask/choice card. The card shows the pick; this bubble does not.
    public static func isCardAnswer(_ text: String) -> Bool {
        text.hasPrefix("[Answered \"") && text.contains("\"]")
    }

    /// Shown rows, minus a create/update approval that already has its event card.
    public static func feed(_ entries: [Entry]) -> [Entry] {
        let latest = latestArtifacts(entries)
        return entries.filter { e in
            guard isShown(e) else { return false }
            if case .approval(let a) = e.body { return a.folded != true && !ChatCards.folded(a, in: entries) }
            if case .artifact(let a) = e.body { return latest["\(a.type):\(a.id)"] == e.entryId }
            return true
        }
    }

    /// One card per file/canvas: the entryId of the newest write of each "type:id" (render-level only; the transcript keeps every version).
    public static func latestArtifacts(_ entries: [Entry]) -> [String: String] {
        var out: [String: String] = [:]
        for e in entries { if case .artifact(let a) = e.body { out["\(a.type):\(a.id)"] = e.entryId } }
        return out
    }

    /// The status line under a Bot's name while it works; blank for a stock line so "Thinking" shows instead (`presenceLine`).
    public static func presenceLine(_ activity: String?) -> String? {
        let t = activity?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if t.isEmpty || isStockAck(t) { return nil }
        return t.hasSuffix("…") ? String(t.dropLast()).trimmingCharacters(in: .whitespaces) : t
    }

    private static let decisionWidgets: Set<String> = [
        "core.choice", "core.confirm", "core.plan", "core.questions", "google.draft", "google.event", "computer.newfiles", "computer.handoff", "computer.delivered", "files.delivered",
        "botintro.offer", "botintro.summary", "onboarding.setup", "claude-code.allow_repo", "claude-code.questions", "claude-code.session", "meetings.card",
    ]
    /// A `core.notice` with no buttons (status row or item list): the Bot says it in words, so it neither renders nor counts. Mirrors `Notice.hidden` on desktop.
    public static func isHiddenNotice(_ w: WidgetBody) -> Bool {
        w.type == "core.notice" && !(w.data?["actions"]?.arrayValue?.isEmpty == false)
    }

    /// Cards the owner approves, edits, or sends (`decisionWidget`).
    public static func isDecisionWidget(_ type: String) -> Bool {
        decisionWidgets.contains(type) || type.range(of: "purchase|checkout", options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Send failures and a chat that will not load: one plain sentence, except a stopped turn (`surfaceError`).
    public static func surfaceError(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("stopped") ? raw : "Something went wrong."
    }

    private static let technicalPattern = #"\n|\bat \S+ \(|\.[cm]?[jt]sx?:\d+|\b\w*error\s*[:(]|\banthropic error|\b[a-z]+_error\b|\bE(?:NOENT|ACCES|PERM|EXIST|ISDIR|NOTDIR|PIPE|CONN\w*|TIMEDOUT|NOTFOUND|AI_AGAIN)\b|\bUND_ERR_\w*|fetch failed|^something went wrong; try again$|unexpected token|cannot read propert|is not a function|\bundefined\b|sqlite|\b(?:http|status(?: code)?)\s*:?\s*\d{3}\b"#

    /// An error as shown: a plain sentence always (`errorView` with dev off). The raw text is logged when it is hidden. Keep in step with desktop `technicalError`.
    public static func errorText(_ message: String) -> String {
        let raw = message.trimmingCharacters(in: .whitespacesAndNewlines)
        let clean = raw.replacingOccurrences(of: #"^(Lost connection[^(\n]*) \([^\n]*\)(;[^\n]*)?$"#, with: "$1$2", options: .regularExpression) // drop the raw cause
        let technical = clean.hasPrefix("{") || clean.hasPrefix("[") || (clean.count > 160 && !clean.hasPrefix(OwnerOnly.opening)) || clean.range(of: technicalPattern, options: [.regularExpression, .caseInsensitive]) != nil
        if technical || clean.isEmpty { NSLog("Hidden error: %@", Redact.redact(raw)); return "Something went wrong." }
        return Redact.redact(clean)
    }
}
