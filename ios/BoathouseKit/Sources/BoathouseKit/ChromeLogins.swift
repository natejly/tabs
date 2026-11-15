import Foundation

// Settings > Logins: the logins imported from Chrome into each Bot's computer (desktop `ChromeLogins.tsx`, `lib/chromeimport.ts`). Never any cookie value.

public struct ChromeLogin: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var agentId: String
    public var agentName: String
    public var site: String
    public var source: String // "chrome" | "box-signin"
    public var status: String // "active" | "expired" | "missing" | "revoking"
    public var importedAt: Double
    public var expiresAt: Double?
    public var cookieCount: Int
}

/// The pure side of the Logins list.
public enum LoginsModel {
    public struct Group: Equatable, Sendable { public var agentId: String; public var agentName: String; public var rows: [ChromeLogin] }

    /// Rows grouped by Bot (A-Z), sites A-Z inside.
    public static func groups(_ rows: [ChromeLogin]) -> [Group] {
        let made: [Group] = Dictionary(grouping: rows, by: \.agentId).map { (id: String, rs: [ChromeLogin]) -> Group in
            let sortedRows: [ChromeLogin] = rs.sorted { $0.site.localizedCompare($1.site) == .orderedAscending }
            return Group(agentId: id, agentName: rs[0].agentName, rows: sortedRows)
        }
        return made.sorted { $0.agentName.localizedCompare($1.agentName) == .orderedAscending }
    }

    public static func sourceLabel(_ l: ChromeLogin) -> String { l.source == "box-signin" ? "Signed in on the Bot's computer" : "From your Mac" }

    /// "Expires in 6 days" / "Expired" / "Signed out" / "Removing". `now` is in milliseconds.
    public static func status(_ l: ChromeLogin, now: Double) -> String {
        switch l.status {
        case "expired": return "Expired"
        case "missing": return "Signed out"
        case "revoking": return "Removing"
        default:
            guard let at = l.expiresAt else { return "No expiry" }
            let ms = at - now
            if ms <= 0 { return "Expired" }
            let (n, unit) = ms >= 86_400_000 ? (Int(ms / 86_400_000), "day") : ms >= 3_600_000 ? (Int(ms / 3_600_000), "hour") : (max(1, Int(ms / 60_000)), "minute")
            return "Expires in \(n) \(unit)\(n == 1 ? "" : "s")"
        }
    }
    public static func line(_ l: ChromeLogin, now: Double) -> String { "\(sourceLabel(l)) · \(status(l, now: now))" }

}

extension BoathouseAPI {
    /// GET /api/chromeimport/grants/all: every Bot's logins.
    public func chromeLogins() async throws -> [ChromeLogin] { try await call("GET", "/api/chromeimport/grants/all") }
    /// DELETE /api/chromeimport/grants/:id
    public func revokeChromeLogin(_ id: String) async throws { let _: Empty = try await call("DELETE", "/api/chromeimport/grants/\(id)") }
}
