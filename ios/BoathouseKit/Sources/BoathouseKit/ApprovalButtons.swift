import Foundation

public enum ApprovalButton: Equatable, Sendable { case approve, deny, alwaysAllow, alwaysChat, makeRule }

public struct ApprovalUI: Equatable, Sendable {
    public var buttons: [ApprovalButton]
    /// A line instead of buttons ("Needs Touch ID on your Mac").
    public var note: String?
    /// Status for display: a pending card past its `expiresAt` reads as expired (the server stays authoritative).
    public var status: ApprovalStatus
}

public enum ApprovalRules {
    /// The state-to-buttons table from the design. `now` is epoch milliseconds. `limited`: the server turns this phone's "always" into allow-once, so neither wider grant is offered.
    public static func ui(_ a: ApprovalBody, nowMs: Double, limited: Bool = false) -> ApprovalUI {
        let touchid = a.strength == "touchid"
        var status = a.status
        if status == .pending, let exp = a.expiresAt, exp - nowMs <= 0 { status = .expired }
        switch status {
        case .pending:
            if a.actionHash == nil { return ApprovalUI(buttons: [], note: "Out of date. Reopen it in the Mac app", status: status) }
            if touchid { return ApprovalUI(buttons: [], note: "Needs your Mac", status: status) }
            if a.vault?.request != nil { return ApprovalUI(buttons: [], note: "Open Boathouse on your Mac to answer", status: status) }
            // Part of the action is hidden (server cut or the phone's limit): the only safe answer is Not now, on every card that can answer.
            if !ApprovalDetail.canApprove(a) { return ApprovalUI(buttons: [.deny], note: ApprovalDetail.cutNote, status: status) }
            var b: [ApprovalButton] = [.approve, .deny]
            if !limited, canAlways(a) { b.append(.alwaysAllow) }
            if !limited, a.chatScope != nil { b.append(.alwaysChat) }
            return ApprovalUI(buttons: b, note: nil, status: status)
        case .expired:
            return ApprovalUI(buttons: [], note: nil, status: status)
        default:
            return ApprovalUI(buttons: [], note: nil, status: status)
        }
    }

    /// Only a card the server marked grantable; never Touch ID, vault or a remember card (desktop `approvalOf`).
    public static func canAlways(_ a: ApprovalBody) -> Bool { a.grant == true && a.vault == nil && a.strength != "touchid" && a.remember == nil }

    /// Badge text (desktop `badgeText`).
    public static func badge(_ a: ApprovalBody, status: ApprovalStatus) -> String {
        switch status {
        case .pending: return "Needs you"
        case .approved: return a.decidedBy == "user" || a.decidedBy == nil ? "Approved by you" : "Approved"
        case .denied: return a.decidedBy == "user" ? "Denied by you" : "Denied"
        case .autoApproved: return "Auto-approved"
        case .autoBlocked: return a.decidedBy == "auto-mode" ? "Blocked by Auto" : "Auto-blocked"
        case .expired: return "Expired"
        case .skipped: return "Skipped. You replied in chat"
        case .other: return ""
        }
    }

    /// One muted line for a resolved card (desktop `resolvedLine`): "✓ Approved: Fetch host", "✕ Denied fetch host".
    public static func resolvedLine(_ a: ApprovalBody, status: ApprovalStatus) -> String {
        let label = (a.presentation?.title ?? a.title).trimmingCharacters(in: CharacterSet(charactersIn: "?"))
        let words = (a.summary.isEmpty ? label : a.summary).split(separator: " ", omittingEmptySubsequences: true).map(String.init)
        let verb = (words.first ?? "").lowercased()
        var target = words.dropFirst().joined(separator: " ")
        if let u = URL(string: target), u.scheme?.hasPrefix("http") == true, let h = u.host { target = h }
        if target.count > 80 { target = String(target.prefix(79)) + "…" }
        let plain = !verb.isEmpty && verb.allSatisfy { $0.isLetter }
        // A calendar item carries its time in `secondary`: keep it on the one-liner.
        var when = ""
        if let items = a.presentation?.items, items.count == 1, items[0].icon == "calendar", let s = items[0].secondary { when = " · " + s; target = "\u{201C}" + (items[0].primary.isEmpty ? target : items[0].primary) + "\u{201D}" }
        let what = plain && !target.isEmpty ? verb.prefix(1).uppercased() + verb.dropFirst() + " " + target + when : label
        let byAuto = status == .autoBlocked && a.decidedBy == "auto-mode"
        if status == .autoApproved || status == .autoBlocked, let i = a.intent.flatMap({ $0.isEmpty ? nil : $0 }) ?? (byAuto ? label : nil) {
            return badge(a, status: status) + ": " + i + (a.reason.map { $0.isEmpty ? "" : " — " + $0 } ?? "")
        }
        switch status {
        case .approved, .autoApproved: return "✓ Approved: " + what
        case .denied, .autoBlocked: return "✕ Denied " + (plain && !target.isEmpty ? verb + " " + target : label.lowercased())
        default: return badge(a, status: status) + ": " + label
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
        case "subagent": return "Start a helper"
        case "outbound": return "Send or share something outside Boathouse"
        case "writes": return "Use a connected app"
        case "computer": return "Operate the Bot's screen"
        default: return surface
        }
    }
}

/// Which approvals need Face ID on the phone before Approve. The protocol has no per-card flag for this
/// (`strength: "touchid"` cards cannot be answered from the phone at all), so this mirrors the server's
/// `alwaysHuman` floors (host_* surfaces and outbound) plus the send / pay / delete wording the Skip floors use.
public enum ApprovalSensitivity {
    private static let words = ["send", "email", "message", "post", "pay", "purchase", "buy", "transfer", "wire", "delete", "remove", "erase", "force push", "secret", "password"]

    public static func isSensitive(surface: String, title: String, summary: String) -> Bool {
        if surface.hasPrefix("host_") || surface == "outbound" { return true }
        let text = (title + " " + summary).lowercased()
        return words.contains { w in text.range(of: "\\b" + w, options: .regularExpression) != nil }
    }

    /// A card the phone cannot show whole is never approved from the lock screen: it opens the app.
    public static func isSensitive(_ a: ApprovalBody) -> Bool { a.detailCut == true || isSensitive(surface: a.surface, title: a.presentation?.title ?? a.title, summary: a.summary) }

    /// The server marks only low-risk cards `inline`, so a non-inline card is sensitive.
    public static func isSensitive(_ p: PendingApproval) -> Bool { !p.inline || !p.canApprove || isSensitive(surface: p.surface ?? "", title: p.title, summary: p.summary) }
}

public extension ApprovalBody {
    /// A pending-list row as a card, so a list can open the same approval sheet as the chat.
    init(_ p: PendingApproval) {
        self.init(approvalId: p.approvalId, surface: p.surface ?? "", title: p.title, summary: p.summary, detail: p.detail, status: .pending,
                  expiresAt: p.expiresAt, actionHash: p.actionHash, command: p.command, detailCut: p.canApprove ? nil : true)
    }
}

/// What a notification button may do without opening the app. The server's `inline` is the rule; anything unsure goes to the app, where the whole command and Face ID are.
public enum LockScreenAnswer: Equatable, Sendable {
    case send, needsApp
    /// Not waiting any more: answered elsewhere or expired.
    case gone

    /// `p` is the row the server lists right now, never what the notification said.
    public static func decide(_ r: ApprovalResolution, for p: PendingApproval?, nowMs: Double) -> LockScreenAnswer {
        guard let p else { return .gone }
        if let e = p.expiresAt, e <= nowMs { return .gone }
        guard p.actionHash != nil else { return .needsApp }
        if r == .deny { return .send }
        return r == .allowOnce && !ApprovalSensitivity.isSensitive(p) ? .send : .needsApp
    }

    /// The notification for a waiting card. Approve works in place only when the exact command is in the text the owner sees; otherwise it opens the app.
    public static func notice(_ a: ApprovalBody, pending p: PendingApproval?, detailsHidden: Bool, nowMs: Double) -> (approveHere: Bool, body: String) {
        let title = a.presentation?.title ?? a.title
        guard !detailsHidden, !ApprovalSensitivity.isSensitive(a), ApprovalDetail.canApprove(a), decide(.allowOnce, for: p, nowMs: nowMs) == .send else { return (false, title) }
        return (true, [title, ApprovalDetail.shown(a)?.text ?? a.summary].filter { !$0.isEmpty }.joined(separator: "\n"))
    }
}
