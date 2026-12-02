import Foundation

/// The chat's follow-the-bottom rules, as desktop Chat.tsx: the owner sending always jumps to the newest (even scrolled up),
/// anything else (a streamed chunk, a new row, a layout change) follows only while the view is still pinned to the bottom.
public enum ScrollFollow {
    /// Desktop ignores owner messages older than this before the chat opened: a replayed or reloaded history is no send.
    public static let replaySlackMs: Double = 10_000

    public enum Action: Equatable, Sendable {
        /// Leave the view where the reader put it.
        case none
        /// Keep the bottom in view, no animation (streaming, late layout).
        case follow
        /// Re-pin and scroll to the newest: the owner just sent.
        case jump
    }

    /// The newest owner-typed message (initiator "user") created after the chat opened, less the replay slack.
    /// A change in it means the owner sent, from this phone or another device. Bot-to-Bot and system messages never count.
    public static func ownerSend(_ entries: [Entry], openedAtMs: Double) -> String? {
        for e in entries.reversed() {
            guard case .userMessage(let m) = e.body, m.initiator == "user" else { continue }
            return e.createdAt >= openedAtMs - replaySlackMs ? e.entryId : nil
        }
        return nil
    }

    /// What a change to the transcript does to the scroll.
    /// - sent: the owner sent (a local send or a new `ownerSend`). Wins over scrolled-up, as desktop.
    /// - focusing: a deep link or quote jump is centring an older message; only a send overrides it.
    public static func action(pinned: Bool, sent: Bool, focusing: Bool = false) -> Action {
        if sent { return .jump }
        if focusing || !pinned { return .none }
        return .follow
    }
}
