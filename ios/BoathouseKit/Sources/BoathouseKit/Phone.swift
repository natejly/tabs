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
    /// HTML files render as a page (JS off, offline) with a source toggle.
    public static func isHtml(name: String) -> Bool { let n = name.lowercased(); return n.hasSuffix(".html") || n.hasSuffix(".htm") }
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
    /// true: rewrite the text in place without making a version; `commitFile` ends the editing session with one.
    public var draft: Bool?
    public init(baseVersion: Int, text: String, draft: Bool? = nil) { self.baseVersion = baseVersion; self.text = text; self.draft = draft }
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
        let raw = agent.emoji?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let mark = raw == "🤖" ? "" : raw // legacy default counts as unset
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
    public var speed: Double?
    public init(text: String, voice: String, speed: Double? = nil) { self.text = text; self.voice = voice; self.speed = speed }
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

/// `core.plan` (submit_plan): title, summary, numbered steps, optional files/risks/assumptions.
public struct PlanWidget: Equatable, Sendable {
    public var title: String, summary: String, steps: [String], files: [String], risks: [String], assumptions: [String], path: String?
    public static let collapseAfter = 5
    public static func parse(type: String, data: JSONValue?) -> PlanWidget? {
        guard type == "core.plan", let data, let title = data["title"]?.stringValue, !title.isEmpty else { return nil }
        func list(_ k: String) -> [String] { data[k]?.arrayValue?.compactMap { $0.stringValue } ?? [] }
        return PlanWidget(title: title, summary: data["summary"]?.stringValue ?? "", steps: list("steps"), files: list("files"), risks: list("risks"), assumptions: list("assumptions"), path: data["path"]?.stringValue)
    }
}

/// `core.questions` (ask_owner with `questions`) and `claude-code.questions` (a Claude Code question or post-restart approval): one stacked card, one Submit.
public struct QuestionsWidget: Equatable, Sendable {
    public struct Question: Equatable, Sendable, Identifiable { public var id: String; public var header: String?; public var question: String; public var options: [ChoiceOption]; public var multi: Bool }
    public var title: String
    public var questions: [Question]
    /// A Claude Code question the Bot already answered ("a / b — reason"): the owner can override or Keep.
    public var decided: String?
    public static func parse(type: String, data: JSONValue?) -> QuestionsWidget? {
        guard type == "core.questions" || type == "claude-code.questions", let data else { return nil }
        let qs = data["questions"]?.arrayValue?.compactMap { q -> Question? in
            guard let id = q["id"]?.stringValue, let text = q["question"]?.stringValue else { return nil }
            let opts = q["options"]?.arrayValue?.compactMap { o -> ChoiceOption? in
                guard let oid = o["id"]?.stringValue, let l = o["label"]?.stringValue else { return nil }
                return ChoiceOption(id: oid, label: l)
            } ?? []
            return Question(id: id, header: q["header"]?.stringValue, question: text, options: opts, multi: q["multi"]?.boolValue == true)
        } ?? []
        guard !qs.isEmpty else { return nil }
        let d = data["decided"].flatMap { x in x["answers"]?.arrayValue.map { $0.compactMap(\.stringValue).joined(separator: " / ") + " — " + (x["reason"]?.stringValue ?? "") } }
        return QuestionsWidget(title: data["title"]?.stringValue ?? "", questions: qs, decided: d)
    }
    /// JSON for the `answer` action; nil until every question has a pick or Other text.
    public func answers(picks: [String: Set<String>], other: [String: String]) -> String? {
        var out: [String: [String: Any]] = [:]
        for q in questions {
            let o = picks[q.id] ?? [], x = (other[q.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if o.isEmpty && x.isEmpty { return nil }
            var e: [String: Any] = [:]
            if !o.isEmpty { e["options"] = q.options.map(\.id).filter { o.contains($0) } }
            if !x.isEmpty { e["other"] = x }
            out[q.id] = e
        }
        guard let d = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8), s.count <= 4000 else { return nil }
        return s
    }
}

/// `/plan` or `/plan <text>` typed in the composer: turns plan mode on and sends the rest (if any).
public enum PlanCommand {
    public static func parse(_ text: String) -> String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let l = t.lowercased()
        guard l == "/plan" || l.hasPrefix("/plan ") || l.hasPrefix("/plan\n") else { return nil }
        return String(t.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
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
        case .assistantText(let m): raw = NoReply.strip(m.text)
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

/// "Sun, Oct 25 · All day", or a same-day range "Sun, Oct 25 · 2:00 PM – 3:00 PM".
public enum EventWhen {
    public static func line(start: String, end: String, allDay: Bool, zone: TimeZone = .current) -> String {
        let dateOnly = start.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        if allDay || dateOnly {
            guard let d = iso("\(start.prefix(10))T12:00:00Z") else { return start.isEmpty ? "All day" : "\(start) · All day" }
            return "\(fmt(d, "EEE, MMM d", TimeZone(secondsFromGMT: 0) ?? .gmt)) · All day"
        }
        guard let s = iso(start) else { return start }
        let day = fmt(s, "EEE, MMM d", zone)
        let clock = fmt(s, "h:mm a", zone)
        guard let e = iso(end), !end.isEmpty else { return "\(day) · \(clock)" }
        if fmt(s, "yyyy-MM-dd", zone) == fmt(e, "yyyy-MM-dd", zone) {
            return "\(day) · \(clock) – \(fmt(e, "h:mm a", zone))"
        }
        return "\(day), \(clock) – \(fmt(e, "EEE, MMM d", zone)), \(fmt(e, "h:mm a", zone))"
    }

    private static func iso(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    private static func fmt(_ d: Date, _ format: String, _ zone: TimeZone) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = zone
        f.dateFormat = format
        f.amSymbol = "AM"
        f.pmSymbol = "PM"
        return f.string(from: d).replacingOccurrences(of: "\u{202f}", with: " ").replacingOccurrences(of: "\u{00a0}", with: " ")
    }
}

public enum ChatCards {
    public struct Event: Equatable, Sendable {
        public var title: String
        public var when: String
    }

    public static func event(_ data: JSONValue?) -> Event? {
        guard let title = data?["title"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { return nil }
        return Event(title: title, when: EventWhen.line(start: data?["start"]?.stringValue ?? "", end: data?["end"]?.stringValue ?? "", allDay: data?["allDay"]?.boolValue == true))
    }

    /// A resolved create/update approval whose event card is already in the list.
    public static func folded(_ a: ApprovalBody, in entries: [Entry]) -> Bool {
        guard a.status == .approved || a.status == .autoApproved else { return false }
        let title = eventTitle(a)
        return entries.contains { e in
            guard case .widget(let w) = e.body, w.type == "google.event" else { return false }
            if let id = a.toolUseId, !id.isEmpty, let wid = w.toolUseId, !wid.isEmpty { return wid == id }
            return title != nil && w.data?["title"]?.stringValue == title
        }
    }

    /// Shown only when this person approved. Auto and earlier grants stay quiet.
    public static func approvedTag(toolUseId: String? = nil, title: String, entries: [Entry]) -> String? {
        for e in entries {
            guard case .approval(let a) = e.body else { continue }
            let linked = toolUseId != nil && !(toolUseId ?? "").isEmpty && a.toolUseId == toolUseId
            guard linked || eventTitle(a) == title else { continue }
            if a.status == .approved && (a.decidedBy == nil || a.decidedBy == "user") { return "Approved" }
        }
        return nil
    }

    private static let prompts: Set<String> = ["Create event?", "Update event?"]

    static func eventTitle(_ a: ApprovalBody) -> String? {
        guard let p = a.presentation, prompts.contains(p.title) else { return nil }
        let t = p.items?.first?.primary.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return t.isEmpty ? nil : t
    }
}

/// `activity` frames: a blank line means the turn is over.
public enum LiveSync {
    public struct Activity: Decodable, Equatable, Sendable {
        public var agentId: String
        public var line: String?
    }

    public static func activity(_ line: String?) -> (text: String?, idle: Bool) {
        let t = line?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return t.isEmpty ? (nil, true) : (t, false)
    }
}
