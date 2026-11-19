import Foundation

/// Offline cache: the newest `limit` entries per Bot and the Bot list, as JSON files in an injected directory.
public struct Cache: Sendable {
    public let directory: URL
    public let limit: Int

    public init(directory: URL, limit: Int = 200) {
        self.directory = directory; self.limit = limit
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    private func file(_ name: String) -> URL {
        // Ids are server-made, but never let one escape the directory.
        let safe = name.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" ? $0 : "_" }
        return directory.appendingPathComponent(String(safe) + ".json")
    }

    public func entries(agentId: String) -> [Entry] {
        guard let d = try? Data(contentsOf: file("entries-" + agentId)) else { return [] }
        return (try? JSONDecoder().decode([Entry].self, from: d)) ?? []
    }

    /// Stores the newest `limit` entries (by seq), oldest first.
    public func saveEntries(_ entries: [Entry], agentId: String) {
        let kept = Array(entries.sorted { $0.seq < $1.seq }.suffix(limit))
        if let d = try? JSONEncoder().encode(kept) { try? d.write(to: file("entries-" + agentId), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }

    public func agents() -> [Agent] {
        guard let d = try? Data(contentsOf: file("agents")) else { return [] }
        return (try? JSONDecoder().decode([Agent].self, from: d)) ?? []
    }
    public func saveAgents(_ agents: [Agent]) {
        if let d = try? JSONEncoder().encode(agents) { try? d.write(to: file("agents"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }

    public func crews() -> CrewsState? {
        guard let d = try? Data(contentsOf: file("crews")) else { return nil }
        return try? JSONDecoder().decode(CrewsState.self, from: d)
    }
    public func saveCrews(_ c: CrewsState) {
        if let d = try? JSONEncoder().encode(c) { try? d.write(to: file("crews"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }

    public func clear() { try? FileManager.default.removeItem(at: directory); try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
}
