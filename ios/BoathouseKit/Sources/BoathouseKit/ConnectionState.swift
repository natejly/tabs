import Foundation

public enum ConnectionBanner: Equatable, Sendable {
    case none, offline, hostUnreachable, serverDown, unpaired
    /// The live stream dropped and the app is retrying. Not blocking: sends fall back to the outbox.
    case reconnecting

    public var message: String? {
        switch self {
        case .none: return nil
        case .offline: return "No network"
        case .hostUnreachable: return "Open Tailscale and connect"
        case .serverDown: return "Boathouse isn't running on your Mac"
        case .unpaired: return "This phone was unpaired"
        case .reconnecting: return "Reconnecting…"
        }
    }

    /// The one-line copy naming the backend: "Can't reach sliger-ubuntu. Retrying in 4s" (`retryIn` seconds, when a retry is scheduled).
    public func message(server: String, retryIn: Int? = nil) -> String? {
        let n = server.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return message }
        switch self {
        case .serverDown, .hostUnreachable: return "Can't reach \(n)." + (retryIn.map { " Retrying in \(max(0, $0))s" } ?? "")
        case .reconnecting: return "Reconnecting to \(n)…"
        default: return message
        }
    }

    /// Offers Retry now and Switch backend.
    public var isUnreachable: Bool { self == .serverDown || self == .hostUnreachable }

    /// Writes (approvals, sends) are disabled in every state but `.none`.
    public var canWrite: Bool { self == .none || self == .reconnecting }
}

public enum Connection {
    /// Order from the design: no network, host unreachable, server down, 401. `nil` = not probed yet (treated as fine).
    public static func banner(pathOK: Bool, hostReachable: Bool?, healthOK: Bool?, unauthorized: Bool, reconnecting: Bool = false) -> ConnectionBanner {
        if !pathOK { return .offline }
        if hostReachable == false { return .hostUnreachable }
        if healthOK == false { return .serverDown }
        if unauthorized { return .unpaired }
        return reconnecting ? .reconnecting : .none
    }

    /// Could not even reach the host (tailnet down) versus the host answered with an error (server down behind `tailscale serve`).
    public static func hostReachable(afterHealthFailure e: Error) -> Bool {
        if case APIError.server = e { return true }
        if case APIError.unauthorized = e { return true }
        return false
    }
}
