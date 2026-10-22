import Foundation

public enum ApprovalButton: Equatable, Sendable { case approve, deny, alwaysAllow, makeRule }

public struct ApprovalUI: Equatable, Sendable {
    public var buttons: [ApprovalButton]
    /// A line instead of buttons ("Needs Touch ID on your Mac").
    public var note: String?
    /// Status for display: a pending card past its `expiresAt` reads as expired (the server stays authoritative).
    public var status: ApprovalStatus
}

public enum ApprovalRules {
    /// The state-to-buttons table from the design. `now` is epoch milliseconds.
    public static func ui(_ a: ApprovalBody, nowMs: Double) -> ApprovalUI {
        let touchid = a.strength == "touchid"
        var status = a.status
        if status == .pending, let exp = a.expiresAt, (a.unattended == true || touchid), exp - nowMs <= 0 { status = .expired }
        switch status {
        case .pending:
            if touchid { return ApprovalUI(buttons: [], note: "Needs Touch ID on your Mac", status: status) }
            if a.vault?.request != nil { return ApprovalUI(buttons: [], note: "Open Boathouse on your Mac to answer", status: status) }
            var b: [ApprovalButton] = [.approve, .deny]
            if canAlways(a) { b.append(.alwaysAllow) }
            if a.unattended == true { b.append(.makeRule) } // the desktop offers a rule only on unattended cards
            return ApprovalUI(buttons: b, note: nil, status: status)
        case .expired:
            return ApprovalUI(buttons: [.makeRule], note: nil, status: status)
        default:
            return ApprovalUI(buttons: [], note: nil, status: status)
        }
    }

    /// Never for Touch ID or vault cards; outbound is always asked (desktop `approvalOf`).
    public static func canAlways(_ a: ApprovalBody) -> Bool { a.vault == nil && a.strength != "touchid" && a.surface != "outbound" }

    /// Badge text (desktop `badgeText`).
    public static func badge(_ a: ApprovalBody, status: ApprovalStatus) -> String {
        switch status {
        case .pending: return "Waiting for you"
        case .approved: return a.decidedBy == "user" || a.decidedBy == nil ? "Approved by you" : "Approved"
        case .denied: return a.decidedBy == "user" ? "Denied by you" : "Denied"
        case .autoApproved: return "Auto-approved"
        case .autoBlocked: return "Auto-blocked"
        case .expired: return "Expired"
        case .skipped: return "Skipped. You replied in chat"
        case .other: return ""
        }
    }

    /// "1:05"-style countdown.
    public static func countdown(ms: Double) -> String {
        let s = max(0, Int(ms / 1000))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}

public extension ApprovalRules {
    /// `SURFACE_TITLES` in the protocol.
    static func surfaceTitle(_ surface: String) -> String {
        switch surface {
        case "host_shell": return "Run a command on your local computer"
        case "host_read": return "Read files on your local computer"
        case "host_write": return "Write files on your local computer"
        case "box_shell": return "Run a command on Boathouse's computer"
        case "automation_write": return "Create or change a routine"
        case "subagent": return "Start a subagent"
        case "outbound": return "Send or share something outside Boathouse"
        case "writes": return "Use a connected app"
        case "computer": return "Operate the Bot's screen"
        default: return surface
        }
    }
}
