import Foundation

/// A phone card for a desktop widget type that has no bespoke SwiftUI view. Built from the widget's `data`, so
/// nothing falls back to raw text or JSON; actions post to `/api/widgets/:id/action` with the desktop's names.
public struct WidgetCardModel: Equatable, Sendable {
    public struct Action: Equatable, Sendable, Identifiable {
        public var id: String { label + action }
        public var label: String
        public var action: String
        public var input: [String: JSONValue]
        public var primary: Bool
        /// The action needs typed words first (e.g. a reply body) under this input key.
        public var textKey: String?
        /// Open this URL instead of calling the server.
        public var url: URL?
        /// Ask before running (the server marks sends/RSVPs `confirm`).
        public var confirm: Bool
        public init(label: String, action: String, input: [String: JSONValue] = [:], primary: Bool = false, textKey: String? = nil, url: URL? = nil, confirm: Bool = false) {
            self.label = label; self.action = action; self.input = input; self.primary = primary; self.textKey = textKey; self.url = url; self.confirm = confirm
        }
        public static func open(_ s: String?) -> Action? {
            guard let s, let u = URL(string: s), u.scheme == "https" || u.scheme == "http" else { return nil }
            return Action(label: "Open", action: "", url: u)
        }
    }
    public struct Row: Equatable, Sendable, Identifiable {
        public var id: String
        public var title: String
        public var detail: String?
        /// A checkbox row: its current state and the action that flips it.
        public var done: Bool?
        public var toggle: Action?
        public init(id: String, title: String, detail: String? = nil, done: Bool? = nil, toggle: Action? = nil) {
            self.id = id; self.title = title; self.detail = detail; self.done = done; self.toggle = toggle
        }
    }
    public var title: String
    public var chip: String?
    public var lines: [String]
    public var rows: [Row]
    public var actions: [Action]
    public init(title: String, chip: String? = nil, lines: [String] = [], rows: [Row] = [], actions: [Action] = []) {
        self.title = title; self.chip = chip; self.lines = lines; self.rows = rows; self.actions = actions
    }

    /// Lenient decode of the server's `card`: nil unless it has a title; bad rows/actions are skipped, a wrong top-level shape is nil.
    public init?(card: JSONValue?) {
        guard case .object(let o)? = card, let title = o["title"]?.stringValue, !title.isEmpty else { return nil }
        func list(_ k: String) -> [JSONValue]? { guard let v = o[k], v != .null else { return [] }; return v.arrayValue }
        guard let ls = list("lines"), let rs = list("rows"), let acts = list("actions") else { return nil }
        func action(_ v: JSONValue) -> Action? {
            guard let label = v["label"]?.stringValue, let name = v["action"]?.stringValue else { return nil }
            var input: [String: JSONValue] = [:]
            if let i = v["input"] { guard case .object(let d) = i else { return nil }; input = d }
            var url: URL?
            if let u = v["url"] { guard let a = Action.open(u.stringValue) else { return nil }; url = a.url }
            return Action(label: label, action: name, input: input, primary: v["primary"]?.boolValue == true, textKey: v["textKey"]?.stringValue, url: url, confirm: v["confirm"]?.boolValue == true)
        }
        self.init(title: title, chip: o["chip"]?.stringValue, lines: ls.compactMap(\.stringValue),
                  rows: rs.compactMap { r in
                      guard let id = r["id"]?.stringValue, let t = r["title"]?.stringValue else { return nil }
                      return Row(id: id, title: t, detail: r["detail"]?.stringValue, done: r["done"]?.boolValue, toggle: r["toggle"].flatMap(action))
                  },
                  actions: acts.compactMap(action))
    }
}

public enum WidgetCards {
    static func s(_ v: JSONValue?) -> String? { v?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
    static func who(_ v: JSONValue?) -> String { s(v?["name"]) ?? s(v?["email"]) ?? "Unknown" }
    static let rsvp: [String: String] = ["accepted": "Going", "declined": "Declined", "tentative": "Maybe"]

    /// Widget types with a phone-built card (kept so they look exactly as before). Any other type uses the server's `card` when it carries one.
    public static let custom: Set<String> = ["google.event", "google.agenda", "google.tasks", "google.email", "google.thread", "google.draft", "computer.newfiles",
                                             "computer.delivered", "files.delivered", "botintro.offer", "botintro.summary", "claude-code.session", "ambition.plan", "claude-code.pick_repo"]
    /// Custom card first, then the server-built card, then the switch's default (never blank, never a crash on a bad card).
    public static func resolve(type: String, data: JSONValue?, state: String?, fallback: String, card: JSONValue?) -> WidgetCardModel? {
        if !custom.contains(type), let m = WidgetCardModel(card: card) { return m }
        return model(type: type, data: data, state: state, fallback: fallback)
    }

    /// Nil for types handled elsewhere (choice/confirm, handoff, event results) or with nothing to show.
    public static func model(type: String, data: JSONValue?, state: String?, fallback: String) -> WidgetCardModel? {
        let d = data
        let active = state == nil || state == "active"
        switch type {
        case "google.event":
            let response = d?["myResponse"]
            var m = WidgetCardModel(title: s(d?["title"]) ?? "Event", chip: response.map { rsvp[$0.stringValue ?? ""] ?? "No reply" })
            m.lines = [s(d?["start"]).map { EventWhen.line(start: $0, end: s(d?["end"]) ?? "", allDay: d?["allDay"]?.boolValue == true) }, s(d?["location"])].compactMap { $0 }
            if active {
                if response != nil, d?["organizerIsMe"]?.boolValue != true {
                    m.actions = [("yes", "Yes"), ("maybe", "Maybe"), ("no", "No")].map { WidgetCardModel.Action(label: $0.1, action: "rsvp", input: ["response": .string($0.0)], primary: $0.0 == "yes") }
                }
                if let o = WidgetCardModel.Action.open(s(d?["url"])) { m.actions.append(o) }
            }
            return m
        case "google.agenda":
            let evs = d?["events"]?.arrayValue ?? []
            var m = WidgetCardModel(title: s(d?["date"]).map { EventWhen.line(start: String($0.prefix(10)), end: "", allDay: true).replacingOccurrences(of: " · All day", with: "") } ?? "Agenda")
            m.rows = evs.enumerated().map { i, e in
                WidgetCardModel.Row(id: s(e["id"]) ?? "\(i)", title: s(e["title"]) ?? "(No title)",
                                    detail: s(e["start"]).map { EventWhen.line(start: $0, end: s(e["end"]) ?? "", allDay: e["allDay"]?.boolValue == true) })
            }
            if evs.isEmpty { m.lines = ["Nothing scheduled"] }
            return m
        case "google.tasks":
            let tasks = d?["tasks"]?.arrayValue ?? []
            var m = WidgetCardModel(title: s(d?["title"]) ?? "Tasks")
            m.rows = tasks.enumerated().map { i, k in
                let id = s(k["id"]) ?? "\(i)", done = k["done"]?.boolValue == true
                return WidgetCardModel.Row(id: id, title: s(k["title"]) ?? "", detail: s(k["due"]), done: done,
                                           toggle: active ? .init(label: done ? "Mark not done" : "Mark done", action: "toggle", input: ["taskId": .string(id), "done": .bool(!done)]) : nil)
            }
            if tasks.isEmpty { m.lines = ["No tasks"] }
            return m
        case "google.email", "google.thread":
            var m = WidgetCardModel(title: s(d?["subject"]) ?? "(No subject)")
            if type == "google.email" {
                m.chip = d?["unread"]?.boolValue == true ? "Unread" : nil
                m.lines = ["From \(who(d?["from"]))", s(d?["snippet"])].compactMap { $0 }
            } else {
                m.chip = d?["count"]?.numberValue.map { "\(Int($0)) messages" }
                m.rows = (d?["messages"]?.arrayValue ?? []).enumerated().map { i, x in .init(id: s(x["id"]) ?? "\(i)", title: who(x["from"]), detail: s(x["snippet"])) }
            }
            if active {
                m.actions = [.init(label: "Reply", action: "reply", textKey: "body"), .init(label: "Archive", action: "archive")]
                if let o = WidgetCardModel.Action.open(s(d?["url"])) { m.actions.append(o) }
            }
            return m
        case "google.draft":
            let to = (d?["to"]?.arrayValue ?? []).compactMap(\.stringValue).joined(separator: ", ")
            var m = WidgetCardModel(title: s(d?["subject"]) ?? "Draft", chip: active ? "Draft" : nil)
            m.lines = [to.isEmpty ? nil : "To \(to)", s(d?["body"]).map { String($0.prefix(600)) }].compactMap { $0 }
            if active { m.actions = [.init(label: "Send", action: "send", primary: true), .init(label: "Discard", action: "discard")] }
            return m
        case "computer.newfiles":
            let files = d?["files"]?.arrayValue ?? []
            var m = WidgetCardModel(title: "\(files.count) new file\(files.count == 1 ? "" : "s")")
            m.rows = files.enumerated().map { i, f in .init(id: s(f["path"]) ?? "\(i)", title: s(f["name"]) ?? "File", detail: f["size"]?.numberValue.map(size)) }
            if active { m.actions = [.init(label: "Deliver all", action: "deliverAll", primary: true), .init(label: "Dismiss", action: "dismiss")] }
            return m
        case "computer.delivered", "files.delivered": // the old type stays in stored transcripts
            let files = d?["files"]?.arrayValue ?? []
            var m = WidgetCardModel(title: "Delivered", chip: "\(files.count) file\(files.count == 1 ? "" : "s")")
            m.lines = [s(d?["note"]), files.count > 5 ? "+\(files.count - 5) more" : nil].compactMap { $0 } // a run can write 25; the phone lists the first few
            m.rows = files.prefix(5).enumerated().map { i, f in
                let v = f["version"]?.numberValue.flatMap { $0 > 1 ? "v\(Int($0))" : nil }
                let detail = [v, f["size"]?.numberValue.map(size)].compactMap { $0 }.joined(separator: " · ")
                return .init(id: s(f["id"]) ?? "\(i)", title: s(f["name"]) ?? "File", detail: detail.isEmpty ? nil : detail)
            }
            return m
        case "botintro.offer":
            var m = WidgetCardModel(title: s(d?["title"]) ?? "Introduce yourself", lines: [s(d?["body"])].compactMap { $0 })
            if active { m.actions = [.init(label: "Ask me", action: "start", primary: true), .init(label: "No thanks", action: "dismiss")] }
            return m
        case "botintro.summary":
            let role = s(d?["role"]) ?? "", tasks = s(d?["tasks"]) ?? "", scope = s(d?["scope"]) ?? ""
            var m = WidgetCardModel(title: "Here's what I'll save to my profile")
            m.rows = [("role", "Role", role), ("tasks", "Tasks", tasks), ("scope", "Scope", scope)].filter { !$0.2.isEmpty }.map { .init(id: $0.0, title: $0.1, detail: $0.2) }
            if active, !role.isEmpty {
                m.actions = [.init(label: "Save", action: "save", input: ["role": .string(role), "tasks": .string(tasks), "scope": .string(scope)], primary: true), .init(label: "Don't save", action: "dismiss")]
            }
            return m
        case "claude-code.session":
            var m = WidgetCardModel(title: s(d?["title"]) ?? "Coding", chip: s(d?["state"])?.capitalized)
            m.lines = [[s(d?["repo"]), s(d?["branch"])].compactMap { $0 }.joined(separator: " · "), s(d?["step"]) ?? ""].filter { !$0.isEmpty }
            if active, d?["live"]?.boolValue == true || s(d?["state"]) == "queued" { m.actions = [.init(label: "Stop", action: "stop")] } // no session page on the phone, so no Open
            return m
        case "ambition.plan":
            let verdicts = ["pass": "Verified", "fail": "Failed", "unverified": "Not verified"]
            var m = WidgetCardModel(title: "Plan", chip: s(d?["verdict"]).flatMap { verdicts[$0] })
            let judges = ["tests": "tests", "tool": "a tool run", "verifier": "a verifier worker", "owner": "you"]
            let why = s(d?["verdict"]) == "pass" ? nil : s(d?["reason"])
            m.lines = [("Goal", s(d?["altitude"])), ("Approach", s(d?["depth"])), ("Borrowed from", s(d?["range"])), ("Check", s(d?["verify"])), ("Evidence", s(d?["evidence"])), ("Why", why), ("Checked by", s(d?["judge"]).map { judges[$0] ?? $0 })].compactMap { l, v in v.map { "\(l): \($0)" } }
            return m
        case "claude-code.pick_repo":
            let brief = d?["brief"]
            var m = WidgetCardModel(title: "Choose repo", chip: d?["result"] != nil ? "Started" : nil)
            m.lines = [s(brief?["title"]) ?? s(brief?["prompt"]).map { String($0.split(separator: "\n").first ?? "") }].compactMap { $0 }
            if let r = s(d?["result"]?["repo"]) { m.lines.append("Started in \(r)") }
            if active {
                m.actions = (d?["choices"]?.arrayValue ?? []).compactMap { c in
                    guard let p = s(c["path"]) else { return nil }
                    return .init(label: s(c["label"]) ?? p, action: "pick", input: ["path": .string(p)])
                }
            }
            return m
        default:
            // Unknown or Mac-only types (onboarding, meetings): a readable card from title/body, else the fallback text.
            let title = s(d?["title"]) ?? (fallback.isEmpty ? nil : fallback)
            guard let title else { return nil }
            var m = WidgetCardModel(title: title)
            if let b = s(d?["body"]) ?? s(d?["message"]) ?? s(d?["summary"]), b != title { m.lines = [b] }
            if active, s(d?["title"]) != nil, !(type.hasPrefix("core.")) { m.lines.append("Finish this on your Mac.") }
            return m
        }
    }

    static func size(_ n: Double) -> String {
        n < 1024 ? "\(Int(n)) B" : n < 1_048_576 ? "\(Int(n / 1024)) KB" : String(format: "%.1f MB", n / 1_048_576)
    }
}

public struct WidgetJSONActionBody: Encodable, Sendable {
    public var action: String
    public var input: [String: JSONValue]?
}

extension BoathouseAPI {
    /// Widget action with typed input (booleans for task toggles).
    public func widgetAction(_ entryId: String, action: String, json: [String: JSONValue]) async throws {
        let _: JSONValue = try await call("POST", "/api/widgets/\(entryId)/action", body: WidgetJSONActionBody(action: action, input: json.isEmpty ? nil : json))
    }
}
