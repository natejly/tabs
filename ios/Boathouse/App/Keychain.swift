import BoathouseKit
import Foundation
import Security

struct Credentials: Codable, Equatable {
    var url: URL
    /// Empty = the server said the token is dead; the URL stays so re-pairing is one step.
    var token: String
    /// Optional so Keychain blobs written before token refresh still decode.
    var lastRefreshed: Date?
    var expiresAt: Date?
    /// The name this phone gives the backend (rename in Servers); nil = use the server's own name.
    var alias: String?
    /// The server's own name (GET /api/instance), kept so the list can name servers that are not connected.
    var instanceName: String?
    var displayName: String {
        // A bare tailnet name ("nates-macbook-pro.tail912433.ts.net") reads as its first label.
        let host = url.host.map { $0.hasSuffix(".ts.net") ? String($0.split(separator: ".").first ?? "") : $0 }
        return nameOr(alias, instanceName, host, url.absoluteString)
    }
}

/// Every paired server (URL + device token) and which one is active, in one Keychain item: this device only, never synced, readable after first unlock.
struct SavedServers: Codable, Equatable {
    var active: URL?
    var servers: [Credentials] = []
    var activeCreds: Credentials? { servers.first { $0.url == active } }
}

enum Keychain {
    private static let service = "boathouse.credentials"

    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private static func read<T: Decodable>(_ account: String, _ type: T.Type) -> T? {
        var q = query(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return try? JSONDecoder().decode(T.self, from: d)
    }

    /// Reads the list; the pre-multi-server single `device` item is migrated into it once.
    static func load() -> SavedServers {
        if let l = read("servers", SavedServers.self) { return l }
        guard let old = read("device", Credentials.self) else { return SavedServers() }
        let l = SavedServers(active: old.url, servers: [old])
        if save(l) { SecItemDelete(query("device") as CFDictionary) }
        return l
    }

    @discardableResult
    static func save(_ l: SavedServers) -> Bool {
        guard let d = try? JSONEncoder().encode(l) else { return false }
        // Update in place: delete-then-add would lose every paired server if the add failed.
        let u = SecItemUpdate(query("servers") as CFDictionary, [kSecValueData as String: d] as CFDictionary)
        if u == errSecSuccess { return true }
        guard u == errSecItemNotFound else { return false }
        var q = query("servers")
        q[kSecValueData as String] = d
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        q[kSecAttrSynchronizable as String] = false
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
}
