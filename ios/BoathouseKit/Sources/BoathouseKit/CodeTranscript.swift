import Foundation

// A coding session's transcript on the phone (P05a). Mirrors the desktop tab's reading of `CodeEvent` (packages/protocol): decoding is
// lenient so a newer server never breaks the app, and the rows are rebuilt from the event log every time (the log is the truth).

/// One row of GET /api/claude-code/sessions/:id/events.
public struct CodeEvent: Codable, Equatable, Sendable {
    public var seq: Int
    public var at: Double?
    public var kind: String
    public var text: String?
    public var id: String?
    public var name: String?
    public var input: JSONValue?
    public var toolUseId: String?
    public var tail: String?
    public var isError: Bool?
    public var state: String?
    public var from: String?
    public var first: Bool?
    public var agent: String?
    public var to: Int?
    public var after: Int?
    public var failed: Bool?
    public var stopped: Bool?
    public var turns: Int?
    public var costUsd: Double?
    public var caption: String?
    /// The subagent's Task call this row ran inside (with `agent`: how the row nests).
    public var parent: String?
    /// Pictures a tool result returned (tool_result) and files the agent sent the owner (media).
    public var images: [CodeFileRef]?
    public var items: [CodeFileRef]?
    /// queue: how many held messages went in or were dropped; `of` names the withdrawn note's seq.
    public var count: Int?
    public var of: Int?
    public init(seq: Int, kind: String, text: String? = nil, id: String? = nil, name: String? = nil, input: JSONValue? = nil, toolUseId: String? = nil,
                tail: String? = nil, isError: Bool? = nil, from: String? = nil, after: Int? = nil, failed: Bool? = nil) {
        self.seq = seq; self.kind = kind; self.text = text; self.id = id; self.name = name; self.input = input; self.toolUseId = toolUseId
        self.tail = tail; self.isError = isError; self.from = from; self.after = after; self.failed = failed
    }
}

/// A picture or file the log points at (CodeAttachmentRef / CodeMediaRef): `id` is the name the byte routes take.
public struct CodeFileRef: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String?
    public var kind: String?
    public var mime: String?
    public var size: Int?
    public init(id: String, name: String? = nil, kind: String? = nil) { self.id = id; self.name = name; self.kind = kind }
}

public struct CodeRow: Equatable, Identifiable, Sendable {
    public enum Kind: Equatable, Sendable {
        case owner, bot(String?), assistant, thinking, system
        /// Typed in the terminal: not claimed as the owner's.
        case typed
        /// Files the agent sent the owner (`send_to_owner`).
        case media
        /// A tool call with its result once it arrived (`result == nil`: still running).
        case tool(name: String, summary: String, result: String?, isError: Bool)
        case turnEnd(failed: Bool, stopped: Bool)
    }
    public var id: Int
    public var kind: Kind
    public var text: String
    public var agent: String?
    /// 1 = said or run by a subagent (indented under it).
    public var depth = 0
    /// The owner message waits for the running turn (it can be edited or removed until the session reads it).
    public var queued = false
    /// The session ended before it read a queued message.
    public var undelivered = false
    public var images: [CodeFileRef] = []
    public var files: [CodeFileRef] = []
    public init(id: Int, kind: Kind, text: String, agent: String?, depth: Int = 0) { self.id = id; self.kind = kind; self.text = text; self.agent = agent; self.depth = depth }
}

public enum CodeTranscript {
    /// Merge a page of events into what we hold: by `seq`, ascending, no duplicates.
    public static func merge(_ held: [CodeEvent], _ page: [CodeEvent]) -> [CodeEvent] {
        var bySeq: [Int: CodeEvent] = [:]
        for e in held { bySeq[e.seq] = e }
        for e in page { bySeq[e.seq] = e }
        return bySeq.values.sorted { $0.seq < $1.seq }
    }

    /// One line for a tool call: the command, the file, the pattern or the first text argument.
    public static func summary(name: String, input: JSONValue?) -> String {
        for k in ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"] {
            if let s = input?[k]?.stringValue, !s.isEmpty { return s.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? s }
        }
        return ""
    }

    /// "Owner (queued): words" -> who, queued, words. The server writes the sender into the note; `from` says who it really was.
    public static func parseNote(_ t: String) -> (queued: Bool, body: String)? {
        for who in ["Owner", "Bot", "Relay", "Terminal"] {
            for (head, q) in [("\(who) (queued): ", true), ("\(who): ", false)] where t.hasPrefix(head) { return (q, String(t.dropFirst(head.count))) }
        }
        return nil
    }

    public static func rows(_ events: [CodeEvent]) -> [CodeRow] {
        // A rewind voids the rows after `after` up to itself.
        var void = Set<Int>()
        for e in events where e.kind == "rewind" { if let a = e.after { for x in events where x.seq > a && x.seq < e.seq { void.insert(x.seq) } } }
        var results: [String: CodeEvent] = [:]
        for e in events where e.kind == "tool_result" { if let t = e.toolUseId { results[t] = e } }
        var out: [CodeRow] = []
        var held: [Int] = [] // ids of owner rows still queued, oldest first
        var busy = false, seenStatus = false
        func release(_ id: Int, undelivered: Bool) {
            guard let i = out.firstIndex(where: { $0.id == id }) else { return }
            var r = out.remove(at: i); r.queued = false; r.undelivered = undelivered; out.append(r) // it joins the log where the session read it
        }
        for e in events where !void.contains(e.seq) {
            let t = (e.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let depth = e.agent == nil ? 0 : 1
            switch e.kind {
            case "note":
                guard !t.isEmpty else { continue }
                let p = parseNote(t)
                switch e.from {
                case "owner":
                    let body = p?.body ?? t, queued = p?.queued ?? false
                    if !queued, let h = held.first(where: { id in out.first { $0.id == id }?.text == body }) { held.removeAll { $0 == h }; release(h, undelivered: false); continue } // the same words logged again when they went in: one bubble
                    var r = CodeRow(id: e.seq, kind: .owner, text: body, agent: nil); r.queued = queued
                    if queued { held.append(e.seq) }
                    out.append(r)
                case "bot": out.append(CodeRow(id: e.seq, kind: .bot(nil), text: p?.body ?? t, agent: nil))
                case "terminal": out.append(CodeRow(id: e.seq, kind: .typed, text: p?.body ?? t, agent: nil))
                default: out.append(CodeRow(id: e.seq, kind: .system, text: t, agent: nil))
                }
            case "text": if !t.isEmpty { out.append(CodeRow(id: e.seq, kind: .assistant, text: t, agent: e.agent, depth: depth)) }
            case "thinking": if !t.isEmpty { out.append(CodeRow(id: e.seq, kind: .thinking, text: t, agent: e.agent, depth: depth)) }
            case "tool_use":
                let r = e.id.flatMap { results[$0] }
                var row = CodeRow(id: e.seq, kind: .tool(name: e.name ?? "tool", summary: summary(name: e.name ?? "", input: e.input), result: r?.tail, isError: r?.isError ?? false), text: "", agent: e.agent, depth: depth)
                row.images = r?.images ?? []
                out.append(row)
            case "media":
                var row = CodeRow(id: e.seq, kind: .media, text: e.caption ?? "", agent: nil); row.files = e.items ?? []
                out.append(row)
            case "result": out.append(CodeRow(id: e.seq, kind: .turnEnd(failed: e.failed == true, stopped: e.stopped == true), text: "", agent: nil))
            case "status": seenStatus = true; busy = e.state == "running" || e.state == "waiting" || e.state == "queued"
            case "queue": // the server delivered held messages, gave up on them, or the owner took one back
                if e.state == "withdrawn" { if let o = e.of { held.removeAll { $0 == o }; out.removeAll { $0.id == o } }; continue }
                for _ in 0..<max(0, e.count ?? 0) { guard !held.isEmpty else { break }; release(held.removeFirst(), undelivered: e.state == "dropped" && e.stopped != true) }
            default: continue // tool_result (shown on its call) and kinds this app does not know yet
            }
        }
        if seenStatus && !busy { for id in held { if let i = out.firstIndex(where: { $0.id == id }) { out[i].queued = false } } } // an old log: nothing stays queued once the session is not running
        return out
    }
}

/// POST /sessions/:id/send answers `{ok, queued}`: queued = the message waits for the running turn.
public struct CodeSendRes: Decodable, Sendable { public var queued: Bool? }

public extension BoathouseAPI {
    /// GET /api/claude-code/sessions/:id/events?after=: the log rows after `after` (paired phone allowed).
    func codeEvents(_ id: String, after: Int) async throws -> [CodeEvent] {
        try await call("GET", "/api/claude-code/sessions/\(id)/events", query: ["after": String(after), "limit": "500"])
    }
    /// GET /api/claude-code/sessions/:id/approval: the card the session waits on, or nil.
    func codeApproval(_ id: String) async throws -> ApprovalBody? {
        try await call("GET", "/api/claude-code/sessions/\(id)/approval", as: ApprovalBody?.self)
    }
    func codeSendQueued(_ id: String, text: String) async throws -> Bool {
        (try await call("POST", "/api/claude-code/sessions/\(id)/send", body: CodeSendBody(text: text), as: CodeSendRes.self)).queued ?? false
    }
}

// MARK: steer, model, queued messages, live stream (P05a, second pass)

public struct CodeSteerBody: Encodable, Sendable { public var text: String; public var priority: String }
public struct CodeModelBody: Encodable, Sendable { public var model: String?; public var effort: String? }
public struct CodeModelRes: Decodable, Sendable { public var applied: String?; public var model: String?; public var effort: String? }
public struct CodeQueuedRes: Decodable, Sendable { public var text: String? }
public struct CodeEngineModels: Decodable, Equatable, Sendable {
    public struct M: Decodable, Equatable, Sendable, Identifiable { public var id: String; public var label: String }
    public var id: String
    public var models: [M]
}
struct CodeEnginesList: Decodable { var engines: [CodeEngineModels] }

/// The efforts `POST .../model` takes (modelswitch.ts EFFORTS).
public let codeEfforts = ["low", "medium", "high", "xhigh", "max"]

public extension BoathouseAPI {
    /// POST /sessions/:id/steer: `now` cuts the step in flight, `next` waits for the turn's end. A paired phone may steer.
    func codeSteer(_ id: String, text: String, now: Bool) async throws {
        let _: JSONValue = try await call("POST", "/api/claude-code/sessions/\(id)/steer", body: CodeSteerBody(text: text, priority: now ? "now" : "next"))
    }
    /// POST /sessions/:id/model: `applied` is "now" or "next-turn".
    func codeSetModel(_ id: String, model: String?, effort: String?) async throws -> CodeModelRes {
        try await call("POST", "/api/claude-code/sessions/\(id)/model", body: CodeModelBody(model: model, effort: effort))
    }
    /// GET /api/claude-code/engines: the models each ready engine offers.
    func codeEngineModels() async throws -> [CodeEngineModels] { (try await call("GET", "/api/claude-code/engines", as: CodeEnginesList.self)).engines }
    /// POST /sessions/:id/send-held: the messages waiting behind the turn go in now.
    func codeSendHeld(_ id: String) async throws { let _: JSONValue = try await call("POST", "/api/claude-code/sessions/\(id)/send-held") }
    /// POST /sessions/:id/queued/:seq: take one waiting message back (Edit or Remove). 409 "Already sent" when the session read it meanwhile.
    func codeWithdraw(_ id: String, seq: Int) async throws -> String { (try await call("POST", "/api/claude-code/sessions/\(id)/queued/\(seq)", as: CodeQueuedRes.self)).text ?? "" }
    /// Bytes of a tool picture (`tool-images`) or a file the agent sent (`media`).
    func codeFileBytes(_ id: String, tool: Bool, name: String) async throws -> Data {
        let enc = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? name
        return try await perform(request("GET", "/api/claude-code/sessions/\(id)/\(tool ? "tool-images" : "media")/\(enc)", timeout: 30))
    }
    /// GET .../events/stream?after=: replay after `after`, then live `ev` rows (and `partial` text, `snapshot` = page through /events). Throws `.unauthorized` on 401.
    func openCodeStream(_ id: String, after: Int) async throws -> URLSession.AsyncBytes {
        var r = try request("GET", "/api/claude-code/sessions/\(id)/events/stream", query: ["after": String(after)], timeout: 60 * 60)
        r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        r.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        do {
            let (bytes, resp) = try await streamBytes(r)
            if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                var data = Data()
                for try await b in bytes { data.append(b); if data.count > 4096 { break } }
                try Self.check(data, resp)
            }
            return bytes
        } catch let e as APIError { throw e }
        catch { throw APIError.transport(error.localizedDescription) }
    }
    /// The same stream through `EventStream`'s reconnect and backoff. `since` is the last seq held.
    func codeEventStream(_ id: String, since: @escaping @Sendable () -> Int, onFrame: @escaping @Sendable (CodeStreamFrame) -> Void, onState: @escaping @Sendable (EventStream.State) -> Void) -> EventStream {
        EventStream(activity: false, open: { [self] after, _ in
            let bytes = try await openCodeStream(id, after: after)
            return EventStream.ByteSource { c in
                let t = Task { do { for try await b in bytes { c.yield(b) }; c.finish() } catch { c.finish(throwing: error) } }
                c.onTermination = { _ in t.cancel() }
            }
        }, since: since, onEvent: { if let f = CodeStreamFrame(sse: $0) { onFrame(f) } }, onState: onState)
    }
}

/// One frame of the live transcript stream.
public enum CodeStreamFrame: Equatable, Sendable {
    case event(CodeEvent)
    /// The gap is too big to replay: page through GET /events from this seq.
    case snapshot(Int)
    /// The turn's text so far (token streaming, never stored); nil = it ended.
    case partial(String?)

    public init?(sse e: SSEEvent) {
        let d = Data(e.data.utf8)
        switch e.event {
        case "ev": guard let x = try? JSONDecoder().decode(CodeEvent.self, from: d) else { return nil }; self = .event(x)
        case "snapshot": guard let n = (try? JSONDecoder().decode([String: Int].self, from: d))?["seq"] else { return nil }; self = .snapshot(n)
        case "partial": self = .partial((try? JSONDecoder().decode([String: String?].self, from: d))?["text"] ?? nil)
        default: return nil
        }
    }
}
