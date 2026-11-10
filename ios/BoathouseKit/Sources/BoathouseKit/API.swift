import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum APIError: Error, Equatable, LocalizedError {
    case unauthorized
    case notFound(String?)
    case server(status: Int, message: String)
    case transport(String)
    case badURL
    case decoding(String)

    /// The raw text, for logs and Dev tooling; `errorDescription` is what the user sees.
    public var detail: String {
        switch self {
        case .notFound(let m): return m ?? "Not found."
        case .server(_, let m): return m
        case .transport(let m): return m
        case .decoding(let m): return m
        default: return errorDescription ?? ""
        }
    }

    public var errorDescription: String? {
        switch self {
        case .unauthorized: return "This phone was unpaired."
        case .notFound, .server, .transport, .decoding: return Visibility.errorText(detail)
        case .badURL: return "That server address does not look right."
        }
    }

    /// True for failures worth retrying later (no answer from the server at all, or a proxy error), as opposed to a refusal.
    public var isTransient: Bool {
        switch self {
        case .transport: return true
        case .server(let s, _): return s >= 500 || s == 408 || s == 429
        default: return false
        }
    }
}

public struct Empty: Codable, Sendable { public init() {} }

/// The HTTP client. Every request carries `Authorization: Bearer` and `X-Boathouse-Client: ios`; the token never goes in a URL.
public final class BoathouseAPI: @unchecked Sendable {
    public let baseURL: URL
    public let token: String
    let session: URLSession
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    public init(baseURL: URL, token: String, session: URLSession = .shared) {
        self.baseURL = baseURL; self.token = token; self.session = session
    }

    // MARK: request plumbing

    func url(_ path: String, _ query: [String: String?] = [:]) throws -> URL {
        guard var comps = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { throw APIError.badURL }
        let base = comps.path.hasSuffix("/") ? String(comps.path.dropLast()) : comps.path
        comps.path = base + path
        let items = query.compactMap { k, v in v.map { URLQueryItem(name: k, value: $0) } }.sorted { $0.name < $1.name }
        comps.queryItems = items.isEmpty ? nil : items
        guard let u = comps.url else { throw APIError.badURL }
        return u
    }

    func request(_ method: String, _ path: String, query: [String: String?] = [:], body: Data? = nil, timeout: TimeInterval = 30) throws -> URLRequest {
        var r = URLRequest(url: try url(path, query), timeoutInterval: timeout)
        r.httpMethod = method
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        r.setValue("ios", forHTTPHeaderField: "X-Boathouse-Client")
        if let body { r.httpBody = body; r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return r
    }

    static func check(_ data: Data, _ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse else { throw APIError.transport("No response") }
        guard !(200..<300).contains(http.statusCode) else { return }
        let msg = (try? JSONDecoder().decode(ServerError.self, from: data)).flatMap { $0.message ?? $0.error }
        switch http.statusCode {
        case 401: throw APIError.unauthorized
        case 404: throw APIError.notFound(msg)
        default: throw APIError.server(status: http.statusCode, message: msg ?? HTTPURLResponse.localizedString(forStatusCode: http.statusCode))
        }
    }

    func perform(_ r: URLRequest) async throws -> Data {
        do {
            let (data, resp) = try await session.data(for: r)
            try Self.check(data, resp)
            return data
        } catch let e as APIError { throw e }
        catch { throw APIError.transport(error.localizedDescription) }
    }

    func call<T: Decodable>(_ method: String, _ path: String, query: [String: String?] = [:], body: (any Encodable)? = nil, as: T.Type = T.self) async throws -> T {
        let data = try await perform(request(method, path, query: query, body: body.map { try encoder.encode(AnyEncodable($0)) }))
        if T.self == Empty.self { return Empty() as! T }
        do { return try decoder.decode(T.self, from: data) } catch { throw APIError.decoding("\(error)") }
    }

    // MARK: pairing and health (no auth needed; the bearer is harmless there)

    /// POST /pair/complete {code, label, platform:"ios"} -> {deviceId, deviceToken}. Unauthenticated.
    public static func pairComplete(baseURL: URL, code: String, label: String, session: URLSession = .shared) async throws -> PairCompleteResponse {
        let api = BoathouseAPI(baseURL: baseURL, token: "", session: session)
        var r = try api.request("POST", "/pair/complete", body: try JSONEncoder().encode(PairCompleteRequest(code: code, label: label, platform: "ios")))
        r.setValue(nil, forHTTPHeaderField: "Authorization")
        let data: Data
        do { data = try await api.perform(r) } catch APIError.transport { throw APIError.transport("Can't reach that address. Is Tailscale on?") }
        do { return try JSONDecoder().decode(PairCompleteResponse.self, from: data) } catch { throw APIError.decoding("\(error)") }
    }

    /// GET /health; throws on any failure.
    public func health() async throws { _ = try await perform(request("GET", "/health", timeout: 6)) }
    /// DELETE /api/devices/me: revokes this phone's own token. Best effort; the caller ignores failures.
    public func forgetMe() async { _ = try? await perform(request("DELETE", "/api/devices/me", timeout: 4)) }
    /// GET /api/devices: paired devices and computers (a paired phone may list).
    public func devices() async throws -> [Device] { try await call("GET", "/api/devices") }
    /// DELETE /api/devices/:id: revokes another device; the server refuses the home device (403).
    public func revokeDevice(_ id: String) async throws {
        let e = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: Empty = try await call("DELETE", "/api/devices/\(e)")
    }
    /// GET /api/devices/me -> {deviceId, label}; validates the token at launch.
    public func me() async throws -> DeviceMe { try await call("GET", "/api/devices/me") }

    /// POST /api/devices/me/refresh rotates the token. nil = older server (404): keep the current token. 401 throws `.unauthorized`.
    public func refreshDevice() async throws -> DeviceRefreshResponse? {
        do { return try await call("POST", "/api/devices/me/refresh") } catch APIError.notFound { return nil }
    }

    // MARK: agents and transcript

    public func agents() async throws -> [Agent] { try await call("GET", "/api/agents") }
    /// GET /api/agents/previews -> newest text per Bot id (sidebar preview line); older servers 404.
    public func agentPreviews() async throws -> [String: String] { try await call("GET", "/api/agents/previews") }
    public func createAgent(_ input: AgentPatch) async throws -> Agent { try await call("POST", "/api/agents", body: input) }
    public func updateAgent(_ id: String, _ patch: AgentPatch) async throws -> Agent { try await call("PATCH", "/api/agents/\(id)", body: patch) }
    /// POST /api/botid/avatar/:id: regenerates the auto avatar and returns the Agent.
    public func regenerateAvatar(_ id: String) async throws -> Agent { try await call("POST", "/api/botid/avatar/\(id)") }
    /// POST /api/botid/avatar/:id?mode=archetype[&archetype=id]: dresses the Bot from an archetype preset (omit `archetype` for the detected one).
    public func applyArchetype(_ id: String, _ archetype: String? = nil) async throws -> Agent {
        try await call("POST", "/api/botid/avatar/\(id)?mode=archetype" + (archetype.map { "&archetype=\($0)" } ?? ""))
    }
    /// DELETE /api/agents/:id (400 for the main Bot).
    public func deleteAgent(_ id: String) async throws { let _: Empty = try await call("DELETE", "/api/agents/\(id)") }
    /// POST /api/agents/:id/archive {archived}.
    public func archiveAgent(_ id: String, archived: Bool) async throws { let _: Empty = try await call("POST", "/api/agents/\(id)/archive", body: ["archived": archived]) }
    /// POST /api/agents/:id/merge {into}: moves files, routines, memories and crew seats, then archives the source.
    public func mergeAgent(_ id: String, into: String) async throws -> MergeResult { try await call("POST", "/api/agents/\(id)/merge", body: ["into": into]) }
    /// PUT /api/crews/layout (the whole layout; pins live here).
    public func saveLayout(_ layout: CrewLayout) async throws -> CrewsState { try await call("PUT", "/api/crews/layout", body: layout) }
    /// GET /api/agents/:id/transcript?before=<seq>&limit=<n> -> {entries}. `id` may be a crew id.
    public func transcript(_ id: String, before: Int? = nil, limit: Int = 100) async throws -> [Entry] {
        let r: TranscriptResponse = try await call("GET", "/api/agents/\(id)/transcript", query: ["before": before.map(String.init), "limit": String(limit)])
        return r.entries
    }

    // MARK: runs

    @discardableResult
    public func sendPrompt(_ body: SendPromptRequest) async throws -> SendPromptResponse { try await call("POST", "/api/sendPrompt", body: body) }
    public func interrupt(agentId: String, messageId: String? = nil) async throws -> InterruptResponse {
        var body = ["agentId": agentId]
        if let messageId { body["messageId"] = messageId }
        return try await call("POST", "/api/interrupt", body: body)
    }

    // MARK: the Bot's screen (JPEG frames, not VNC)

    public func display(_ id: String) async throws -> DisplayInfo { try await call("GET", "/api/agents/\(id)/display") }
    public func wakeDisplay(_ id: String) async throws -> DisplayInfo { try await call("POST", "/api/agents/\(id)/display/wake") }
    public func setDisplayControl(_ id: String, on: Bool, note: String? = nil) async throws -> DisplayControlResult {
        try await call("POST", "/api/agents/\(id)/display/control", body: DisplayControlBody(on: on, note: note))
    }
    public func displayInput(_ id: String, _ body: DisplayInputBody) async throws {
        let _: Empty = try await call("POST", "/api/agents/\(id)/display/input", body: body)
    }
    /// One JPEG from the frame stream. `pace` is `full` or `slow` (smaller frames). The caller pauses instead of calling this in the background.
    public func displayFrame(_ id: String, pace: String) async throws -> Data {
        try await perform(request("GET", "/api/agents/\(id)/display/frames", query: ["n": "1", "pace": pace]))
    }
    /// One small JPEG snapshot (the handoff card's thumbnail). The server allows one per second and answers 429 beyond that.
    public func displayShot(_ id: String) async throws -> Data {
        try await perform(request("GET", "/api/agents/\(id)/display/screenshot", timeout: 8))
    }
    /// True when this finished sentence is the owner hanging up.
    public func voiceEnding(_ text: String) async -> Bool {
        struct Body: Encodable { var text: String }
        struct Out: Decodable { var end: Bool? }
        if let out: Out = try? await call("POST", "/api/voice/end-check", body: Body(text: text)), let end = out.end { return end }
        return Self.strictBye(text)
    }

    /// Exact parting lines, used only when the Mac did not answer.
    private static func strictBye(_ text: String) -> Bool {
        let n = text.lowercased().replacingOccurrences(of: "[^a-z0-9' ]", with: " ", options: .regularExpression).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        let exact: Set<String> = ["bye", "bye bye", "goodbye", "good bye", "hang up", "end the call", "end this call", "that's all", "thats all", "that's all bye", "thats all bye", "talk later", "talk to you later", "good night", "goodnight"]
        return exact.contains(n)
    }
    /// Kill switch. There is deliberately no resume call in the app.
    public func stopAll() async throws -> StopAllResponse { try await call("POST", "/api/stop-all") }

    // MARK: approvals and suggestions

    /// POST /api/approvals/:id/resolve {resolution, actionHash}. A 409 = card out of date, 410 = expired, a 404 (`APIError.notFound`) means someone else decided first.
    public func resolveApproval(_ id: String, _ resolution: ApprovalResolution, actionHash: String) async throws {
        let _: Empty = try await call("POST", "/api/approvals/\(id)/resolve", body: ResolveApprovalRequest(resolution: resolution, actionHash: actionHash))
    }
    /// GET /api/approvals: everything still waiting on the owner.
    public func pendingApprovals() async throws -> [PendingApproval] { try await call("GET", "/api/approvals") }
    /// GET /api/agents/:id/chat-rules: standing approvals for the chat the owner is looking at.
    public func chatRules(agentId: String) async throws -> [ChatRule] { try await call("GET", "/api/agents/\(agentId)/chat-rules") }
    public func revokeChatRule(agentId: String, id: String) async throws { let _: Empty = try await call("DELETE", "/api/agents/\(agentId)/chat-rules/\(id)") }
    public func denyAllApprovals() async throws { let _: JSONValue = try await call("POST", "/api/approvals/deny-all") }
    public func makeRule(approvalId: String, actionHash: String) async throws -> JSONValue { try await call("POST", "/api/approvals/\(approvalId)/rule", body: MakeRuleRequest(actionHash: actionHash)) }
    public func acceptSuggestion(_ id: String) async throws -> JSONValue { try await call("POST", "/api/suggestions/\(id)/accept") }
    public func dismissSuggestion(_ id: String) async throws -> JSONValue { try await call("POST", "/api/suggestions/\(id)/dismiss") }

    // MARK: crews, settings

    public func crews() async throws -> CrewsState { try await call("GET", "/api/crews") }
    public func createCrew(_ input: CrewCreate) async throws -> Crew { try await call("POST", "/api/crews", body: input) }
    public func stopCrew(_ id: String) async throws -> InterruptResponse { try await call("POST", "/api/crews/\(id)/stop") }
    /// The whole Settings object. The app only reads `halted` from it; PUT sends back what it was given.
    public func settings() async throws -> JSONValue { try await call("GET", "/api/settings") }

    // MARK: attachments, blobs, files, canvases

    /// POST /api/attachments (multipart: agentId, file) -> AttachmentRef. Streams from a temp file, so large documents stay out of memory.
    public func uploadAttachment(agentId: String, fileURL: URL, name: String, mime: String = "application/octet-stream") async throws -> AttachmentRef {
        let boundary = "boathouse-\(UUID().uuidString)"
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("upload-\(UUID().uuidString)")
        FileManager.default.createFile(atPath: tmp.path, contents: nil)
        defer { try? FileManager.default.removeItem(at: tmp) }
        do {
            let out = try FileHandle(forWritingTo: tmp)
            defer { try? out.close() }
            let safe = name.replacingOccurrences(of: "\"", with: "_").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
            try out.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"agentId\"\r\n\r\n\(agentId)\r\n".utf8))
            try out.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safe)\"\r\nContent-Type: \(mime)\r\n\r\n".utf8))
            let input = try FileHandle(forReadingFrom: fileURL)
            defer { try? input.close() }
            while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty { try out.write(contentsOf: chunk) }
            try out.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
        } catch { throw APIError.transport(error.localizedDescription) }
        var r = try request("POST", "/api/attachments", timeout: 300)
        r.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        do {
            let (data, resp) = try await session.upload(for: r, fromFile: tmp)
            try Self.check(data, resp)
            return try decoder.decode(AttachmentRef.self, from: data)
        } catch let e as APIError { throw e }
        catch let e as DecodingError { throw APIError.decoding("\(e)") }
        catch { throw APIError.transport(error.localizedDescription) }
    }

    /// GET /api/attachments/:id -> row with `blobId`, `name`, `mediaType`, `text`.
    public func attachment(_ id: String) async throws -> StoredFile { try await call("GET", "/api/attachments/\(id)") }
    /// GET /api/files/:id -> BotFile (`text`, `blobId`, `kind`, `name`).
    public func file(_ id: String) async throws -> StoredFile { try await call("GET", "/api/files/\(id)") }
    public func fileTree(agentId: String) async throws -> FileTree { try await call("GET", "/api/files/tree", query: ["agentId": agentId]) }
    /// GET /api/agents/:id/context -> token breakdown.
    public func contextWindow(agentId: String) async throws -> ContextResponse { try await call("GET", "/api/agents/\(agentId)/context") }
    /// GET /api/agents/:id/ctxpanel -> manifest + hasRequest.
    public func ctxPanel(agentId: String) async throws -> CtxPanelResponse { try await call("GET", "/api/agents/\(agentId)/ctxpanel") }
    public func saveFile(_ id: String, baseVersion: Int, text: String, draft: Bool = false) async throws -> StoredFile {
        try await call("PUT", "/api/files/\(id)", body: FileSaveBody(baseVersion: baseVersion, text: text, draft: draft ? true : nil))
    }
    /// POST /api/files/:id/commit: the drafts of an editing session become one version (nothing when the text is unchanged).
    public func commitFile(_ id: String) async throws -> StoredFile { try await call("POST", "/api/files/\(id)/commit") }
    /// GET /api/canvases/:id -> Canvas {title, html, version}.
    public func canvas(_ id: String) async throws -> CanvasDoc { try await call("GET", "/api/canvases/\(id)") }
    public func react(_ entryId: String, emoji: String, on: Bool) async throws {
        let _: JSONValue = try await call("POST", "/api/entries/\(entryId)/reactions", body: ReactionRequest(emoji: emoji, on: on))
    }
    public func widgetAction(_ entryId: String, action: String, input: [String: String] = [:]) async throws {
        let _: JSONValue = try await call("POST", "/api/widgets/\(entryId)/action", body: WidgetActionBody(action: action, input: input.isEmpty ? nil : input))
    }
    public func voiceInfo() async throws -> VoiceInfo { try await call("GET", "/api/voice") }
    public func transcribe(_ audio: Data, mime: String = "audio/mp4") async throws -> String {
        var r = try request("POST", "/api/voice/transcribe", timeout: 60)
        r.httpBody = audio
        r.setValue(mime, forHTTPHeaderField: "Content-Type")
        return try decoder.decode(TranscribeResult.self, from: try await perform(r)).text
    }
    public func speak(text: String, voice: String, speed: Double? = nil) async throws -> Data {
        try await perform(request("POST", "/api/voice/speak", body: encoder.encode(SpeakRequest(text: text, voice: voice, speed: speed)), timeout: 60))
    }

    /// WAV bytes as they arrive, so playback can start before OpenAI finishes the utterance.
    public func speakAudio(text: String, voice: String, speed: Double?) -> AsyncThrowingStream<Data, Error> {
        let req: URLRequest
        do { req = try request("POST", "/api/voice/speak", body: encoder.encode(SpeakRequest(text: text, voice: voice, speed: speed)), timeout: 60) }
        catch { return AsyncThrowingStream { $0.finish(throwing: error) } }
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, resp) = try await self.session.bytes(for: req)
                    if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                        var d = Data()
                        for try await b in bytes { d.append(b); if d.count > 4096 { break } }
                        try Self.check(d, resp)
                    }
                    var buf = Data()
                    for try await b in bytes {
                        try Task.checkCancellation()
                        buf.append(b)
                        if buf.count >= 1024 {
                            continuation.yield(buf)
                            buf.removeAll(keepingCapacity: true)
                        }
                    }
                    if !buf.isEmpty { continuation.yield(buf) }
                    continuation.finish()
                } catch is CancellationError {
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
    /// GET /api/documents/:id -> {title, format: markdown|html, content}.
    public func document(_ id: String) async throws -> DocumentDoc { try await call("GET", "/api/documents/\(id)") }
    /// GET /api/blobs/:id (the app fetches this itself, so the bearer header never rides a redirect).
    public func blob(_ id: String, name: String? = nil) async throws -> Data {
        try await perform(request("GET", "/api/blobs/\(id)", query: ["name": name], timeout: 120))
    }

    // MARK: inbox, tasks, routines, library, apps, usage (generic enough for the parity views)

    public func inbox(includeArchived: Bool = false) async throws -> InboxList { try await call("GET", "/api/inbox", query: ["includeArchived": includeArchived ? "1" : nil]) }
    public func inboxReadAll() async throws { let _: Empty = try await call("POST", "/api/inbox/read-all") }
    public func inboxAction(_ id: String, action: String) async throws -> JSONValue { try await call("POST", "/api/inbox/\(id)/action", body: ["action": action]) }
    public func tasks(agentId: String? = nil) async throws -> [TaskItem] { try await call("GET", "/api/tasks", query: ["agentId": agentId]) }
    public func cancelTask(_ id: String) async throws { let _: Empty = try await call("POST", "/api/tasks/\(id)/cancel") }
    public func retryTask(_ id: String) async throws { let _: Empty = try await call("POST", "/api/tasks/\(id)/retry") }
    public func routines(agentId: String? = nil) async throws -> [Routine] { try await call("GET", "/api/routines", query: ["agentId": agentId]) }
    public func runRoutine(_ id: String) async throws { let _: Empty = try await call("POST", "/api/routines/\(id)/run") }
    public func setRoutinePaused(_ id: String, paused: Bool) async throws -> Routine { try await call("PATCH", "/api/routines/\(id)", body: ["paused": paused]) }
    public func library(kind: String? = nil, author: String? = nil, agentId: String? = nil, q: String? = nil, limit: Int = 100) async throws -> LibraryPage {
        try await call("GET", "/api/library", query: ["kind": kind, "author": author, "agentId": agentId, "q": q, "limit": String(limit)])
    }
    public func usage(days: Int = 7) async throws -> UsageResponse { try await call("GET", "/api/usage", query: ["days": String(days)]) }
    public func audit(agentId: String? = nil, limit: Int = 200, before: String? = nil) async throws -> [AuditEvent] {
        try await call("GET", "/api/audit", query: ["agentId": agentId, "limit": String(limit), "before": before])
    }
    /// GET /api/thumb/:type/:id?v= (type = file | canvas | doc). 404 -> throws `.notFound`; the caller shows the type icon.
    public func thumb(type: String, id: String, version: Int? = nil) async throws -> Data {
        try await perform(request("GET", "/api/thumb/\(type)/\(id)", query: ["v": version.map(String.init)], timeout: 20))
    }
    public func renameFile(_ id: String, name: String) async throws -> StoredFile { try await call("POST", "/api/files/\(id)/rename", body: ["name": name]) }
    public func duplicateFile(_ id: String) async throws -> StoredFile { try await call("POST", "/api/files/\(id)/duplicate") }
    /// Goes to Trash (restorable for 30 days).
    public func deleteFile(_ id: String) async throws { let _: Empty = try await call("DELETE", "/api/files/\(id)") }
    public func fileVersions(_ id: String) async throws -> [FileVersion] { try await call("GET", "/api/files/\(id)/versions") }
    public func fileDiff(_ id: String, version: Int) async throws -> FileDiff { try await call("GET", "/api/files/\(id)/versions/\(version)/diff") }
    /// POST /api/files/transfer: another Bot, or a crew when `crew` is true.
    public func transferFile(_ id: String, to agentId: String, crew: Bool = false) async throws {
        struct Body: Encodable { var id: String; var agentId: String; var ownerKind: String? }
        let _: JSONValue = try await call("POST", "/api/files/transfer", body: Body(id: id, agentId: agentId, ownerKind: crew ? "crew" : nil))
    }
    /// Escape hatch for routes without a typed wrapper yet.
    public func json(_ method: String, _ path: String, query: [String: String?] = [:], body: (any Encodable)? = nil) async throws -> JSONValue {
        try await call(method, path, query: query, body: body)
    }

    // MARK: SSE

    /// GET /events?since=<seq>&activity=1 with the bearer header. Throws `.unauthorized` on 401.
    public func openEvents(since: Int, activity: Bool = true) async throws -> URLSession.AsyncBytes {
        var r = try request("GET", "/events", query: ["since": String(since), "activity": activity ? "1" : nil], timeout: 60 * 60)
        r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        r.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        do {
            let (bytes, resp) = try await session.bytes(for: r)
            if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                var data = Data()
                for try await b in bytes { data.append(b); if data.count > 4096 { break } }
                try Self.check(data, resp)
            }
            return bytes
        } catch let e as APIError { throw e }
        catch { throw APIError.transport(error.localizedDescription) }
    }
}

public struct FileVersion: Codable, Equatable, Sendable, Identifiable {
    public var version: Int
    public var createdAt: Double?
    public var author: String?
    /// The agent's name on an agent revision.
    public var by: String?
    public var id: Int { version }
}

/// One line of a revision diff: t is " ", "+", "-" or "..." (a gap).
public struct DiffHunk: Codable, Equatable, Sendable { public var t: String; public var text: String }
/// GET /api/files/:id/versions/:v/diff (secrets already hidden by the server).
public struct FileDiff: Codable, Equatable, Sendable {
    public var version: Int
    public var by: String?
    public var prevMissing: Bool?
    public var hunks: [DiffHunk]
    public var truncated: Bool?
}

/// Subset of an attachment or BotFile row.
public struct StoredFile: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var kind: String?
    public var mediaType: String?
    public var blobId: String?
    public var text: String?
    public var size: Int?
    public var version: Int?
}
public struct DocumentDoc: Codable, Equatable, Sendable { public var id: String?; public var title: String; public var format: String?; public var content: String }
public struct CanvasDoc: Codable, Equatable, Sendable { public var id: String?; public var title: String?; public var html: String; public var version: Int? }

struct AnyEncodable: Encodable {
    let value: any Encodable
    init(_ v: any Encodable) { value = v }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}

// MARK: - Event stream with reconnect

/// One long-lived SSE connection: reconnects with 1 s doubling to 15 s (like `sseBackoffMs`), resumes from `since()`.
public final class EventStream: @unchecked Sendable {
    public enum State: Equatable, Sendable { case connecting, connected, disconnected, unauthorized }

    public static func backoff(attempt: Int) -> TimeInterval { min(15, pow(2, Double(max(0, attempt)))) }

    private let api: BoathouseAPI
    private let activity: Bool
    private let since: @Sendable () -> Int
    private let onEvent: @Sendable (SSEEvent) -> Void
    private let onState: @Sendable (State) -> Void
    private let stallSeconds: TimeInterval
    private var task: Task<Void, Never>?
    private let lock = NSLock()

    public init(api: BoathouseAPI, activity: Bool = true, stallSeconds: TimeInterval = 45,
                since: @escaping @Sendable () -> Int,
                onEvent: @escaping @Sendable (SSEEvent) -> Void,
                onState: @escaping @Sendable (State) -> Void) {
        self.api = api; self.activity = activity; self.since = since; self.onEvent = onEvent; self.onState = onState; self.stallSeconds = stallSeconds
    }

    public func start() {
        lock.lock(); defer { lock.unlock() }
        guard task == nil else { return }
        task = Task { [weak self] in await self?.run() }
    }

    public func stop() {
        lock.lock(); defer { lock.unlock() }
        task?.cancel(); task = nil
    }

    private func run() async {
        var attempt = 0
        while !Task.isCancelled {
            onState(.connecting)
            do {
                let bytes = try await api.openEvents(since: since(), activity: activity)
                onState(.connected)
                attempt = 0
                try await pump(bytes)
                onState(.disconnected)
            } catch APIError.unauthorized {
                onState(.unauthorized)
                return
            } catch is CancellationError {
                return
            } catch {
                if Task.isCancelled { return }
                onState(.disconnected)
            }
            try? await Task.sleep(nanoseconds: UInt64(Self.backoff(attempt: attempt) * 1_000_000_000))
            attempt += 1
        }
    }

    /// Feeds one line at a time to the parser. A watchdog cancels the read when nothing (not even a heartbeat) arrives for `stallSeconds`.
    private func pump(_ bytes: URLSession.AsyncBytes) async throws {
        var parser = SSEParser()
        var line = Data()
        let last = LastSeen()
        let stall = stallSeconds
        let reader = Task { [onEvent] in
            for try await b in bytes {
                last.touch()
                line.append(b)
                if b == 10 { for e in parser.feed(line) { onEvent(e) }; line.removeAll(keepingCapacity: true) }
            }
        }
        let watchdog = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                if last.age > stall { reader.cancel(); return }
            }
        }
        defer { watchdog.cancel(); reader.cancel() }
        do {
            try await withTaskCancellationHandler {
                _ = try await reader.value
            } onCancel: { reader.cancel(); watchdog.cancel() }
        } catch {
            if Task.isCancelled { throw CancellationError() } // stopped by the caller; anything else is a dropped stream
        }
    }
}

private final class LastSeen: @unchecked Sendable {
    private var t = Date()
    private let lock = NSLock()
    func touch() { lock.lock(); t = Date(); lock.unlock() }
    var age: TimeInterval { lock.lock(); defer { lock.unlock() }; return Date().timeIntervalSince(t) }
}

extension BoathouseAPI {
    func streamBytes(_ r: URLRequest) async throws -> (URLSession.AsyncBytes, URLResponse) {
        do { return try await session.bytes(for: r) } catch { throw APIError.transport(error.localizedDescription) }
    }
}
