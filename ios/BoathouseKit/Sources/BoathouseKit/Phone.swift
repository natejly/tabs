import Foundation

// Logic the phone UI shares with its tests: files, reactions, replies, voice routing, the read-only Bot card.

public struct Reaction: Codable, Equatable, Hashable, Sendable {
    public var emoji: String
    public var by: String
    public var at: Double?
    public init(emoji: String, by: String, at: Double? = nil) { self.emoji = emoji; self.by = by; self.at = at }
}

/// The nine the desktop offers, in the same order (`REACTION_EMOJI`).
public let reactionEmoji = ["👍", "❤️", "😂", "✅", "👀", "🎉", "😮", "🙏", "👎", "❓"]

public struct ReactionRequest: Codable, Equatable, Sendable {
    public var emoji: String
    public var on: Bool
    public init(emoji: String, on: Bool) { self.emoji = emoji; self.on = on }
}

public enum FileSaveRules {
    /// UI rule: the only hand edit is markdown. Other kinds stay read-only.
    public static func editable(kind: String?) -> Bool { kind == "md" }
    public static func isConflict(_ error: Error) -> Bool {
        if case APIError.server(let status, _) = error { return status == 409 }
        return false
    }
}

public struct FileNode: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var path: String?
    public var kind: String?
    public var version: Int?
    public var size: Int?
    public var blobId: String?
    public var label: String { path ?? name }
}

public struct FileTree: Codable, Equatable, Sendable {
    public var folders: [String]
    public var files: [FileNode]
}

public struct FileSaveBody: Codable, Equatable, Sendable {
    public var baseVersion: Int
    public var text: String
    public init(baseVersion: Int, text: String) { self.baseVersion = baseVersion; self.text = text }
}

/// Fast / Standard / Best. Empty or unknown stays Standard. Never the model id.
public enum ModelTier {
    public static func label(_ model: String?) -> String {
        let id = (model ?? "").split(separator: ":").last.map(String.init)?.lowercased() ?? ""
        if id.isEmpty { return "Standard" }
        if id.contains("haiku") || id.contains("luna") || id.contains("mini") || id.contains("nano") || id.contains("8b") { return "Fast" }
        if id.contains("opus") || id.contains("astra") { return "Best" }
        return "Standard"
    }
}

public struct BotProfile: Equatable, Sendable {
    public var name: String
    public var avatar: String
    public var instructions: String
    public var model: String
    public var proactivity: String
    public var pinned: Bool
    public var crews: [String]

    public init(agent: Agent, crews state: CrewsState) {
        name = agent.name
        let mark = agent.emoji?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        avatar = mark.isEmpty ? String(agent.name.prefix(1)).uppercased() : mark
        instructions = agent.instructions?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        model = ModelTier.label(agent.model)
        proactivity = Self.proactivity(agent.proactivity)
        pinned = state.layout.pins.contains(agent.id)
        crews = state.crews.filter { $0.memberIds.contains(agent.id) }.map(\.name)
    }

    public static func proactivity(_ p: Proactivity?) -> String {
        guard let p else { return "Off" }
        var parts: [String] = []
        parts.append(p.heartbeat.enabled ? BotEditorForm.intervalLabel(p.heartbeat.everyMinutes) : "Heartbeat off")
        if let h = p.activeHours { parts.append("\(h.start)–\(h.end)") } else { parts.append("Any time") }
        if let d = p.digestTime { parts.append("Digest \(d)") } else { parts.append("No digest") }
        return parts.joined(separator: " · ")
    }
}

public struct VoiceInfo: Codable, Equatable, Sendable {
    public struct Dictation: Codable, Equatable, Sendable { public var available: Bool; public var reason: String? }
    public struct Transcriber: Codable, Equatable, Sendable { public var chosen: String?; public var effective: String?; public var openaiReady: Bool? }
    public var dictation: Dictation
    public var openaiVoices: [String]
    public var transcriber: Transcriber
}

public enum SpeakRoute: Equatable, Sendable { case server(String), device(String?) }

public enum VoicePick {
    /// `openai:alloy` goes to /api/voice/speak when that voice is offered. Anything else is spoken on the phone.
    public static func route(picked: String, openaiVoices: [String]) -> SpeakRoute {
        if picked.hasPrefix("openai:") {
            let name = String(picked.dropFirst("openai:".count))
            return openaiVoices.contains(name) ? .server(name) : .device(nil)
        }
        let name = picked.hasPrefix("device:") ? String(picked.dropFirst("device:".count)) : picked
        return .device(name.isEmpty ? nil : name)
    }

    /// Plain label for the transcriber the Mac is using. The phone does not change it.
    public static func engine(_ info: VoiceInfo?) -> String {
        guard let info else { return "Checking" }
        switch info.transcriber.effective ?? info.transcriber.chosen {
        case "openai": return "OpenAI"
        case "local", "whisper": return "Whisper on your Mac"
        case let other? where !other.isEmpty: return other
        default: return info.dictation.available ? "Ready" : "Not ready on your Mac"
        }
    }
}

public struct TranscribeResult: Codable, Equatable, Sendable { public var text: String }
public struct SpeakRequest: Codable, Equatable, Sendable {
    public var text: String
    public var voice: String
    public init(text: String, voice: String) { self.text = text; self.voice = voice }
}

public struct RealtimeTicket: Codable, Equatable, Sendable {
    public var token: String
    public var expiresAt: Int
    public var url: String
    public var voice: String
}

public struct ChoiceOption: Equatable, Sendable, Identifiable { public var id: String; public var label: String }

public struct ChoiceCard: Equatable, Sendable {
    public enum Kind: Equatable, Sendable { case choice, confirm(String) }
    public var kind: Kind
    public var title: String
    public var body: String?
    public var options: [ChoiceOption]
    public var multi: Bool
    public var other: Bool

    public static func parse(type: String, data: JSONValue?) -> ChoiceCard? {
        guard type == "core.choice" || type == "core.confirm", let data else { return nil }
        let title = data["title"]?.stringValue ?? ""
        guard !title.isEmpty else { return nil }
        let body = data["body"]?.stringValue
        if type == "core.confirm" {
            return ChoiceCard(kind: .confirm(data["label"]?.stringValue ?? "Yes"), title: title, body: body, options: [], multi: false, other: false)
        }
        let options = data["options"]?.arrayValue?.compactMap { item -> ChoiceOption? in
            guard let id = item["id"]?.stringValue, let label = item["label"]?.stringValue else { return nil }
            return ChoiceOption(id: id, label: label)
        } ?? []
        guard options.count >= 2 else { return nil }
        return ChoiceCard(kind: .choice, title: title, body: body, options: options, multi: data["multi"]?.boolValue == true, other: data["other"]?.boolValue != false)
    }
}

public struct WidgetActionBody: Codable, Equatable, Sendable {
    public var action: String
    public var input: [String: String]?
    public init(action: String, input: [String: String]? = nil) { self.action = action; self.input = input }
}

public enum ChatParity {
    public static func quote(of entries: [Entry], id: String?, max: Int = 120) -> String? {
        guard let id, let body = entries.first(where: { $0.entryId == id })?.body else { return nil }
        let raw: String?
        switch body {
        case .userMessage(let m): raw = m.text
        case .assistantText(let m): raw = m.text
        case .widget(let w): raw = w.data?["title"]?.stringValue ?? (w.fallback.isEmpty ? nil : w.fallback)
        default: raw = nil
        }
        guard let raw else { return nil }
        var t = raw.replacingOccurrences(of: #"^\[Answered "[^\n]*?"\]\s*"#, with: "", options: .regularExpression)
        t = t.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return nil }
        return t.count > max ? String(t.prefix(max - 1)) + "…" : t
    }

    /// Stop buttons only when two or more turns are streaming at once. The id passed to interrupt is `replyTo`.
    public static func stoppable(_ entries: [Entry]) -> Set<String> {
        let live: [(String, String)] = entries.compactMap {
            if case .assistantText(let m) = $0.body, m.streaming == true, let reply = m.replyTo, !reply.isEmpty { return ($0.entryId, reply) }
            return nil
        }
        guard Set(live.map(\.1)).count > 1 else { return [] }
        return Set(live.map(\.0))
    }

    public static func wantsHaptic(_ entry: Entry) -> Bool {
        if case .approval(let a) = entry.body, a.status == .pending { return true }
        if case .widget(let w) = entry.body, w.type == "computer.delivered" { return true }
        return false
    }
}
