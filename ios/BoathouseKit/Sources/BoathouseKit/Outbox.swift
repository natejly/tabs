import Foundation

public struct OutboxFile: Codable, Equatable, Sendable {
    public var name: String
    public var mime: String
    public init(name: String, mime: String) { self.name = name; self.mime = mime }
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
    public var id: String { messageId }
}

/// What a replay needs from the network; `BoathouseAPI` conforms.
public protocol OutboxSender: Sendable {
    func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef
    func send(_ request: SendPromptRequest) async throws
}

extension BoathouseAPI: OutboxSender {
    public func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef {
        try await uploadAttachment(agentId: agentId, fileURL: fileURL, name: name, mime: mime)
    }
    public func send(_ request: SendPromptRequest) async throws { try await sendPrompt(request) }
}

/// Messages typed while offline. Persisted as one JSON file plus the attachment files; replay is ordered, uploads first, then
/// `sendPrompt` with `queue: true` (a replay must never steer a turn that started while the phone was away). The `messageId`
/// is the server's idempotency key, so replaying twice is harmless.
public actor Outbox {
    private let directory: URL
    private var list: [OutboxItem]
    private var replaying = false

    public init(directory: URL) {
        self.directory = directory
        try? FileManager.default.createDirectory(at: directory.appendingPathComponent("files"), withIntermediateDirectories: true)
        if let d = try? Data(contentsOf: directory.appendingPathComponent("outbox.json")), let l = try? JSONDecoder().decode([OutboxItem].self, from: d) { list = l } else { list = [] }
    }

    public func items() -> [OutboxItem] { list }

    /// `files`: (name, mime, local file) copies are kept inside the outbox directory.
    @discardableResult
    public func add(agentId: String, text: String, images: [ImageInput] = [], files: [(name: String, mime: String, url: URL)] = [], messageId: String = UUID().uuidString, replyTo: String? = nil, now: Date = Date()) -> OutboxItem {
        var stored: [OutboxFile] = []
        let dir = filesDir(messageId)
        if !files.isEmpty { try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
        for (i, f) in files.enumerated() {
            let name = "\(i)-\(Self.clean(f.name))"
            try? FileManager.default.copyItem(at: f.url, to: dir.appendingPathComponent(name))
            stored.append(OutboxFile(name: name, mime: f.mime))
        }
        let item = OutboxItem(messageId: messageId, agentId: agentId, text: text, images: images, attachmentFiles: stored, uploaded: [], createdAt: now.timeIntervalSince1970 * 1000, lastError: nil, replyTo: replyTo)
        list.append(item)
        save()
        return item
    }

    public func remove(messageId: String) {
        list.removeAll { $0.messageId == messageId }
        try? FileManager.default.removeItem(at: filesDir(messageId))
        save()
    }

    /// Clears a refusal so the next replay tries again.
    public func retry(messageId: String) {
        if let i = list.firstIndex(where: { $0.messageId == messageId }) { list[i].lastError = nil; save() }
    }

    /// Sends everything in order. Stops at the first dropped connection (order matters); a refusal (4xx) is recorded on the
    /// item and the replay moves on. Returns the ids that went out.
    @discardableResult
    public func replay(using sender: OutboxSender) async -> [String] {
        guard !replaying else { return [] }
        replaying = true
        defer { replaying = false }
        var sent: [String] = []
        for snapshot in list where snapshot.lastError == nil {
            guard let idx = list.firstIndex(where: { $0.messageId == snapshot.messageId }) else { continue }
            do {
                // uploads first
                var item = list[idx]
                for (i, f) in item.attachmentFiles.enumerated() where i >= item.uploaded.count {
                    let ref = try await sender.upload(agentId: item.agentId, fileURL: filesDir(item.messageId).appendingPathComponent(f.name), name: f.name, mime: f.mime)
                    guard let j = list.firstIndex(where: { $0.messageId == snapshot.messageId }) else { break }
                    list[j].uploaded.append(ref); save()
                    item = list[j]
                }
                let req = SendPromptRequest(agentId: item.agentId, messageId: item.messageId, text: item.text, images: item.images, attachments: item.uploaded.map(\.id), replyTo: item.replyTo, mode: .queue)
                try await sender.send(req)
                remove(messageId: item.messageId)
                sent.append(item.messageId)
            } catch let e as APIError where !e.isTransient && e != .unauthorized {
                if let j = list.firstIndex(where: { $0.messageId == snapshot.messageId }) { list[j].lastError = Redact.redact(e.localizedDescription); save() }
            } catch {
                break // offline or unauthorized: keep order, try again on reconnect
            }
        }
        return sent
    }

    private func filesDir(_ messageId: String) -> URL { directory.appendingPathComponent("files").appendingPathComponent(Self.clean(messageId)) }
    private static func clean(_ s: String) -> String {
        let n = String(s.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" || $0 == "." ? $0 : "_" })
        return n.isEmpty || n.hasPrefix(".") ? "x" + n : n
    }
    private func save() {
        if let d = try? JSONEncoder().encode(list) { try? d.write(to: directory.appendingPathComponent("outbox.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }
}
