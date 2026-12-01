import Foundation

/// The model picker's data: a port of desktop ModelSelect.tsx `groupModels` and ComposerModel.tsx `useChatModel`.
public enum ModelPick {
    public struct Option: Equatable, Sendable, Identifiable { public var id: String; public var label: String; public var tag: String }
    public struct Group: Equatable, Sendable, Identifiable { public var label: String; public var options: [Option]; public var id: String { label } }

    /// One row per model, grouped by who pays: ChatGPT plan, Claude plan, API key, and the server's own computer ("On <server> (free)", named after the server).
    /// A model on both a plan and a key is listed once, under the plan. Lenient: a row or field that does not decode is skipped, never the whole list.
    public static func groups(fromProviders j: JSONValue, server: String) -> [Group] {
        let host = server.trimmingCharacters(in: .whitespaces).isEmpty ? "the server" : server
        let meta: [(key: String, label: String, tag: String)] = [
            ("plan", "Your ChatGPT plan", "ChatGPT plan"), ("claude", "Your Claude plan", "Claude plan"),
            ("key", "API key (pay per use)", "API key"), ("local", "On \(host) (free)", "On \(host)"),
        ]
        var buckets: [String: [Option]] = [:], seen = Set<String>()
        func take(_ id: String?, _ label: String?, _ g: String) {
            guard let id, !id.isEmpty, seen.insert(id).inserted, let m = meta.first(where: { $0.key == g }) else { return }
            buckets[g, default: []].append(Option(id: id, label: label ?? id, tag: m.tag))
        }
        let providers = j.arrayValue ?? []
        for p in providers { for m in p["models"]?.arrayValue ?? [] where m["pays"]?.stringValue == "plan" { take(m["id"]?.stringValue, m["label"]?.stringValue, p["id"]?.stringValue == "claude-cli" ? "claude" : "plan") } }
        for p in providers {
            let pid = p["id"]?.stringValue
            if pid != "local", p["connected"]?.boolValue != true, p["custom"]?.boolValue != true { continue }
            if pid == "local", p["connected"]?.boolValue != true { continue }
            for m in p["models"]?.arrayValue ?? [] where m["pays"]?.stringValue != "plan" {
                take(m["id"]?.stringValue, m["label"]?.stringValue, pid == "local" || m["pays"]?.stringValue == "local" ? "local" : "key")
            }
        }
        return meta.compactMap { m in buckets[m.key].map { Group(label: m.label, options: $0) } }
    }

    /// `anthropic:` is implied for a bare id (older Bots).
    public static func full(_ id: String) -> String { !id.isEmpty && !id.contains(":") ? "anthropic:\(id)" : id }

    /// GET /api/agents/:id/chatprefs.
    public struct Prefs: Codable, Equatable, Sendable {
        public var model: String?
        public var effort: String?
        public var botModel: String?
        public var botEffort: String?
        /// false: this chat's pick is on a provider that is no longer connected (turns use the Bot's own).
        public var usable: Bool?
        public init(model: String? = nil, effort: String? = nil, botModel: String? = nil, botEffort: String? = nil, usable: Bool? = nil) {
            self.model = model; self.effort = effort; self.botModel = botModel; self.botEffort = botEffort; self.usable = usable
        }
    }

    /// The model this chat runs on: its own pick (unless that provider is gone), else the Bot's, else Settings.
    public static func effective(prefs: Prefs?, botModel: String?, settingsModel: String?) -> String {
        let own = prefs?.usable == false ? nil : prefs?.model
        return full([own, prefs?.botModel, botModel, settingsModel].compactMap { $0 }.first { !$0.isEmpty } ?? "")
    }

    /// Friendly name: the label the server gave it, else "Claude Sonnet 5.5" for a claude id, else the bare id.
    public static func name(_ id: String, groups: [Group]) -> String {
        if id.isEmpty { return "Default model" }
        if let o = groups.flatMap(\.options).first(where: { $0.id == id }) { return o.label }
        let bare = id.split(separator: ":", maxSplits: 1).last.map(String.init) ?? id
        guard bare.hasPrefix("claude-") else { return bare }
        var parts = bare.split(separator: "-").map(String.init)
        if let l = parts.last, l.count == 8, Int(l) != nil { parts.removeLast() }
        var out: [String] = [], digits: [String] = []
        for p in parts { if Int(p) != nil { digits.append(p) } else { if !digits.isEmpty { out.append(digits.joined(separator: ".")); digits = [] }; out.append(p.capitalized) } }
        if !digits.isEmpty { out.append(digits.joined(separator: ".")) }
        return out.joined(separator: " ")
    }
}

/// Thinking effort levels (desktop ComposerModel.tsx LEVELS).
public enum EffortLevel {
    public static let all: [(id: String, label: String, desc: String)] = [
        ("low", "Low", "Quick answers, little thinking"), ("medium", "Medium", "Balanced"), ("high", "High", "Thinks longest; slowest and costliest"),
    ]
    public static func label(_ id: String?) -> String { all.first { $0.id == id }?.label ?? "Medium" }
}

public extension BoathouseAPI {
    /// PUT /api/agents/:id/chatprefs {effort}: this chat only; nil clears the pick so the Bot's default applies again.
    func setChatEffort(_ id: String, effort: String?) async throws { let _: JSONValue = try await call("PUT", "/api/agents/\(id)/chatprefs", body: ["effort": effort.map(JSONValue.string) ?? .null]) }
    func chatPrefs(_ id: String) async throws -> ModelPick.Prefs { try await call("GET", "/api/agents/\(id)/chatprefs") }
}
