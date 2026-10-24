import Foundation

/// Simple-mode (Tweaker off) transcript rules; mirrors `visibleEntry(e, false)` in desktop lib/visibility.ts.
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
            return m.initiator == "user" || m.from != nil // "Routine fired" prompts are noise
        case .assistantText, .approval, .outbox, .widget, .suggestion, .artifact, .document, .digest, .error, .notice, .routineReport, .eventLine:
            return true
        case .thinking, .plan, .routineEvent, .taskEvent:
            return false
        case .unknown:
            return true // rendered as "Open on your Mac to see this."
        }
    }

    /// An error as shown: a plain sentence always (`errorView` with tweaker off).
    public static func errorText(_ message: String) -> String {
        let raw = message.trimmingCharacters(in: .whitespacesAndNewlines)
        let technical = raw.hasPrefix("{") || raw.hasPrefix("[") || raw.count > 160
            || raw.range(of: #"\b(ECONN|ETIMEDOUT|ENOTFOUND|stack|TypeError|HTTP \d{3}|status \d{3})\b"#, options: .regularExpression) != nil
        if technical { return "Something went wrong. Try again." }
        return raw.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? "Something went wrong. Try again."
    }
}
