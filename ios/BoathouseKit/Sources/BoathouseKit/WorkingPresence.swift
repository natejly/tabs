import Foundation

/// The Bot's crewmate in a 1:1 chat is a working indicator, not a per-message avatar (desktop `Presence` in Chat.tsx):
/// one row after the transcript while the Bot is thinking or working, gone when the turn ends.
public enum WorkingPresence {
    /// The status the row shows. An idle Bot still streaming a reply reads as thinking (desktop `drafting`), as does one
    /// the owner just messaged (`pending`, before the server reports the turn).
    public static func status(_ status: AgentStatus, pending: Bool = false, list: [Entry]) -> AgentStatus {
        guard status == .idle else { return status }
        return pending || drafting(list) ? .thinking : .idle
    }

    /// Thinking or working; idle and waiting (an approval card asks instead) draw nothing.
    public static func shows(_ status: AgentStatus) -> Bool { status == .thinking || status == .working }

    /// The line beside the crewmate: what the Bot is doing now, else its status word.
    public static func line(_ status: AgentStatus, activity: String?) -> String? {
        guard shows(status) else { return nil }
        return Visibility.presenceLine(activity) ?? status.call
    }

    static func drafting(_ list: [Entry]) -> Bool {
        list.contains { if case .assistantText(let m) = $0.body { return m.streaming == true }; return false }
    }
}
