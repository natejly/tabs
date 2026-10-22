import Foundation

public enum ConnectionBanner: Equatable, Sendable {
    case none, offline, hostUnreachable, serverDown, unpaired

    public var message: String? {
        switch self {
        case .none: return nil
        case .offline: return "No network"
        case .hostUnreachable: return "Open Tailscale and connect"
        case .serverDown: return "Boathouse isn't running on your Mac"
        case .unpaired: return "This phone was unpaired"
        }
    }

    /// Writes (approvals, sends) are disabled in every state but `.none`.
    public var canWrite: Bool { self == .none }
}

public enum Connection {
    /// Order from the design: no network, host unreachable, server down, 401. `nil` = not probed yet (treated as fine).
    public static func banner(pathOK: Bool, hostReachable: Bool?, healthOK: Bool?, unauthorized: Bool) -> ConnectionBanner {
        if !pathOK { return .offline }
        if hostReachable == false { return .hostUnreachable }
        if healthOK == false { return .serverDown }
        if unauthorized { return .unpaired }
        return .none
    }

    /// Could not even reach the host (tailnet down) versus the host answered with an error (server down behind `tailscale serve`).
    public static func hostReachable(afterHealthFailure e: Error) -> Bool {
        if case APIError.server = e { return true }
        if case APIError.unauthorized = e { return true }
        return false
    }
}
