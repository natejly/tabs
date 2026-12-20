import Foundation
import Security

/// The result of reading a stored item: a stored `nil` and a failed read are different things (a locked phone must not look like "never paired").
public enum StoredRead<T> {
    case value(T)
    /// The Keychain has no such item.
    case missing
    /// The item exists (or may exist) but could not be read or decoded. `corrupt` = the bytes were read and do not decode; false = the read itself failed (locked, denied).
    case unreadable(corrupt: Bool, raw: Data?)

    /// Maps a `SecItemCopyMatching` answer.
    public static func classify(status: OSStatus, data: Data?, decode: (Data) -> T?) -> StoredRead<T> {
        if status == errSecItemNotFound { return .missing }
        guard status == errSecSuccess else { return .unreadable(corrupt: false, raw: nil) }
        guard let data else { return .unreadable(corrupt: false, raw: nil) }
        if let v = decode(data) { return .value(v) }
        return .unreadable(corrupt: true, raw: data)
    }
}

public extension ServerBook {
    /// Only the stored addresses the current URL rule allows: an older build may have saved one the rule now refuses.
    static func usable(_ urls: [URL]) -> [URL] { urls.filter(PairingInput.isAllowed) }
}

/// A Live Activity asks for an Apple push token only when the build was signed with the push entitlement (`BoathouseLiveActivityPush` in Info.plist).
public enum LiveActivityPush {
    public static func enabled(infoValue: Any?) -> Bool {
        if let b = infoValue as? Bool { return b }
        guard let s = infoValue as? String else { return false }
        return ["yes", "true", "1"].contains(s.trimmingCharacters(in: .whitespaces).lowercased())
    }
}

/// What a notification says while the phone is locked.
public enum NotificationPrivacy {
    public static let placeholder = "Open Boathouse to see it."
    public static func body(_ body: String, hideWhileLocked: Bool, locked: Bool) -> String { hideWhileLocked && locked ? placeholder : body }
}

/// The approval sheet's detail line: what the card carries, with an explicit mark where anything is hidden.
public enum ApprovalDetail {
    public static let phoneLimit = 600
    public static let cutMarker = "[Cut. Open it on your Mac to read all of it.]"

    /// The text to draw (nil when the card has none) and whether any of it is hidden: cut by the server (`detailCut`) or by the phone's own limit.
    public static func shown(_ a: ApprovalBody) -> (text: String, cut: Bool)? {
        guard let raw = [a.detail, a.command].compactMap({ $0 }).first(where: { !$0.isEmpty }) else { return a.detailCut == true ? (cutMarker, true) : nil }
        // Unicode scalars, not Characters: a run of combining marks is one Character and would slip past the limit.
        let scalars = raw.unicodeScalars
        let phoneCut = scalars.count > phoneLimit
        let cut = phoneCut || a.detailCut == true
        return (cut ? String(String.UnicodeScalarView(scalars.prefix(phoneLimit))) + "\n" + cutMarker : raw, cut)
    }

    /// Approve is offered only when the whole action is on screen.
    public static func canApprove(_ a: ApprovalBody) -> Bool { !(shown(a)?.cut ?? false) }

    /// Same rule for a card that is only the pending-list row (no `ApprovalBody`).
    public static func canApprove(detail: String?, command: String?, serverCut: Bool) -> Bool {
        if serverCut { return false }
        return !([detail, command].compactMap { $0 }.contains { $0.unicodeScalars.count > phoneLimit })
    }
}

public extension ApprovalDetail {
    /// The line a card shows in place of its Approve and Always allow buttons when part of the action is hidden.
    static let cutNote = "Part of this is cut. Open it on your Mac to read all of it before approving."
}

/// A pair or join link anyone can send or show: held until the owner says yes, then released once. Nothing pairs without `confirm()`.
public struct LinkGate: Sendable {
    public private(set) var pending: DeepLink?
    public init() {}
    /// Returns the link when it may be acted on at once; pair and join links are held (nil) instead.
    public mutating func receive(_ link: DeepLink) -> DeepLink? {
        if link.pairingTargets != nil { pending = link; return nil }
        return link
    }
    /// The held link, once, after the owner tapped Pair.
    public mutating func confirm() -> DeepLink? { defer { pending = nil }; return pending }
    public mutating func cancel() { pending = nil }
}
