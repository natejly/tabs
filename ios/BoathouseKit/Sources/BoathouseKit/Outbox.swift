import Foundation

public struct OutboxFile: Codable, Equatable, Sendable {
    /// The stored copy's name: numbered, so two files with one name can sit in one folder.
    public var name: String
    public var mime: String
    /// The name the owner picked (nil in a queue saved by an older version).
    public var original: String?
    public init(name: String, mime: String, original: String? = nil) { self.name = name; self.mime = mime; self.original = original }
    /// What the server and the Bot are told: never the stored copy's number.
    public var shown: String { original ?? name.replacingOccurrences(of: #"^\d+-"#, with: "", options: .regularExpression) }
}

public struct OutboxItem: Codable, Equatable, Sendable, Identifiable {
    public var messageId: String
    public var agentId: String
    public var text: String
    public var images: [ImageInput]
    public var attachmentFiles: [OutboxFile]
    /// Already uploaded on an earlier replay (so a retry after a failed send does not upload twice).
    public var uploaded: [AttachmentRef]
    public var createdAt: Double
    /// Set when the server refused it (not for a dropped connection); the bubble shows it with Retry and Delete.
    public var lastError: String?
    public var replyTo: String?
    /// How the first attempt goes ("send", "steer" or "queue"). Every later attempt queues: a replay must never steer a turn that started while the phone was away. nil (older files) = queue.
    public var mode: String?
    /// Times a send was started (written before the request, so a kill mid-request still counts). 0 = never attempted: the bubble says "Sending".
    public var attempts: Int
    /// Consecutive transient failures (any kind); drives the backoff.
    public var failures: Int
    /// Consecutive 5xx/408/429 answers; at `Outbox.maxServerFailures` the item is parked as failed instead of blocking its chat forever.
    public var serverFailures: Int
    /// Earliest next automatic attempt (ms epoch); nil = now.
    public var nextAttemptAt: Double?
    public var id: String { messageId }

    public init(messageId: String, agentId: String, text: String, images: [ImageInput] = [], attachmentFiles: [OutboxFile] = [], uploaded: [AttachmentRef] = [], createdAt: Double, lastError: String? = nil, replyTo: String? = nil, mode: String? = nil, attempts: Int = 0, failures: Int = 0, serverFailures: Int = 0, nextAttemptAt: Double? = nil) {
        self.messageId = messageId; self.agentId = agentId; self.text = text; self.images = images; self.attachmentFiles = attachmentFiles; self.uploaded = uploaded
        self.createdAt = createdAt; self.lastError = lastError; self.replyTo = replyTo; self.mode = mode
        self.attempts = attempts; self.failures = failures; self.serverFailures = serverFailures; self.nextAttemptAt = nextAttemptAt
    }

    private enum CodingKeys: String, CodingKey { case messageId, agentId, text, images, attachmentFiles, uploaded, createdAt, lastError, replyTo, mode, attempts, failures, serverFailures, nextAttemptAt }

    /// Tolerant: a field added later (or missing from an older file) takes its default instead of dropping the whole message.
    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        messageId = try c.decode(String.self, forKey: .messageId)
        agentId = try c.decode(String.self, forKey: .agentId)
        text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        images = try c.decodeIfPresent([ImageInput].self, forKey: .images) ?? []
        attachmentFiles = try c.decodeIfPresent([OutboxFile].self, forKey: .attachmentFiles) ?? []
        uploaded = try c.decodeIfPresent([AttachmentRef].self, forKey: .uploaded) ?? []
        createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
        lastError = try c.decodeIfPresent(String.self, forKey: .lastError)
        replyTo = try c.decodeIfPresent(String.self, forKey: .replyTo)
        mode = try c.decodeIfPresent(String.self, forKey: .mode)
        attempts = try c.decodeIfPresent(Int.self, forKey: .attempts) ?? 0
        failures = try c.decodeIfPresent(Int.self, forKey: .failures) ?? 0
        serverFailures = try c.decodeIfPresent(Int.self, forKey: .serverFailures) ?? 0
        nextAttemptAt = try c.decodeIfPresent(Double.self, forKey: .nextAttemptAt)
    }
}

/// Written when `outbox.json` could not be read in full: the original is kept next to it and the app says so.
public struct OutboxRecovery: Equatable, Sendable {
    public var backup: URL
    public var recovered: Int
    public var lost: Int
}

/// What one replay did.
public struct ReplayReport: Equatable, Sendable {
    public var sent: [String] = []
    /// The server said 401: stop and flag the phone as unpaired; the messages stay queued.
    public var unauthorized = false
    /// A send ended with no answer from the server (offline, timeout): the rest waits.
    public var offline = false
}

/// How `deliver` ended for one message.
public enum Delivery: Equatable, Sendable {
    case sent
    /// Still in the outbox (offline, behind earlier messages, server error): it goes out by itself.
    case queued
    /// The server refused it for good; the item was removed and the caller restores the draft.
    case refused(String)
    /// The server said 401. The message stays queued; the app flags the phone as unpaired.
    case unauthorized
}

/// The outbox as the UI sees it. `version` rises on every change so a stale snapshot that arrives late can be ignored.
public struct OutboxSnapshot: Equatable, Sendable {
    public var version: Int
    public var items: [OutboxItem]
    /// Message ids with a request in flight right now.
    public var sending: Set<String>
    public init(version: Int, items: [OutboxItem], sending: Set<String>) { self.version = version; self.items = items; self.sending = sending }
}

/// What the bubble for an unsent message should say.
public enum OutboxBubbleState: Equatable, Sendable {
    case sending
    case waiting(String)
    case failed(String?)
}

public enum OutboxReconcile {
    /// Ids of items whose message id is the entry id of a user message: the server has them.
    public static func landed(_ items: [OutboxItem], in entries: [Entry]) -> [String] {
        var users = Set<String>()
        for e in entries { if case .userMessage = e.body { users.insert(e.entryId) } }
        return items.map(\.messageId).filter { users.contains($0) }
    }

    public static func state(_ item: OutboxItem, sending: Bool, canWrite: Bool) -> OutboxBubbleState {
        if let err = item.lastError { return .failed(err) }
        if sending { return .sending }
        if item.failures >= Outbox.showFailedAfter { return .failed(nil) } // still retries by itself; the UI offers Retry/Delete
        if !canWrite { return .waiting("Waiting for connection") }
        if item.attempts == 0 { return .sending } // just added, being handed to the sender now
        return .waiting("Waiting to send") // restored after a kill, or between retries
    }
}

/// What a replay needs from the network; `BoathouseAPI` conforms (OutboxSenderAPI.swift).
public protocol OutboxSender: Sendable {
    func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef
    func send(_ request: SendPromptRequest) async throws
}

/// Every message the owner sends goes through here: written to disk first, then sent, then removed once the server has it.
/// So a kill, crash or dead link at any point loses nothing; the `messageId` is the server's idempotency key, so a send that
/// reached the server but whose answer was lost is harmless to repeat. Replay is ordered per Bot (a new message never
/// overtakes an earlier one for the same chat), uploads first, then `sendPrompt`.
///
/// Failures: no answer from the server (offline, timeout) stops the replay and backs off; a 5xx/408/429 backs off that chat's
/// queue and after `maxServerFailures` parks the message as failed; any other 4xx marks the message failed (Retry/Delete)
/// and the rest carries on.
public actor Outbox {
    /// Server answered 5xx/408/429 this many times in a row: park the message (shown with Retry and Delete).
    public static let maxServerFailures = 8
    /// Consecutive transient failures after which the bubble shows Not delivered / Retry / Delete.
    public static let showFailedAfter = 3
    static let backoffBase: Double = 2
    static let backoffCap: Double = 120

    private let directory: URL
    private var list: [OutboxItem]
    private let recoveryReport: OutboxRecovery?
    private var replaying = false
    private var rerun = false
    private var rerunIgnoringBackoff = false
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private let random: @Sendable () -> Double
    private var version = 0
    private var sending = Set<String>()
    private var observer: (@Sendable (OutboxSnapshot) -> Void)?

    public init(directory: URL, random: @escaping @Sendable () -> Double = { Double.random(in: 0..<1) }) {
        self.directory = directory
        self.random = random
        try? FileManager.default.createDirectory(at: directory.appendingPathComponent("files"), withIntermediateDirectories: true)
        let loaded = Self.load(directory)
        list = loaded.items
        recoveryReport = loaded.recovery
    }

    /// Reads outbox.json item by item. A file that is not a list, or items that do not decode, are not silently dropped: the
    /// original is copied to `outbox.corrupt-<time>.json` (kept) and the readable items carry on.
    private static func load(_ dir: URL) -> (items: [OutboxItem], recovery: OutboxRecovery?) {
        let file = dir.appendingPathComponent("outbox.json")
        guard let data = try? Data(contentsOf: file) else { return ([], nil) }
        struct Lossy: Decodable { let item: OutboxItem?; init(from d: Decoder) throws { item = try? OutboxItem(from: d) } }
        let lossy = try? JSONDecoder().decode([Lossy].self, from: data)
        let items = lossy?.compactMap(\.item) ?? []
        let total = lossy?.count
        if let total, total == items.count { return (items, nil) }
        let stamp = Int(Date().timeIntervalSince1970)
        var backup = dir.appendingPathComponent("outbox.corrupt-\(stamp).json")
        var n = 1
        while FileManager.default.fileExists(atPath: backup.path) { backup = dir.appendingPathComponent("outbox.corrupt-\(stamp)-\(n).json"); n += 1 }
        try? data.write(to: backup, options: .atomic)
        // an unreadable file counts as one lost item at least, so the app always has something to say
        return (items, OutboxRecovery(backup: backup, recovered: items.count, lost: max(1, (total ?? 1) - items.count)))
    }

    /// Set when the file on disk was damaged at load; nil otherwise.
    public func recovery() -> OutboxRecovery? { recoveryReport }

    /// Unsent messages (not failed ones) in a store directory that is not open, for "this server still has N unsent messages".
    public static func pendingCount(in directory: URL) -> Int {
        let f = directory.appendingPathComponent("outbox.json")
        guard let d = try? Data(contentsOf: f) else { return 0 }
        struct Lossy: Decodable { let item: OutboxItem?; init(from d: Decoder) throws { item = try? OutboxItem(from: d) } }
        return ((try? JSONDecoder().decode([Lossy].self, from: d)) ?? []).compactMap(\.item).count
    }

    public func items() -> [OutboxItem] { list }

    public func snapshot() -> OutboxSnapshot { OutboxSnapshot(version: version, items: list, sending: sending) }

    /// Calls `f` now and after every change.
    public func observe(_ f: @escaping @Sendable (OutboxSnapshot) -> Void) {
        observer = f
        f(snapshot())
    }

    private func changed() {
        version += 1
        observer?(snapshot())
    }

    /// The server stores the owner's message under its message id, so any copy of that entry (stream, REST page or cache)
    /// means it was delivered: drop it from the outbox.
    @discardableResult
    public func reconcile(with entries: [Entry]) -> [String] {
        let ids = OutboxReconcile.landed(list, in: entries)
        if ids.isEmpty { return [] }
        let gone = Set(ids)
        list.removeAll { gone.contains($0.messageId) }
        for id in ids { try? FileManager.default.removeItem(at: filesDir(id)) }
        save()
        return ids
    }

    /// `files`: (name, mime, local file) copies are kept inside the outbox directory.
    @discardableResult
    public func add(agentId: String, text: String, images: [ImageInput] = [], files: [(name: String, mime: String, url: URL)] = [], messageId: String = UUID().uuidString, replyTo: String? = nil, mode: SendPromptRequest.Mode = .queue, now: Date = Date()) -> OutboxItem {
        var stored: [OutboxFile] = []
        let dir = filesDir(messageId)
        if !files.isEmpty { try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
        for (i, f) in files.enumerated() {
            let name = "\(i)-\(Self.clean(f.name))"
            try? FileManager.default.copyItem(at: f.url, to: dir.appendingPathComponent(name))
            stored.append(OutboxFile(name: name, mime: f.mime, original: f.name))
        }
        let item = OutboxItem(messageId: messageId, agentId: agentId, text: text, images: images, attachmentFiles: stored, createdAt: now.timeIntervalSince1970 * 1000, replyTo: replyTo, mode: Self.name(mode))
        list.append(item)
        save()
        if replaying { rerun = true } // the running pass walks a snapshot of ids; make it look again
        return item
    }

    public func remove(messageId: String) {
        list.removeAll { $0.messageId == messageId }
        try? FileManager.default.removeItem(at: filesDir(messageId))
        save()
    }

    /// Clears a failure so the next replay tries again (Retry button).
    public func retry(messageId: String) {
        if let i = list.firstIndex(where: { $0.messageId == messageId }) {
            list[i].lastError = nil; list[i].failures = 0; list[i].serverFailures = 0; list[i].nextAttemptAt = nil
            save()
        }
    }

    /// When the next automatic attempt is due, or nil when nothing waits on one. Per chat only the head of the queue counts
    /// (the rest is blocked behind it), and a failed (refused or parked) message is not waiting for anything.
    public func nextDue(now: Date = Date()) -> Date? {
        var seen = Set<String>(), due: Double?
        for it in list where it.lastError == nil && seen.insert(it.agentId).inserted {
            let t = it.nextAttemptAt ?? now.timeIntervalSince1970 * 1000
            due = min(due ?? t, t)
        }
        return due.map { Date(timeIntervalSince1970: $0 / 1000) }
    }

    /// Sends everything in order, ignoring backoff timers. Returns the ids that went out.
    @discardableResult
    public func replay(using sender: OutboxSender) async -> [String] {
        await run(using: sender, respectBackoff: false).sent
    }

    /// One replay. `respectBackoff`: the retry timer passes true (skip what is not due); a reconnect, foreground, a path change,
    /// the owner's Retry and a new message pass false (the network just changed, or the owner asked).
    /// A call that arrives while a replay is running is not dropped: the running pass goes round again, and the caller returns after it.
    @discardableResult
    public func run(using sender: OutboxSender, respectBackoff: Bool = false, now: @Sendable () -> Date = { Date() }) async -> ReplayReport {
        if replaying {
            rerun = true
            if !respectBackoff { rerunIgnoringBackoff = true }
            await withCheckedContinuation { waiters.append($0) }
            return ReplayReport()
        }
        replaying = true
        var report = ReplayReport()
        var backoff = respectBackoff
        repeat {
            rerun = false
            if rerunIgnoringBackoff { backoff = false; rerunIgnoringBackoff = false }
            await pass(using: sender, respectBackoff: backoff, now: now, into: &report)
            if report.unauthorized { break }
        } while rerun
        replaying = false; rerun = false; rerunIgnoringBackoff = false
        let w = waiters; waiters = []
        for k in w { k.resume() }
        return report
    }

    /// Sends one message (already `add`ed) and says how it ended. Anything queued earlier for the same Bot goes first.
    public func deliver(messageId: String, using sender: OutboxSender) async -> Delivery {
        let report = await run(using: sender, respectBackoff: false)
        guard let item = list.first(where: { $0.messageId == messageId }) else { return .sent }
        if report.unauthorized { return .unauthorized }
        if let err = item.lastError {
            remove(messageId: messageId) // refused: the draft goes back to the composer, nothing stays queued
            return .refused(err)
        }
        return .queued
    }

    private func pass(using sender: OutboxSender, respectBackoff: Bool, now: @Sendable () -> Date, into report: inout ReplayReport) async {
        var blocked = Set<String>() // chats whose head is waiting: nothing behind it may overtake it
        for id in list.map(\.messageId) {
            guard let idx = list.firstIndex(where: { $0.messageId == id }), list[idx].lastError == nil else { continue }
            let agent = list[idx].agentId
            if blocked.contains(agent) { continue }
            if respectBackoff, let at = list[idx].nextAttemptAt, at > now().timeIntervalSince1970 * 1000 { blocked.insert(agent); continue }
            list[idx].attempts += 1; save() // before the request: a kill mid-send still shows it was tried
            sending.insert(id); changed()
            defer { sending.remove(id); changed() }
            var uploading: String?
            do {
                var item = list[idx]
                for (i, f) in item.attachmentFiles.enumerated() where i >= item.uploaded.count {
                    uploading = f.shown
                    let ref = try await sender.upload(agentId: item.agentId, fileURL: filesDir(item.messageId).appendingPathComponent(f.name), name: f.shown, mime: f.mime)
                    guard let j = list.firstIndex(where: { $0.messageId == id }) else { break }
                    list[j].uploaded.append(ref); save()
                    item = list[j]
                }
                uploading = nil
                guard let cur = list.first(where: { $0.messageId == id }) else { continue } // removed while uploading (its entry arrived, or Delete)
                item = cur
                let mode = item.attempts <= 1 ? Self.mode(item.mode) : .queue
                try await sender.send(SendPromptRequest(agentId: item.agentId, messageId: item.messageId, text: item.text, images: item.images, attachments: item.uploaded.map(\.id), replyTo: item.replyTo, mode: mode))
                remove(messageId: id)
                report.sent.append(id)
            } catch let e as APIError where e == .unauthorized {
                report.unauthorized = true
                return
            } catch let e as APIError where !e.isTransient {
                fail(id, Self.reason(e, uploading))
            } catch let e as APIError {
                if Task.isCancelled { return } // the caller went away mid-request: not the server's fault, try again later
                if case .server = e { if serverFailed(id, e, now: now()) { continue }; blocked.insert(agent) }
                else { transportFailed(id, now: now()); report.offline = true; return }
            } catch {
                if Task.isCancelled { return }
                transportFailed(id, now: now()); report.offline = true; return
            }
        }
    }

    private static func reason(_ e: APIError, _ uploading: String?) -> String {
        let t = Redact.redact(OwnerOnly.text(e, doing: uploading == nil ? "send messages" : "attach files"))
        return uploading.map { "\($0): \(t)" } ?? t
    }

    private func fail(_ id: String, _ message: String) {
        guard let j = list.firstIndex(where: { $0.messageId == id }) else { return }
        list[j].lastError = message; list[j].nextAttemptAt = nil; save()
    }

    private func schedule(_ j: Int, now: Date) {
        list[j].nextAttemptAt = now.timeIntervalSince1970 * 1000 + Backoff.delay(attempt: list[j].failures - 1, base: Self.backoffBase, cap: Self.backoffCap, random: random) * 1000
    }

    private func transportFailed(_ id: String, now: Date) {
        guard let j = list.firstIndex(where: { $0.messageId == id }) else { return }
        list[j].failures += 1; schedule(j, now: now); save()
    }

    /// true = parked as failed (the chat's queue moves on).
    private func serverFailed(_ id: String, _ e: APIError, now: Date) -> Bool {
        guard let j = list.firstIndex(where: { $0.messageId == id }) else { return true }
        list[j].failures += 1; list[j].serverFailures += 1
        if list[j].serverFailures >= Self.maxServerFailures {
            list[j].lastError = "The server keeps failing on this message (\(Redact.redact(e.localizedDescription))). Retry, or delete it."
            list[j].nextAttemptAt = nil; save()
            return true
        }
        schedule(j, now: now); save()
        return false
    }

    static func name(_ m: SendPromptRequest.Mode) -> String { switch m { case .send: return "send"; case .steer: return "steer"; case .queue: return "queue" } }
    static func mode(_ s: String?) -> SendPromptRequest.Mode { switch s { case "send": return .send; case "steer": return .steer; default: return .queue } }

    private func filesDir(_ messageId: String) -> URL { directory.appendingPathComponent("files").appendingPathComponent(Self.clean(messageId)) }
    private static func clean(_ s: String) -> String {
        let n = String(s.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" || $0 == "." ? $0 : "_" })
        return n.isEmpty || n.hasPrefix(".") ? "x" + n : n
    }
    private func save() {
        if let d = try? JSONEncoder().encode(list) { try? d.write(to: directory.appendingPathComponent("outbox.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
        changed()
    }
}
