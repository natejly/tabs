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
    public init(seq: Int, kind: String, text: String? = nil, id: String? = nil, name: String? = nil, input: JSONValue? = nil, toolUseId: String? = nil,
                tail: String? = nil, isError: Bool? = nil, from: String? = nil, after: Int? = nil, failed: Bool? = nil) {
        self.seq = seq; self.kind = kind; self.text = text; self.id = id; self.name = name; self.input = input; self.toolUseId = toolUseId
        self.tail = tail; self.isError = isError; self.from = from; self.after = after; self.failed = failed
    }
}

public struct CodeRow: Equatable, Identifiable, Sendable {
    public enum Kind: Equatable, Sendable {
        case owner, bot(String?), assistant, thinking, system
        /// A tool call with its result once it arrived (`result == nil`: still running).
        case tool(name: String, summary: String, result: String?, isError: Bool)
        case turnEnd(failed: Bool, stopped: Bool)
    }
    public var id: Int
    public var kind: Kind
    public var text: String
    public var agent: String?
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

    public static func rows(_ events: [CodeEvent]) -> [CodeRow] {
        // A rewind voids the rows after `after` up to itself.
        var void = Set<Int>()
        for e in events where e.kind == "rewind" { if let a = e.after { for x in events where x.seq > a && x.seq < e.seq { void.insert(x.seq) } } }
        var results: [String: CodeEvent] = [:]
        for e in events where e.kind == "tool_result" { if let t = e.toolUseId { results[t] = e } }
        var out: [CodeRow] = []
        for e in events where !void.contains(e.seq) {
            let t = (e.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            switch e.kind {
            case "note":
                guard !t.isEmpty else { continue }
                let k: CodeRow.Kind = e.from == "owner" ? .owner : e.from == "bot" ? .bot(nil) : .system
                out.append(CodeRow(id: e.seq, kind: k, text: t, agent: nil))
            case "text": if !t.isEmpty { out.append(CodeRow(id: e.seq, kind: .assistant, text: t, agent: e.agent)) }
            case "thinking": if !t.isEmpty { out.append(CodeRow(id: e.seq, kind: .thinking, text: t, agent: e.agent)) }
            case "tool_use":
                let r = e.id.flatMap { results[$0] }
                out.append(CodeRow(id: e.seq, kind: .tool(name: e.name ?? "tool", summary: summary(name: e.name ?? "", input: e.input), result: r?.tail, isError: r?.isError ?? false), text: "", agent: e.agent))
            case "result": out.append(CodeRow(id: e.seq, kind: .turnEnd(failed: e.failed == true, stopped: e.stopped == true), text: "", agent: nil))
            default: continue // status, queue, task_end, media, tool_result (shown on its call)
            }
        }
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
