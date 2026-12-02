import Foundation

/// The composer's slash commands: the phone's share of desktop lib/commands.ts. Desktop-only ones (/knowledge, /library, /context, /edit, /guide, /meeting, /dev, /remember-all) are left out.
public struct SlashCommand: Equatable, Sendable, Identifiable {
    public var name: String
    public var aliases: [String] = []
    public var args: String?
    public var description: String
    public var id: String { name }
    /// "/plan [text]" as the menu shows it.
    public var usage: String { "/" + name + (args.map { " " + $0 } ?? "") }
}

public enum Slash {
    public static let commands: [SlashCommand] = [
        SlashCommand(name: "clear", aliases: ["fresh", "new"], description: "Start fresh: a new topic with a clean slate"),
        SlashCommand(name: "btw", args: "<text>", description: "Add a side note without derailing the current work"),
        SlashCommand(name: "stop", aliases: ["cancel"], description: "Stop the Bot's current work"),
        SlashCommand(name: "model", args: "<model|default>", description: "Set this chat's model"),
        SlashCommand(name: "screen", aliases: ["computer"], description: "Show this Bot's screen"),
        SlashCommand(name: "remember", args: "<text>", description: "Save a memory without a model turn"),
        SlashCommand(name: "memory", description: "Show what Bots remember"),
        SlashCommand(name: "plan", args: "[text]", description: "Plan first: the Bot explores and asks, then proposes a plan to approve"),
        SlashCommand(name: "help", description: "List commands"),
    ]

    /// "/name args" at the start of the message, else nil (so "/usr/bin" and mid-text slashes stay plain text).
    public static func parse(_ text: String) -> (name: String, args: String)? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let r = t.range(of: #"^/([A-Za-z][\w-]*)(?:\s+([\s\S]*))?$"#, options: .regularExpression) else { return nil }
        let body = t[r].dropFirst()
        let name = body.prefix { !$0.isWhitespace }
        let args = body.dropFirst(name.count).trimmingCharacters(in: .whitespacesAndNewlines)
        return (name.lowercased(), args)
    }

    public static func find(_ name: String) -> SlashCommand? { commands.first { $0.name == name || $0.aliases.contains(name) } }

    /// The popup for what is typed so far: shown while the text starts with "/" and the command name is still being typed (names and aliases, prefix match). Empty after the first space.
    public static func menu(for text: String) -> [SlashCommand] {
        guard text.hasPrefix("/"), !text.contains(where: \.isWhitespace) else { return [] }
        let p = text.dropFirst().lowercased()
        return commands.filter { $0.name.hasPrefix(p) || $0.aliases.contains { $0.hasPrefix(p) } }
    }

    /// What a submitted message means.
    public enum Action: Equatable, Sendable {
        case fresh, stop, screen, memory, help
        case aside(String), remember(String), model(String), plan(String)
        /// A known command with its argument missing: the message to show.
        case usage(String)
        case unknown(String)
    }

    /// nil = not a command: send as a normal message.
    public static func action(for text: String) -> Action? {
        guard let (name, args) = parse(text) else { return nil }
        guard let c = find(name) else { return .unknown(name) }
        switch c.name {
        case "clear": return .fresh
        case "stop": return .stop
        case "screen": return .screen
        case "memory": return .memory
        case "help": return .help
        case "plan": return .plan(args)
        case "btw": return args.isEmpty ? .usage("Usage: /btw <text>") : .aside(args)
        case "remember": return args.isEmpty ? .usage("Usage: /remember <text>") : .remember(args)
        case "model": return args.isEmpty ? .usage("Usage: /model <model|default>") : .model(args)
        default: return nil
        }
    }

    /// What /btw sends: it is an ordinary, non-queued message, so a running turn is steered by the server.
    public static func asideText(_ t: String) -> String { "By the way: \(t)" }

    public struct Model: Equatable, Sendable { public var id: String; public var label: String; public init(id: String, label: String) { self.id = id; self.label = label } }

    /// `/model` choices: "default" is always offered; the rest match the typed text by id or label.
    public static func modelChoices(_ models: [Model], typed: String) -> [Model] {
        let t = typed.trimmingCharacters(in: .whitespaces).lowercased()
        return ([Model(id: "default", label: "Use the default model")] + models).filter { t.isEmpty || $0.id.lowercased().contains(t) || $0.label.lowercased().contains(t) }
    }

    /// Exact pick: the full id, or a label / bare id that matches exactly one model.
    public static func pickModel(_ models: [Model], _ v: String) -> Model? {
        let t = v.lowercased()
        if let m = models.first(where: { $0.id.lowercased() == t }) { return m }
        let hits = models.filter { $0.label.lowercased() == t || ($0.id.split(separator: ":", maxSplits: 1).last.map(String.init) ?? $0.id).lowercased() == t }
        return hits.count == 1 ? hits[0] : nil
    }

    /// The models /api/providers lists as usable: connected (or owner-defined) providers' rows, one per id.
    public static func models(fromProviders j: JSONValue) -> [Model] {
        var seen = Set<String>(), out: [Model] = []
        for p in j.arrayValue ?? [] {
            guard p["connected"]?.boolValue == true || p["custom"]?.boolValue == true else { continue }
            for m in p["models"]?.arrayValue ?? [] {
                guard let id = m["id"]?.stringValue, !id.isEmpty, seen.insert(id).inserted else { continue }
                out.append(Model(id: id, label: m["label"]?.stringValue ?? id))
            }
        }
        return out
    }
}

public extension BoathouseAPI {
    /// POST /api/agents/:id/fresh: a new session with a divider; the transcript is kept.
    func freshSession(_ id: String) async throws { let _: JSONValue = try await call("POST", "/api/agents/\(id)/fresh") }
    /// POST /api/memories {agentId, text}: a memory without a model turn.
    func remember(agentId: String, text: String) async throws {
        struct B: Encodable { var agentId: String; var text: String }
        let _: JSONValue = try await call("POST", "/api/memories", body: B(agentId: agentId, text: text))
    }
    /// PUT /api/agents/:id/chatprefs {model}: this chat only (the Bot keeps its own); nil clears. Owner only.
    func setChatModel(_ id: String, model: String?) async throws { let _: JSONValue = try await call("PUT", "/api/agents/\(id)/chatprefs", body: ["model": model.map(JSONValue.string) ?? .null]) }
    func providers() async throws -> JSONValue { try await call("GET", "/api/providers") }
}

/// One conversation a Bot has had (protocol ThreadInfo). The Main chat is the live one; every other row is read-only history.
public struct ThreadInfo: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var agentId: String
    public var title: String
    public var main: Bool?
    public var createdAt: Double
    public var lastActivityAt: Double
    public var lastMessage: String?

    public init(id: String, agentId: String, title: String, main: Bool? = nil, createdAt: Double = 0, lastActivityAt: Double = 0, lastMessage: String? = nil) {
        self.id = id; self.agentId = agentId; self.title = title; self.main = main; self.createdAt = createdAt; self.lastActivityAt = lastActivityAt; self.lastMessage = lastMessage
    }
    public var shownTitle: String { main == true ? "Main chat" : (title.isEmpty ? "Old thread" : title) }
    /// The old threads, newest first (desktop lib/threads.ts oldThreads).
    public static func old(_ all: [ThreadInfo]) -> [ThreadInfo] { all.filter { $0.main != true }.sorted { $0.lastActivityAt > $1.lastActivityAt } }
}

public extension BoathouseAPI {
    /// GET /api/agents/:id/threads.
    func threads(_ id: String) async throws -> [ThreadInfo] { try await call("GET", "/api/agents/\(id)/threads") }
    /// A past thread's transcript (read-only history): GET /api/agents/:id/transcript?sessionId=.
    func transcript(_ id: String, sessionId: String, limit: Int = 200) async throws -> [Entry] {
        let r: TranscriptResponse = try await call("GET", "/api/agents/\(id)/transcript", query: ["sessionId": sessionId, "limit": String(limit)])
        return r.entries
    }
}
