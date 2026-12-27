import Foundation

/// A backend the owner removed by hand. `syncMesh` skips it, so discovery never brings it back.
public struct RemovedServer: Codable, Equatable, Sendable {
    public var serverId: String?
    public var url: URL
    public init(serverId: String? = nil, url: URL) { self.serverId = serverId; self.url = url }
}

/// The minimal view of a saved server the list rules need.
public struct BookEntry: Equatable, Sendable {
    public var url: URL
    public var serverId: String?
    public init(url: URL, serverId: String? = nil) { self.url = url; self.serverId = serverId }
}

/// Pure rules for the saved-server list: tombstones, the default, and who becomes active when one is removed.
public enum ServerBook {
    /// Tombstones after removing `e` (addresses = every URL the server was known by); one per server, newest wins.
    public static func removing(_ e: BookEntry, addresses: [URL] = [], from tombstones: [RemovedServer]) -> [RemovedServer] {
        let urls = [e.url] + addresses
        var out = tombstones.filter { t in !(urls.contains(t.url) || (e.serverId != nil && t.serverId == e.serverId)) }
        for u in urls where !out.contains(where: { $0.url == u }) {
            out.append(RemovedServer(serverId: e.serverId, url: u))
        }
        return out
    }

    /// True when the server id, or any of its URLs, matches a tombstone.
    public static func isRemoved(serverId: String?, urls: [URL], in tombstones: [RemovedServer]) -> Bool {
        tombstones.contains { t in
            urls.contains(t.url) || (serverId != nil && t.serverId == serverId)
        }
    }

    /// Re-pairing or adding by hand lifts the tombstones for that URL, and for that server id once known.
    public static func clearing(url: URL, serverId: String? = nil, from tombstones: [RemovedServer]) -> [RemovedServer] {
        tombstones.filter { t in !(t.url == url || (serverId != nil && t.serverId == serverId)) }
    }

    /// Who to try as the new active server after `removed` goes, in list order.
    public static func nextCandidates(afterRemoving removed: URL, in urls: [URL]) -> [URL] {
        urls.filter { $0 != removed }
    }

    /// The default survives removing others, and clears when it is the one removed.
    public static func defaultAfterRemoving(_ removed: URL, current: URL?) -> URL? {
        current == removed ? nil : current
    }

    /// Which server launch opens: the default when it is still saved, else the last active one.
    public static func launchURL(active: URL?, defaultURL: URL?, saved: [URL]) -> URL? {
        if let d = defaultURL, saved.contains(d) { return d }
        return active
    }
}
