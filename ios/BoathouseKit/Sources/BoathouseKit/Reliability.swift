import Foundation

// Pure pieces of the connection logic, kept out of AppState so they run in tests (and on any platform).

/// Where the live stream resumes from. It moves only when a frame from the stream has been applied, never because a REST
/// page (a chat's transcript) was loaded: a page for Bot A says nothing about what Bot B missed while the stream was down.
public struct StreamCursor: Equatable, Sendable {
    public private(set) var value: Int
    public init(_ value: Int = 0) { self.value = value }

    /// Advances to `seq` when it is newer; returns whether it moved.
    @discardableResult
    public mutating func advance(toAtLeast seq: Int) -> Bool {
        guard seq > value else { return false }
        value = seq
        return true
    }
    public mutating func reset() { value = 0 }

    private static func file(_ dir: URL) -> URL { dir.appendingPathComponent("stream-cursor.json") }
    public static func load(from dir: URL) -> StreamCursor {
        guard let d = try? Data(contentsOf: file(dir)), let o = try? JSONDecoder().decode([String: Int].self, from: d), let v = o["seq"], v > 0 else { return StreamCursor() }
        return StreamCursor(v)
    }
    public func save(to dir: URL) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let d = try? JSONEncoder().encode(["seq": value]) { try? d.write(to: Self.file(dir), options: .atomic) }
    }
}

/// Which SSE events the app understands. `resync` means the server dropped rows older than its replay cap: `since` can no
/// longer be trusted and the transcripts must be fetched again.
public enum StreamEvent {
    public static let resync = "resync"
    public static let known: Set<String> = ["entry", "agent", "activity", "crews", "crewfloor", "canvas", "settings"]
    /// Heartbeats and events from a newer server that this app does not know: ignored, not an error.
    public static func isIgnorable(_ name: String) -> Bool { name != resync && !known.contains(name) }
}

/// Merging a freshly fetched page into a cached chat.
public enum TranscriptSync {
    /// After a resync the cached list may have a hole (entries the stream skipped). Keep only what is contiguous with the
    /// fresh newest page (cached entries at or after the page's first seq) and let `loadOlder` page back up from there.
    /// `held` is the list as it was when the page was asked for. The page is at least as new, so what was held is taken from
    /// the page alone: after a switch to a backup the server has fewer messages, or others under the same seq. Only what
    /// arrived since then is kept beside it.
    public static func reload(existing: [Entry], page: [Entry], held: [Entry] = []) -> [Entry] {
        let old = Dictionary(held.map { ($0.entryId, $0.updatedSeq) }, uniquingKeysWith: { a, _ in a })
        let kept = existing.filter { old[$0.entryId] != $0.updatedSeq }
        guard let first = page.map(\.seq).min() else { return kept }
        return upsertEntries(kept.filter { $0.seq >= first }, page)
    }

    /// Is the cached list from other data than the server has now? The page is its newest entries whole, so one that was
    /// held and falls in the page's range, but is not in it, tells. A phone that was away gets no resync for that.
    public static func isFromOtherData(held: [Entry], page: [Entry]) -> Bool {
        let first = page.map(\.seq).min() ?? .min, ids = Set(page.map(\.entryId))
        return held.contains { $0.seq >= first && !ids.contains($0.entryId) }
    }
}

/// Chats whose cached transcript may have a hole until their next full page arrives.
public struct StaleChats: Equatable, Sendable {
    public private(set) var ids = Set<String>()
    public init() {}
    public mutating func markAll(_ chats: some Sequence<String>) { ids.formUnion(chats) }
    /// True once per mark: the caller replaces the cached list instead of merging into it.
    public mutating func consume(_ id: String) -> Bool { ids.remove(id) != nil }
    public mutating func clear() { ids = [] }
}

/// When the stream's backoff counter goes back to zero.
public enum ReconnectPolicy {
    /// A connection that survived `stableAfter` seconds was healthy; one that dropped sooner (a server that answers 200 and
    /// closes) keeps counting, so the retries slow down instead of hammering at 1 s forever.
    public static func nextAttempt(after attempt: Int, connectedFor seconds: TimeInterval, stableAfter: TimeInterval = 10) -> Int {
        seconds >= stableAfter ? 0 : attempt + 1
    }
}

/// What the network path did between two updates (NWPathMonitor reports one per change).
public struct NetworkPath: Equatable, Sendable {
    public var online: Bool
    /// Interface kinds in use ("wifi", "cellular", "wired", "other"), sorted.
    public var interfaces: [String]
    public var expensive: Bool
    public init(online: Bool, interfaces: [String] = [], expensive: Bool = false) { self.online = online; self.interfaces = interfaces.sorted(); self.expensive = expensive }

    public enum Change: Equatable, Sendable {
        /// Nothing that matters to a socket.
        case none
        case lost
        /// Back online: everything restarts.
        case restored
        /// Still online but over a different route (Wi-Fi to cellular, Tailscale interface change): the old socket is dead or about to be.
        case switched
    }

    public static func change(from old: NetworkPath, to new: NetworkPath) -> Change {
        switch (old.online, new.online) {
        case (true, false): return .lost
        case (false, true): return .restored
        case (false, false): return .none
        case (true, true): return old.interfaces != new.interfaces || old.expensive != new.expensive ? .switched : .none
        }
    }
}

/// Retries an operation on transient failures only.
public enum Retry {
    /// `attempts` tries in all; between them waits `delay(n)` seconds (n = 0 for the first wait). Anything not transient, and the last failure, is thrown.
    public static func run<T>(attempts: Int, delay: (Int) -> TimeInterval = { Backoff.delay(attempt: $0, base: 1, cap: 8) }, sleep: (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }, isRetryable: (Error) -> Bool = { ($0 as? APIError)?.isTransient == true }, _ op: (_ attempt: Int) async throws -> T) async throws -> T {
        var n = 0
        while true {
            do { return try await op(n) }
            catch {
                n += 1
                if n >= attempts || !isRetryable(error) || Task.isCancelled { throw error }
                await sleep(delay(n - 1))
            }
        }
    }
}
