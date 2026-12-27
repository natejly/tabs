import Foundation

// Codable mirrors of packages/protocol/src/index.ts. Decoding is lenient: optional fields are optional,
// enums fall back instead of throwing, and an unknown or malformed entry body becomes `.unknown(kind:)`.

// MARK: - JSON value (for `unknown` payloads: tool input, widget data, settings)

public enum JSONValue: Codable, Equatable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else if let o = try? c.decode([String: JSONValue].self) { self = .object(o) }
        else { self = .null }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    public subscript(key: String) -> JSONValue? {
        if case .object(let o) = self { return o[key] }
        return nil
    }
    public var stringValue: String? { if case .string(let s) = self { return s }; return nil }
    public var boolValue: Bool? { if case .bool(let b) = self { return b }; return nil }
    public var numberValue: Double? { if case .number(let n) = self { return n }; return nil }
    public var arrayValue: [JSONValue]? { if case .array(let a) = self { return a }; return nil }
}

// MARK: - Small shared shapes

public struct ImageInput: Codable, Equatable, Hashable, Sendable {
    public var mediaType: String
    public var dataBase64: String
    public init(mediaType: String, dataBase64: String) { self.mediaType = mediaType; self.dataBase64 = dataBase64 }
}

public struct AttachmentRef: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var kind: String?
    public var size: Int?
    public var pages: Int?
    public init(id: String, name: String, kind: String? = nil, size: Int? = nil, pages: Int? = nil) {
        self.id = id; self.name = name; self.kind = kind; self.size = size; self.pages = pages
    }
}

public struct MentionChip: Codable, Equatable, Hashable, Sendable {
    public var type: String?
    public var id: String
    public var name: String
}

public struct BotFrom: Codable, Equatable, Hashable, Sendable {
    public var agentId: String
    public var name: String
    public var hop: Int?
    public var exchangeId: String?
    public var replyTo: String?
    public var delegated: Delegated?
    public struct Delegated: Codable, Equatable, Hashable, Sendable { public var messageId: String }
}

public struct Proactive: Codable, Equatable, Hashable, Sendable {
    public var source: String
    public var why: String
}

public struct Presentation: Codable, Equatable, Hashable, Sendable {
    public struct Item: Codable, Equatable, Hashable, Sendable {
        public var icon: String?
        public var primary: String
        public var secondary: String?
        public var meta: String?
        public var href: String?
        public var bot: String?
    }
    public struct Field: Codable, Equatable, Hashable, Sendable { public var label: String; public var value: String }
    public var title: String
    public var summary: String?
    public var items: [Item]?
    public var fields: [Field]?
    public var warning: String?
}

public struct TurnStats: Codable, Equatable, Hashable, Sendable {
    public var model: String?
    public var inputTokens: Int?
    public var outputTokens: Int?
    public var usd: Double?
    public var ms: Double?
    public var toolCalls: Int?
}

public struct PlanItem: Codable, Equatable, Hashable, Sendable { public var content: String; public var status: String; public var id: String?; public var dependsOn: [String]?; public var result: String?; public var reason: String?; public var blockedBy: String?; public var state: String? }
public struct DigestItem: Codable, Equatable, Hashable, Sendable {
    public var entryId: String; public var source: String?; public var why: String?; public var preview: String
}

// MARK: - Entry bodies (one struct per kind in the TS union)

public enum ApprovalStatus: String, Codable, Equatable, Hashable, Sendable {
    case pending, approved, denied
    case autoApproved = "auto_approved"
    case autoBlocked = "auto_blocked"
    case expired, skipped
    case other

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = ApprovalStatus(rawValue: raw) ?? .other
    }
}

public struct UserMessageBody: Codable, Equatable, Hashable, Sendable {
    public var text: String
    public var images: [ImageInput]?
    public var attachments: [AttachmentRef]?
    public var initiator: String?
    public var mentions: [MentionChip]?
    public var from: BotFrom?
    public var steering: Bool?
    public var reactions: [Reaction]? = nil
    public var replyTo: String? = nil
}

public struct AssistantTextBody: Codable, Equatable, Hashable, Sendable {
    public var text: String
    public var streaming: Bool?
    public var turn: TurnStats?
    public var tag: String?
    public var plain: Bool?
    public var proactive: Proactive?
    public var held: Bool?
    public var reactions: [Reaction]? = nil
    public var replyTo: String? = nil
}

public struct ThinkingBody: Codable, Equatable, Hashable, Sendable { public var summary: String?; public var streaming: Bool? }

public struct ToolCallBody: Codable, Equatable, Hashable, Sendable {
    public var toolUseId: String
    public var name: String
    public var surface: String?
    public var input: JSONValue?
    public var status: String?
    public var output: String?
    public var outputTail: String?
    public var startedAt: Double?
    public var endedAt: Double?
    public var tainted: Bool?
    public var via: String?
}

public struct ApprovalBody: Codable, Equatable, Hashable, Sendable {
    public struct Vault: Codable, Equatable, Hashable, Sendable {
        public struct Request: Codable, Equatable, Hashable, Sendable {
            public var kind: String?; public var note: String?; public var tools: [String]?; public var sites: [String]?
        }
        public var secret: String
        public var request: Request?
    }
    public var approvalId: String
    public var toolUseId: String?
    public var surface: String
    public var title: String
    public var summary: String
    public var detail: String?
    public var presentation: Presentation?
    public var status: ApprovalStatus
    public var decidedBy: String?
    public var reason: String?
    public var expiresAt: Double?
    public var unattended: Bool?
    public var strength: String?
    public var nonce: String?
    public var vault: Vault?
    public var edited: [String]?
    /// "Always allow" on this card grants the tool to the Bot (`Agent.allowTools`); nil on forced cards.
    public var grant: Bool?
    /// A "remember" card (label of its button): never offers Always allow.
    public var remember: String?
    /// The Bot's own model recommendation on a Claude Code approval.
    public struct Suggestion: Codable, Equatable, Hashable, Sendable { public var decision: String; public var reason: String }
    public var model: Suggestion?
    /// Plain-English "what and why" for the command; nil on older servers.
    public var intent: String?
    /// What "Allow for this chat" would remember (e.g. `Bash: git status*`); nil when not offered.
    public var chatScope: String?
    /// A plugin's muted info line (e.g. accounts the Bot is signed in to); nil when none.
    public var note: String?
    /// sha256 of what will run; nil on pre-upgrade cards (which can no longer be answered from here).
    public var actionHash: String?
    /// The exact auto-review rule "Make rule" would add (unattended cards only).
    public var rule: String?
    /// Auto mode's one-line reason for asking, set on pending cards.
    public var autoReason: String?
    /// The raw command or change (what `detail` is built from).
    public var command: String?
    /// The server cut `command` or `detail`; structured so worker text cannot fake or hide it.
    public var detailCut: Bool?
    /// Answered on a plugin's own card: the chat draws no card for it.
    public var folded: Bool?
}

public struct ChatRule: Codable, Sendable, Identifiable, Equatable {
    public var id: String; public var botId: String; public var toolName: String
    public var pattern: String?; public var label: String; public var createdAt: Double
}

public struct RoutineEventBody: Codable, Equatable, Hashable, Sendable { public var routineId: String; public var name: String; public var event: String }
public struct RoutineReportBody: Codable, Equatable, Hashable, Sendable {
    public var routineId: String; public var name: String; public var text: String
    public var done: Bool?; public var proactive: Proactive?; public var held: Bool?
}
public struct TaskEventBody: Codable, Equatable, Hashable, Sendable {
    public var taskId: String; public var taskKind: String?; public var title: String; public var event: String; public var result: String?
}
public struct DocumentBody: Codable, Equatable, Hashable, Sendable { public var documentId: String; public var title: String }
public struct ArtifactBody: Codable, Equatable, Hashable, Sendable {
    public var type: String; public var id: String; public var title: String; public var version: Int?
}
public struct OutboxBody: Codable, Equatable, Hashable, Sendable {
    public struct From: Codable, Equatable, Hashable, Sendable { public var email: String; public var color: String?; public var label: String? }
    public struct Verify: Codable, Equatable, Hashable, Sendable { public var state: String; public var diffs: [String]? }
    public var id: String
    public var pluginId: String?
    public var summary: String
    public var dueAt: Double?
    public var status: String
    public var error: String?
    public var from: From?
    public var to: [String]?
    public var cc: [String]?
    public var bcc: [String]?
    public var subject: String?
    public var preview: String?
    public var holdMs: Double?
    public var url: String?
    public var verify: Verify?
}
public struct WidgetBody: Codable, Equatable, Hashable, Sendable {
    public var pluginId: String?; public var type: String; public var data: JSONValue?
    public var fallback: String; public var state: String?; public var note: String?; public var toolUseId: String?
    /// Server-built card (CardModel); raw JSON so a malformed one can never fail the entry decode. See WidgetCardModel(card:).
    public var card: JSONValue?
}
public struct ErrorBody: Codable, Equatable, Hashable, Sendable { public var message: String; public var code: String? }
/// `fresh`: the Start fresh divider. The Bot's context begins after it; history above stays.
public struct NoticeBody: Codable, Equatable, Hashable, Sendable { public var text: String; public var fresh: Bool? }
public struct EventLineOpen: Codable, Equatable, Hashable, Sendable { public var kind: String; public var id: String? }
public struct EventLineBody: Codable, Equatable, Hashable, Sendable { public var text: String; public var open: EventLineOpen?; public var items: [String]? }
public struct DigestBody: Codable, Equatable, Hashable, Sendable { public var items: [DigestItem] }
public struct PlanBody: Codable, Equatable, Hashable, Sendable { public var todos: [PlanItem] }
public struct CrewEventBody: Codable, Equatable, Hashable, Sendable { public var type: String; public var botId: String; public var text: String }
public struct SuggestionBody: Codable, Equatable, Hashable, Sendable {
    public var suggestionId: String
    public var suggestionKind: String?
    public var payload: JSONValue?
    public var title: String
    public var reason: String
    public var status: String
    public var note: String?
    public var proactive: Proactive?
    public var held: Bool?
}

public enum EntryBody: Codable, Equatable, Hashable, Sendable {
    case userMessage(UserMessageBody)
    case assistantText(AssistantTextBody)
    case thinking(ThinkingBody)
    case toolCall(ToolCallBody)
    case approval(ApprovalBody)
    case routineEvent(RoutineEventBody)
    case routineReport(RoutineReportBody)
    case taskEvent(TaskEventBody)
    case document(DocumentBody)
    case artifact(ArtifactBody)
    case outbox(OutboxBody)
    case widget(WidgetBody)
    case error(ErrorBody)
    case eventLine(EventLineBody)
    case notice(NoticeBody)
    case digest(DigestBody)
    case plan(PlanBody)
    case crewEvent(CrewEventBody)
    case suggestion(SuggestionBody)
    /// A kind this build does not know, or a known kind whose fields did not decode. Never an error.
    case unknown(kind: String)

    private enum Key: String, CodingKey { case kind }

    public var kind: String {
        switch self {
        case .userMessage: return "user_message"
        case .assistantText: return "assistant_text"
        case .thinking: return "thinking"
        case .toolCall: return "tool_call"
        case .approval: return "approval"
        case .routineEvent: return "routine_event"
        case .routineReport: return "routine_report"
        case .taskEvent: return "task_event"
        case .document: return "document"
        case .artifact: return "artifact"
        case .outbox: return "outbox"
        case .widget: return "widget"
        case .error: return "error"
        case .eventLine: return "event_line"
        case .notice: return "notice"
        case .digest: return "digest"
        case .plan: return "plan"
        case .crewEvent: return "crew_event"
        case .suggestion: return "suggestion"
        case .unknown(let k): return k
        }
    }

    public init(from decoder: Decoder) throws {
        let kind = (try? decoder.container(keyedBy: Key.self).decode(String.self, forKey: .kind)) ?? ""
        do {
            switch kind {
            case "user_message": self = .userMessage(try UserMessageBody(from: decoder))
            case "assistant_text": self = .assistantText(try AssistantTextBody(from: decoder))
            case "thinking": self = .thinking(try ThinkingBody(from: decoder))
            case "tool_call": self = .toolCall(try ToolCallBody(from: decoder))
            case "approval": self = .approval(try ApprovalBody(from: decoder))
            case "routine_event": self = .routineEvent(try RoutineEventBody(from: decoder))
            case "routine_report": self = .routineReport(try RoutineReportBody(from: decoder))
            case "task_event": self = .taskEvent(try TaskEventBody(from: decoder))
            case "document": self = .document(try DocumentBody(from: decoder))
            case "artifact": self = .artifact(try ArtifactBody(from: decoder))
            case "outbox": self = .outbox(try OutboxBody(from: decoder))
            case "widget": self = .widget(try WidgetBody(from: decoder))
            case "error": self = .error(try ErrorBody(from: decoder))
            case "event_line": self = .eventLine(try EventLineBody(from: decoder))
            case "notice": self = .notice(try NoticeBody(from: decoder))
            case "digest": self = .digest(try DigestBody(from: decoder))
            case "plan": self = .plan(try PlanBody(from: decoder))
            case "crew_event": self = .crewEvent(try CrewEventBody(from: decoder))
            case "suggestion": self = .suggestion(try SuggestionBody(from: decoder))
            default: self = .unknown(kind: kind)
            }
        } catch {
            self = .unknown(kind: kind)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(kind, forKey: .kind)
        switch self {
        case .userMessage(let b): try b.encode(to: encoder)
        case .assistantText(let b): try b.encode(to: encoder)
        case .thinking(let b): try b.encode(to: encoder)
        case .toolCall(let b): try b.encode(to: encoder)
        case .approval(let b): try b.encode(to: encoder)
        case .routineEvent(let b): try b.encode(to: encoder)
        case .routineReport(let b): try b.encode(to: encoder)
        case .taskEvent(let b): try b.encode(to: encoder)
        case .document(let b): try b.encode(to: encoder)
        case .artifact(let b): try b.encode(to: encoder)
        case .outbox(let b): try b.encode(to: encoder)
        case .widget(let b): try b.encode(to: encoder)
        case .error(let b): try b.encode(to: encoder)
        case .eventLine(let b): try b.encode(to: encoder)
        case .notice(let b): try b.encode(to: encoder)
        case .digest(let b): try b.encode(to: encoder)
        case .plan(let b): try b.encode(to: encoder)
        case .crewEvent(let b): try b.encode(to: encoder)
        case .suggestion(let b): try b.encode(to: encoder)
        case .unknown: break
        }
    }
}

public struct Entry: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var seq: Int
    public var updatedSeq: Int
    public var entryId: String
    public var agentId: String
    public var sessionId: String?
    public var authorAgentId: String?
    public var body: EntryBody
    public var createdAt: Double

    public var id: String { entryId }

    public init(seq: Int, updatedSeq: Int? = nil, entryId: String, agentId: String, sessionId: String? = nil, authorAgentId: String? = nil, body: EntryBody, createdAt: Double = 0) {
        self.seq = seq; self.updatedSeq = updatedSeq ?? seq; self.entryId = entryId; self.agentId = agentId
        self.sessionId = sessionId; self.authorAgentId = authorAgentId; self.body = body; self.createdAt = createdAt
    }

    private enum CodingKeys: String, CodingKey { case seq, updatedSeq, entryId, agentId, sessionId, authorAgentId, body, createdAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        seq = try c.decode(Int.self, forKey: .seq)
        updatedSeq = try c.decodeIfPresent(Int.self, forKey: .updatedSeq) ?? seq
        entryId = try c.decode(String.self, forKey: .entryId)
        agentId = try c.decode(String.self, forKey: .agentId)
        sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId)
        authorAgentId = try c.decodeIfPresent(String.self, forKey: .authorAgentId)
        body = (try? c.decode(EntryBody.self, forKey: .body)) ?? .unknown(kind: "")
        createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
    }
}

public struct TranscriptResponse: Codable, Sendable { public var entries: [Entry] }

/// Merge entries by `entryId` (newer `updatedSeq` wins), result ordered by `seq`. `list` is already ordered and unique;
/// streaming updates the newest entry, so the match is searched from the end and replaced in place.
public func upsertEntries(_ list: [Entry], _ incoming: [Entry]) -> [Entry] {
    var out = list
    for e in incoming {
        if let i = out.lastIndex(where: { $0.entryId == e.entryId }) {
            if out[i].updatedSeq > e.updatedSeq { continue }
            if out[i].seq == e.seq { out[i] = e; continue }
            out.remove(at: i)
        }
        if let last = out.last, e.seq < last.seq {
            var lo = 0, hi = out.count
            while lo < hi { let m = (lo + hi) / 2; if out[m].seq <= e.seq { lo = m + 1 } else { hi = m } }
            out.insert(e, at: lo)
        } else { out.append(e) }
    }
    return out
}

// MARK: - Agents and crews

public enum AgentStatus: String, Codable, Equatable, Hashable, Sendable {
    case idle, thinking, working, waiting
    public init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self)) ?? "idle"
        self = AgentStatus(rawValue: raw) ?? .idle
    }
    /// The status word shown in the header (lib/bean.ts `CALLS`).
    public var call: String {
        switch self {
        case .idle: return "Ready"
        case .thinking: return "Thinking"
        case .working: return "Working"
        case .waiting: return "Needs you"
        }
    }
}

public struct Proactivity: Codable, Equatable, Hashable, Sendable {
    public struct Heartbeat: Codable, Equatable, Hashable, Sendable {
        public var enabled: Bool; public var everyMinutes: Int
        public init(enabled: Bool, everyMinutes: Int) { self.enabled = enabled; self.everyMinutes = everyMinutes }
    }
    public struct Hours: Codable, Equatable, Hashable, Sendable {
        public var start: String; public var end: String
        public init(start: String, end: String) { self.start = start; self.end = end }
    }
    public var heartbeat: Heartbeat
    public var activeHours: Hours?
    public var digestTime: String?
    public init(heartbeat: Heartbeat, activeHours: Hours?, digestTime: String?) {
        self.heartbeat = heartbeat; self.activeHours = activeHours; self.digestTime = digestTime
    }
    private enum CodingKeys: String, CodingKey { case heartbeat, activeHours, digestTime }
    // The server treats `null` as "off", so encode it explicitly.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(heartbeat, forKey: .heartbeat)
        try c.encode(activeHours, forKey: .activeHours)
        try c.encode(digestTime, forKey: .digestTime)
    }
}

public struct Agent: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var emoji: String?
    public var color: String?
    public var instructions: String?
    public var model: String?
    public var kind: String?
    public var isMain: Bool?
    public var status: AgentStatus
    public var currentSessionId: String?
    public var proactivity: Proactivity?
    public var plugins: [String]?
    public var skills: [String]?
    public var lastActiveAt: Double?
    public var archived: Bool?
    public var pauseBotMessages: Bool?
    public var hidden: Bool?
    public var markedUnread: Bool?
    public var role: String?
    public var roleBy: String?
    public var createdAt: Double?
    /// Look: blade pattern (the color is `color`) and the corner role badge override ("none" hides it).
    public var blade: String?
    public var badge: String?
    /// Expressive parts (glyph, hat, eyewear, accessory, accent); nil draws the plain pebble.
    public var avatar: AvatarSpec?
    public var avatarBy: String?
    /// Plan mode: the Bot explores and asks, then proposes a plan to approve.
    public var planMode: Bool?
    /// Skip permissions: owner turns auto-approve gated tools; cleared by a new chat and on server start.
    public var skipPermissions: Bool?
    /// Auto mode: a classifier allows, asks or denies each gated call; floors (sends, payments, force-push, secrets, deletes) always ask.
    public var autoMode: Bool?
    /// This chat's permission step as an autonomy level ("careful" / "balanced" / "high"); overrides the global level for this chat. Cleared by a new chat.
    public var autonomy: String?
    /// Tools the Bot may use without asking (set by "Always allow" on an approval card).
    public var allowTools: [String]?
    /// "Run work on": `cloud` (the server's computer) or `local` (where the owner uses Tabs); nil follows Settings (Auto).
    public var runOn: String?

    private enum CodingKeys: String, CodingKey {
        case runOn, allowTools, avatar, avatarBy, planMode, skipPermissions, autoMode, autonomy
        case id, name, emoji, color, instructions, model, kind, isMain, status, currentSessionId, proactivity, plugins, skills
        case lastActiveAt, archived, pauseBotMessages, hidden, markedUnread, role, roleBy, createdAt, blade, badge
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? id
        emoji = try c.decodeIfPresent(String.self, forKey: .emoji)
        color = try c.decodeIfPresent(String.self, forKey: .color)
        instructions = try c.decodeIfPresent(String.self, forKey: .instructions)
        model = try c.decodeIfPresent(String.self, forKey: .model)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        isMain = try c.decodeIfPresent(Bool.self, forKey: .isMain)
        status = try c.decodeIfPresent(AgentStatus.self, forKey: .status) ?? .idle
        currentSessionId = try c.decodeIfPresent(String.self, forKey: .currentSessionId)
        proactivity = try? c.decodeIfPresent(Proactivity.self, forKey: .proactivity)
        plugins = try c.decodeIfPresent([String].self, forKey: .plugins)
        skills = try c.decodeIfPresent([String].self, forKey: .skills)
        lastActiveAt = try c.decodeIfPresent(Double.self, forKey: .lastActiveAt)
        archived = try c.decodeIfPresent(Bool.self, forKey: .archived)
        pauseBotMessages = try c.decodeIfPresent(Bool.self, forKey: .pauseBotMessages)
        hidden = try c.decodeIfPresent(Bool.self, forKey: .hidden)
        markedUnread = try c.decodeIfPresent(Bool.self, forKey: .markedUnread)
        role = try c.decodeIfPresent(String.self, forKey: .role)
        roleBy = try c.decodeIfPresent(String.self, forKey: .roleBy)
        createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt)
        blade = try? c.decodeIfPresent(String.self, forKey: .blade)
        badge = try? c.decodeIfPresent(String.self, forKey: .badge)
        avatar = try? c.decodeIfPresent(AvatarSpec.self, forKey: .avatar)
        avatarBy = try? c.decodeIfPresent(String.self, forKey: .avatarBy)
        planMode = try? c.decodeIfPresent(Bool.self, forKey: .planMode)
        skipPermissions = try? c.decodeIfPresent(Bool.self, forKey: .skipPermissions)
        autoMode = try? c.decodeIfPresent(Bool.self, forKey: .autoMode)
        autonomy = try? c.decodeIfPresent(String.self, forKey: .autonomy)
        allowTools = try? c.decodeIfPresent([String].self, forKey: .allowTools)
        runOn = try? c.decodeIfPresent(String.self, forKey: .runOn)
    }
}

/// PATCH /api/agents/:id body (also POST /api/agents): only the fields that are set are sent (non-Dev-mode fields only).
public struct AgentPatch: Codable, Equatable, Sendable {
    public var name: String?
    public var emoji: String?
    public var color: String?
    public var instructions: String?
    public var proactivity: Proactivity?
    public var hidden: Bool?
    public var markedUnread: Bool?
    public var archived: Bool?
    public var pauseBotMessages: Bool?
    public var role: String?
    public var roleBy: String?
    public var blade: String?
    public var avatar: AvatarSpec?
    public var avatarBy: String?
    public var planMode: Bool?
    public var skipPermissions: Bool?
    public var autoMode: Bool?
    public var autonomy: String?
    public var allowTools: [String]?
    public init(allowTools: [String]? = nil, planMode: Bool? = nil, skipPermissions: Bool? = nil, autoMode: Bool? = nil, autonomy: String? = nil, name: String? = nil, emoji: String? = nil, color: String? = nil, instructions: String? = nil, proactivity: Proactivity? = nil, hidden: Bool? = nil, markedUnread: Bool? = nil, archived: Bool? = nil, pauseBotMessages: Bool? = nil, role: String? = nil, roleBy: String? = nil, blade: String? = nil, avatar: AvatarSpec? = nil, avatarBy: String? = nil) {
        self.allowTools = allowTools; self.blade = blade; self.avatar = avatar; self.avatarBy = avatarBy; self.planMode = planMode; self.skipPermissions = skipPermissions; self.autoMode = autoMode; self.autonomy = autonomy
        self.name = name; self.emoji = emoji; self.color = color; self.instructions = instructions; self.proactivity = proactivity
        self.hidden = hidden; self.markedUnread = markedUnread; self.archived = archived; self.pauseBotMessages = pauseBotMessages; self.role = role; self.roleBy = roleBy
    }
}

public struct Crew: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var color: String?
    public var memberIds: [String]
    public var instructions: String?
    public var threadSessionId: String?
    public var createdAt: Double?
    private enum CodingKeys: String, CodingKey { case id, name, color, memberIds, instructions, threadSessionId, createdAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? id
        color = try c.decodeIfPresent(String.self, forKey: .color)
        memberIds = try c.decodeIfPresent([String].self, forKey: .memberIds) ?? []
        instructions = try c.decodeIfPresent(String.self, forKey: .instructions)
        threadSessionId = try c.decodeIfPresent(String.self, forKey: .threadSessionId)
        createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt)
    }
}

public struct MergeResult: Codable, Equatable, Sendable { public var files: Int; public var routines: Int; public var memories: Int }

extension CrewLayout {
    /// Same as desktop pin/unpin: add to the end, or drop.
    public func pinning(_ id: String, _ on: Bool) -> CrewLayout {
        var l = self
        l.pins.removeAll { $0 == id }
        if on { l.pins.append(id) }
        return l
    }

    /// Move one crew up (-1) or down (+1) among `crewIds` (display order). Unchanged at either end.
    public func movingCrew(_ id: String, by delta: Int, crewIds: [String]) -> CrewLayout {
        guard let i = crewIds.firstIndex(of: id), crewIds.indices.contains(i + delta) else { return self }
        return movingCrew(from: IndexSet(integer: i), to: delta < 0 ? i - 1 : i + 2, crewIds: crewIds)
    }

    /// Reorder crews without changing the interleaved Bot order.
    public func movingCrew(from offsets: IndexSet, to destination: Int, crewIds: [String]) -> CrewLayout {
        let ids = Set(crewIds)
        var crewOrder = order.filter(ids.contains)
        let moved = offsets.compactMap { crewOrder.indices.contains($0) ? crewOrder[$0] : nil }
        crewOrder.removeAll { moved.contains($0) }
        let target = min(max(0, destination - offsets.filter { $0 < destination }.count), crewOrder.count)
        crewOrder.insert(contentsOf: moved, at: target)
        var next = crewOrder.makeIterator()
        var layout = self
        layout.order = order.map { ids.contains($0) ? next.next()! : $0 }
        return layout
    }
}

extension Crew {
    public func orderedMembers(selected: Set<String>) -> [String] {
        memberIds.filter(selected.contains) + selected.subtracting(memberIds).sorted()
    }
}

public struct CrewLayout: Codable, Equatable, Hashable, Sendable {
    public var order: [String]
    public var pins: [String]
    public init(order: [String] = [], pins: [String] = []) {
        self.order = order; self.pins = pins
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        order = try c.decodeIfPresent([String].self, forKey: .order) ?? []
        pins = try c.decodeIfPresent([String].self, forKey: .pins) ?? []
    }
    private enum CodingKeys: String, CodingKey { case order, pins }
}

public struct CrewsState: Codable, Equatable, Sendable {
    public var crews: [Crew]
    public var layout: CrewLayout
    public init(crews: [Crew] = [], layout: CrewLayout = CrewLayout()) { self.crews = crews; self.layout = layout }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        crews = try c.decodeIfPresent([Crew].self, forKey: .crews) ?? []
        layout = try c.decodeIfPresent(CrewLayout.self, forKey: .layout) ?? CrewLayout()
    }
    private enum CodingKeys: String, CodingKey { case crews, layout }
}

public struct CrewFloor: Codable, Equatable, Sendable {
    public var crewId: String
    public var running: Bool
    public var thinking: [String]
    public var paused: String?
}

public struct BotExchange: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var kind: String?
    public var from: String
    public var to: String
    public var toCrew: Bool?
    public var text: String
    public var status: String
    public var at: Double
    public var replyText: String?
    public var hop: Int?
    public var note: String?
}

// MARK: - Tasks, routines, library, usage (parity views decode these)

public struct TaskItem: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var agentId: String
    public var kind: String?
    public var title: String
    public var status: String
    public var result: String?
    public var startedAt: Double?
    public var endedAt: Double?
    public var retryable: Bool?
    public var retriedAt: Double?
    /// A stop was asked for and the Bot's computer has not confirmed it yet.
    public var stoppingAt: Double?
}
extension TaskItem {
    /// Failed, retryable and not yet retried: the same gate as desktop `canRetry`.
    public var canRetry: Bool { status == "failed" && retryable == true && retriedAt == nil }
}

public struct RoutineResult: Codable, Equatable, Hashable, Sendable { public var at: Double; public var outcome: String; public var text: String? }
/// One entry of GET /api/routines/:id/runs. `status`: running, ok, queued, failed or skipped.
public struct RoutineRun: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var startedAt: Double
    public var endedAt: Double?
    public var status: String
    public var summary: String?
}
public struct Routine: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var agentId: String
    public var name: String
    public var prompt: String?
    public var cron: String?
    public var timezone: String?
    public var paused: Bool?
    public var lastRunAt: Double?
    public var nextRunAt: Double?
    public var trigger: JSONValue?
    public var until: Bool?
    public var state: String?
    public var lastResult: RoutineResult?
    public var needs: String?
    public var reminder: String?
}

public struct LibraryItem: Codable, Equatable, Hashable, Sendable, Identifiable {
    public struct Open: Codable, Equatable, Hashable, Sendable { public var type: String; public var id: String; public var version: Int?; public var fileKind: String? }
    public struct External: Codable, Equatable, Hashable, Sendable { public var url: String; public var provider: String?; public var account: String? }
    public var id: String
    public var pluginId: String?
    public var agentId: String?
    public var kind: String
    public var title: String
    public var mime: String?
    public var size: Int?
    public var createdAt: Double?
    public var updatedAt: Double?
    public var author: String?
    public var match: String?
    public var open: Open?
    public var external: External?
}
public struct LibraryPage: Codable, Equatable, Sendable {
    public var items: [LibraryItem]; public var total: Int
    public init(items: [LibraryItem], total: Int) { self.items = items; self.total = total }
}

public struct UsageRow: Codable, Equatable, Hashable, Sendable {
    public var day: String; public var agentId: String; public var source: String?; public var model: String?
    public var inputTokens: Int?; public var outputTokens: Int?; public var usd: Double; public var priced: Bool?
}
public struct UsageResponse: Codable, Equatable, Sendable {
    public struct Today: Codable, Equatable, Sendable { public var total: Double; public var perBot: [String: Double] }
    public var rows: [UsageRow]; public var today: Today
}
/// `GET /api/usage/limits`: the signed-in coding plans' limit windows (percent used, resets in ms since epoch).
public struct UsageLimitsResponse: Codable, Equatable, Sendable {
    public struct Window: Codable, Equatable, Sendable { public var kind: String; public var label: String?; public var percent: Double?; public var resetsAt: Double? }
    public struct Account: Codable, Equatable, Sendable { public var provider: String; public var plan: String?; public var windows: [Window] }
    public var accounts: [Account]
}
/// `GET /api/usage/range?range=today|7d|30d|month` (the fields the phone reads; `byBot` spend and the rest are ignored).
public struct UsageRangeResponse: Codable, Equatable, Sendable {
    public struct Bot: Codable, Equatable, Sendable { public var id: String; public var usd: Double; public var calls: Int }
    public var range: String
    public var total: Double
    public var prevTotal: Double
    public var calls: Int
    public var bots: [Bot]
    public var unpriced: Bool?
}
public struct AuditEvent: Codable, Equatable, Sendable, Identifiable {
    public var id: String; public var ts: Double; public var kind: String; public var agentId: String?; public var data: JSONValue?
}

// MARK: - Misc request/response shapes

public struct PairCompleteRequest: Codable, Sendable { public var code: String; public var label: String; public var platform: String }
/// `expiresAt` (ms since epoch, sliding 30 days) is absent from older servers.
public struct PairCompleteResponse: Codable, Sendable { public var deviceId: String; public var deviceToken: String; public var expiresAt: Double? }
public struct DeviceMe: Codable, Sendable { public var deviceId: String; public var label: String?; public var expiresAt: Double?; /** "owner" when this token acts as the owner (paired with `pnpm pair --owner --phone`); absent on a limited device. */ public var grant: String?; public var isOwner: Bool { grant == "owner" } }
/// GET /api/devices row; mirrors protocol `Device`. `kind` is phone|computer|home.
public struct Device: Codable, Sendable, Identifiable { public var id: String; public var label: String; public var platform: String; public var kind: String; public var online: Bool; public var lastSeen: Double; public var canRunAgents: Bool; public var revocable: Bool; public var expiresAt: Double?; /** "owner" acts as the owner, "device" is limited; nil on rows without one (the home computer). */ public var grant: String? }
/// POST /api/devices/me/refresh: the rotated token (the old one dies in ~60s).
public struct DeviceRefreshResponse: Codable, Sendable { public var deviceId: String; public var deviceToken: String; public var expiresAt: Double? }

public enum ApprovalResolution: String, Codable, Sendable { case allowOnce = "allow-once", deny, always, alwaysChat = "always-chat" }
public struct ResolveApprovalRequest: Codable, Sendable { public var resolution: ApprovalResolution; public var actionHash: String }
public struct MakeRuleRequest: Codable, Sendable { public var actionHash: String }

public struct SendPromptResponse: Codable, Sendable { public var dispatched: Bool?; public var mode: String? }
public struct InterruptResponse: Codable, Sendable { public var hadActiveRun: Bool? }
public struct StopAllResponse: Codable, Sendable { public var halted: Bool? }

/// Body of POST /api/sendPrompt. `queue` is absent for a plain send, false when steering, true for "Queue for after".
public struct SendPromptRequest: Codable, Equatable, Sendable {
    public enum Mode: Sendable { case send, steer, queue }
    public var agentId: String
    public var messageId: String
    public var text: String
    public var images: [ImageInput]?
    public var attachments: [String]?
    public var queue: Bool?
    public var replyTo: String?

    public init(agentId: String, messageId: String = UUID().uuidString, text: String, images: [ImageInput] = [], attachments: [String] = [], replyTo: String? = nil, mode: Mode = .send) {
        self.agentId = agentId; self.messageId = messageId; self.text = text
        self.images = images.isEmpty ? nil : images
        self.attachments = attachments.isEmpty ? nil : attachments
        self.replyTo = replyTo
        switch mode { case .send: queue = nil; case .steer: queue = false; case .queue: queue = true }
    }
}

public struct ServerError: Codable, Sendable { public var error: String?; public var message: String? }

/// POST /api/crews body: a name and the member Bot ids.
public struct CrewCreate: Codable, Equatable, Sendable {
    public var name: String
    public var memberIds: [String]
    public var instructions: String?
    public init(name: String, memberIds: [String], instructions: String? = nil) { self.name = name; self.memberIds = memberIds; self.instructions = instructions }
}

// MARK: - Context window

public struct ContextSource: Codable, Equatable, Identifiable, Sendable {
    public var id: String; public var label: String; public var group: String; public var kind: String
    public var tokens: Int; public var cachedTokens: Int; public var plugin: String?
    public init(id: String, label: String, group: String, kind: String, tokens: Int, cachedTokens: Int, plugin: String? = nil) {
        self.id = id; self.label = label; self.group = group; self.kind = kind; self.tokens = tokens; self.cachedTokens = cachedTokens; self.plugin = plugin
    }
}
public struct ContextCompaction: Codable, Equatable, Sendable { public var turns: Int; public var before: Int; public var after: Int }
public struct ContextResponse: Codable, Equatable, Sendable {
    public var model: String; public var window: Int; public var used: Int
    public var lastTurnAt: Double?; public var sources: [ContextSource]?; public var breakpoints: [String]?
    public var compaction: ContextCompaction?
}
public struct ManifestItem: Codable, Equatable, Identifiable, Sendable {
    public var id: String; public var kind: String; public var label: String; public var how: String; public var plugin: String?
}
public struct CtxPanelResponse: Codable, Equatable, Sendable {
    public var manifest: [ManifestItem]; public var hasRequest: Bool
}
