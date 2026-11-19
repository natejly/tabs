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

public struct ChromeOrigin: Codable, Equatable, Identifiable, Sendable {
    public var site: String
    public var cookies: Int
    public var lastUsed: Double
    public var hosts: [String]
    public var id: String { site }
}
public struct ChromeProfile: Codable, Equatable, Sendable { public var dir: String; public var name: String }
public struct ChromeOrigins: Codable, Equatable, Sendable {
    public var machine: String?
    public var profiles: [ChromeProfile]
    public var origins: [ChromeOrigin]
}
public struct ChromeImportResult: Codable, Equatable, Sendable { public var imported: [String: Int]; public var skipped: [String: Int] }
private struct ChromeImportBody: Encodable { var agentId: String; var sites: [String]; var profile: String?; var expiry: String; var allowSensitive: [String] }

public enum ChromeExpiry: String, CaseIterable, Identifiable, Sendable {
    case day = "1d", week = "7d", month = "30d", cookies
    public var id: String { rawValue }
    public static let `default`: ChromeExpiry = .week
    public var title: String {
        switch self { case .day: return "1 day"; case .week: return "7 days"; case .month: return "30 days"; case .cookies: return "Until the cookies expire" }
    }
}

/// The pure side of the Logins list and the import sheet.
public enum LoginsModel {
    public static let approveOnMac = "Approve on your Mac"
    public static let keychainNote = "macOS will ask on your Mac to let Boathouse read \"Chrome Safe Storage\". Click Allow there. Only cookies are copied, and their values are never shown."
    public static let sensitiveNote = "With this login the Bot could move money or reset other accounts. It lasts at most 1 day, whatever you choose."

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
    public static func needsRenew(_ l: ChromeLogin) -> Bool { l.status == "expired" || l.status == "missing" }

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

    private static let sensitive: Set<String> = [
        "apple.com", "icloud.com", "microsoftonline.com", "live.com", "okta.com", "auth0.com", "onelogin.com", "duosecurity.com",
        "1password.com", "bitwarden.com", "lastpass.com",
        "paypal.com", "venmo.com", "stripe.com", "chase.com", "bankofamerica.com", "wellsfargo.com", "capitalone.com", "americanexpress.com",
        "schwab.com", "fidelity.com", "vanguard.com", "robinhood.com", "coinbase.com",
    ]
    /// Mirrors `isSensitiveSite` in the protocol package. The server enforces it either way.
    public static func isSensitive(_ site: String) -> Bool {
        var s = site.lowercased()
        if s.hasPrefix(".") { s.removeFirst() }
        if sensitive.contains(where: { s == $0 || s.hasSuffix(".\($0)") }) { return true }
        return s.range(of: "bank|credit|invest|broker|wallet|pay\\b", options: .regularExpression) != nil
    }

    /// Import is allowed when something is chosen and every sensitive site has its own name typed.
    public static func canImport(chosen: [String], typed: [String: String]) -> Bool {
        !chosen.isEmpty && chosen.allSatisfy { !isSensitive($0) || typed[$0]?.trimmingCharacters(in: .whitespaces) == $0 }
    }
    public static func sensitiveChosen(_ chosen: [String]) -> [String] { chosen.filter(isSensitive) }
    public static func importLabel(_ n: Int, waiting: Bool) -> String { waiting ? approveOnMac : "Import \(n) site\(n == 1 ? "" : "s")" }
    public static func resultLines(_ r: ChromeImportResult) -> [String] {
        r.imported.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value) cookie\($0.value == 1 ? "" : "s") copied" }
            + r.skipped.filter { $0.value > 0 }.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value) could not be read and was left out" }
    }
}

extension BoathouseAPI {
    /// GET /api/chromeimport/grants/all: every Bot's logins.
    public func chromeLogins() async throws -> [ChromeLogin] { try await call("GET", "/api/chromeimport/grants/all") }
    /// DELETE /api/chromeimport/grants/:id
    public func revokeChromeLogin(_ id: String) async throws { let _: Empty = try await call("DELETE", "/api/chromeimport/grants/\(id)") }
    /// GET /api/chromeimport/origins: what Chrome on the Mac offers. Asks nothing of the Mac yet.
    public func chromeOrigins(profile: String? = nil) async throws -> ChromeOrigins { try await call("GET", "/api/chromeimport/origins", query: ["profile": profile]) }
    /// POST /api/chromeimport/import. Slow: the Mac shows its Keychain prompt, so the timeout is long.
    public func chromeImport(agentId: String, sites: [String], expiry: ChromeExpiry, profile: String? = nil) async throws -> ChromeImportResult {
        let body = ChromeImportBody(agentId: agentId, sites: sites, profile: profile, expiry: expiry.rawValue, allowSensitive: LoginsModel.sensitiveChosen(sites))
        let data = try await perform(request("POST", "/api/chromeimport/import", body: JSONEncoder().encode(body), timeout: 180))
        do { return try JSONDecoder().decode(ChromeImportResult.self, from: data) } catch { throw APIError.decoding("\(error)") }
    }
}
