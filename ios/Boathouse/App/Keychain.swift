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
    /// Mesh fields, all optional so older Keychain blobs still decode.
    var serverId: String? = nil
    /// Other addresses of this same server (mesh), tried when the current one is unreachable.
    var alternates: [URL]? = nil
    /// True for the server this phone paired with directly: it vouches for the rest of the mesh.
    var meshOrigin: Bool? = nil
    /// The owner's main server, as that server reports it.
    var main: Bool? = nil
    /// The same server, also after it moved to another of its addresses.
    func isSameServer(as other: Credentials) -> Bool { url == other.url || (serverId != nil && serverId == other.serverId) }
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
    /// Backends removed by hand; the mesh sync skips them. Optional so old blobs decode.
    var removed: [RemovedServer]? = nil
    /// Opened on launch instead of the last active server, when set and still saved.
    var defaultURL: URL? = nil
    var activeCreds: Credentials? { servers.first { $0.url == active } }
}

enum Keychain {
    private static let service = "boathouse.credentials"

    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    /// Set when the saved list could not be read (locked phone, denied). `save` refuses to write until a read succeeds, so an unread list is never replaced.
    private(set) static var unreadable = false
    private static func read<T: Decodable>(_ account: String, _ type: T.Type) -> StoredRead<T> {
        var q = query(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        return StoredRead.classify(status: status, data: out as? Data) { try? JSONDecoder().decode(T.self, from: $0) }
    }

    /// Reads the list; the pre-multi-server single `device` item is migrated into it once. Addresses the URL rule no longer allows are dropped.
    static func load() -> SavedServers {
        switch read("servers", SavedServers.self) {
        case .value(let l): unreadable = false; return sanitized(l)
        case .unreadable(let corrupt, let raw):
            if corrupt, let raw {
                // Undecodable bytes: keep them under another account, then start empty (the next save replaces the item, not the copy).
                var q = query("servers.unreadable"); q[kSecValueData as String] = raw
                q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                SecItemDelete(query("servers.unreadable") as CFDictionary)
                // Best effort: bytes that do not decode are of no use to the app, so a failed copy must not block pairing for good (the next save replaces them).
                _ = SecItemAdd(q as CFDictionary, nil)
                unreadable = false
                return SavedServers()
            }
            unreadable = true
            return SavedServers()
        case .missing:
            unreadable = false
            let legacy = read("device", Credentials.self)
            // A legacy item that exists but cannot be read (locked phone) is not "never paired": block saves until it can be.
            if case .unreadable(let corrupt, _) = legacy, !corrupt { unreadable = true; return SavedServers() }
            guard case .value(let old) = legacy else { return SavedServers() }
            let l = sanitized(SavedServers(active: old.url, servers: [old]))
            if save(l) { SecItemDelete(query("device") as CFDictionary) }
            return l
        }
    }

    /// Drops stored addresses the pairing rule refuses (an older build may have saved one) and anything that pointed at them.
    static func sanitized(_ l: SavedServers) -> SavedServers {
        var l = l
        l.servers = l.servers.filter { ServerBook.usable([$0.url]).count == 1 }.map { var c = $0; c.alternates = c.alternates.map(ServerBook.usable); return c }
        if let a = l.active, !l.servers.contains(where: { $0.url == a }) { l.active = nil }
        if let d = l.defaultURL, !l.servers.contains(where: { $0.url == d }) { l.defaultURL = nil }
        return l
    }

    @discardableResult
    static func save(_ l: SavedServers) -> Bool {
        guard !unreadable, let d = try? JSONEncoder().encode(l) else { return false }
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
