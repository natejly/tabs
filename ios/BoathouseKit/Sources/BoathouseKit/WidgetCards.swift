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
        /// Face ID first, like a sensitive approval card.
        public var faceID: Bool
        public init(label: String, action: String, input: [String: JSONValue] = [:], primary: Bool = false, textKey: String? = nil, url: URL? = nil, confirm: Bool = false, faceID: Bool = false) {
            self.label = label; self.action = action; self.input = input; self.primary = primary; self.textKey = textKey; self.url = url; self.confirm = confirm; self.faceID = faceID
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
                                             "computer.delivered", "files.delivered", "botintro.offer", "botintro.summary", "claude-code.session", "ambition.plan", "claude-code.allow_repo"]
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
            return CodeCard.model(d)
        case "ambition.plan":
            let verdicts = ["pass": "Verified", "fail": "Failed", "unverified": "Not verified"]
            var m = WidgetCardModel(title: "Plan", chip: s(d?["verdict"]).flatMap { verdicts[$0] })
            let judges = ["tests": "tests", "tool": "a tool run", "verifier": "a verifier worker", "owner": "you"]
            let why = s(d?["verdict"]) == "pass" ? nil : s(d?["reason"])
            m.lines = [("Goal", s(d?["altitude"])), ("Approach", s(d?["depth"])), ("Borrowed from", s(d?["range"])), ("Check", s(d?["verify"])), ("Evidence", s(d?["evidence"])), ("Why", why), ("Checked by", s(d?["judge"]).map { judges[$0] ?? $0 })].compactMap { l, v in v.map { "\(l): \($0)" } }
            return m
        case "claude-code.allow_repo":
            let brief = d?["brief"]
            var m = WidgetCardModel(title: s(d?["question"]) ?? "Allow this folder?", chip: nil)
            m.lines = [s(brief?["title"]) ?? s(brief?["prompt"]).map { String($0.split(separator: "\n").first ?? "") }].compactMap { $0 }
            if let sh = s(d?["shown"]) { m.lines.insert(sh, at: 0) }
            if let r = s(d?["result"]?["repo"]) { m.lines.append("Started in \(r)") }
            if active { m.actions = [.init(label: "Allow", action: "allow", input: [:]), .init(label: "Not now", action: "decline", input: [:])] }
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

/// The `claude-code.session` card: one living card per coding task, for its CURRENT phase only. Mirrors the desktop's `cardModel`
/// (plugins/claude-code/cardModel.ts): the same seven state words, measured facts labelled apart from the worker's own summary, ONE primary action.
/// The phone is read-only apart from Approve/Deny, Stop and Resume; Diff, Log, Refresh, Discard, Answer and the steer box are desktop-only.
public enum CodeCard {
    /// One vocabulary for the chip, the same words as the desktop card.
    public static let vocab: [String: String] = ["running": "Running", "needs_you": "Needs you", "ready": "Ready for review", "no_changes": "Finished without changes",
                                                 "failed": "Failed", "stopped": "Stopped", "done": "Done"]

    static func s(_ v: JSONValue?) -> String? { v?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
    static func n(_ k: Double, _ one: String) -> String { "\(Int(k)) \(one)\(Int(k) == 1 ? "" : "s")" }

    /// The stored phase; a card written before phases existed gets one from its state and facts (same rule as `phaseOfCard`).
    public static func phase(_ d: JSONValue?) -> String {
        if let p = s(d?["phase"]), vocab[p] != nil { return p }
        if let st = s(d?["pr"]?["state"]), st != "open" { return "done" }
        switch s(d?["state"]) ?? "" {
        case "failed": return "failed"
        case "stopped": return "stopped"
        case "waiting": return "needs_you"
        case "queued", "running": return "running"
        default: break
        }
        if d?["live"]?.boolValue == true { return "running" }
        let ahead = d?["commitsAhead"]?.numberValue
        let files = d?["filesCount"]?.numberValue ?? 0
        return (ahead ?? 0) > 0 || d?["dirty"]?.boolValue == true || (ahead == nil && files > 0) ? "ready" : "no_changes"
    }

    /// "3 commits · 5 files · +120 −14 · pushed": what the server measured with git; nil when nothing was measured.
    public static func facts(_ d: JSONValue?) -> String? {
        var p: [String] = []
        if let c = d?["commitsAhead"]?.numberValue { p.append(n(c, "commit")) }
        if let f = d?["filesChanged"]?.numberValue { p.append(n(f, "file")); p.append("+\(Int(d?["insertions"]?.numberValue ?? 0)) −\(Int(d?["deletions"]?.numberValue ?? 0))") }
        if let pushed = d?["pushed"]?.boolValue { p.append(pushed ? "pushed" : "not pushed") }
        if d?["dirty"]?.boolValue == true { p.append("uncommitted changes") }
        return p.isEmpty ? nil : p.joined(separator: " · ")
    }

    /// The worker's claim as plain text: markdown marks removed, cut at a word near `max`.
    public static func excerpt(_ message: String?, max: Int = 600) -> String? {
        var t = (message ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return nil }
        for (pattern, with) in [("```[a-zA-Z]*\\n?", ""), ("!?\\[([^\\]]*)\\]\\([^)]*\\)", "$1"), ("(?m)^[ \\t]{0,3}#{1,6}[ \\t]+", ""), ("(?m)^[ \\t]*[-*][ \\t]+", "• "), ("(\\*\\*|__|`)", ""), ("[ \\t]+", " "), ("\\n{3,}", "\n\n")] {
            t = t.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
        }
        t = t.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count > max else { return t }
        let cut = String(t.prefix(max))
        let head = cut.lastIndex(of: " ").map { cut.distance(from: cut.startIndex, to: $0) > Int(Double(max) * 0.6) ? String(cut[..<$0]) : cut } ?? cut
        return head.trimmingCharacters(in: .whitespaces) + "…"
    }

    /// At most 240 characters and 4 lines, not cut by the server, printable ASCII plus tab and newline: the rule the Mac card and the server's approve action use too.
    static func wholeCommandShown(detail: String?, cut: Bool, toolName: String? = nil) -> Bool {
        // A session-start ask (mcp__<engine>__start_session) is Boathouse's own wording, not a command.
        if let t = toolName, t.range(of: #"^mcp__[\w-]+__start_session$"#, options: .regularExpression) != nil { return true }
        let d = detail ?? ""
        return !cut && d.count <= 240 && d.split(separator: "\n", omittingEmptySubsequences: false).count <= 4
            && d.unicodeScalars.allSatisfy { $0.value == 9 || $0.value == 10 || (0x20...0x7E).contains($0.value) }
    }

    static func lines(_ v: String?, _ k: Int) -> String? {
        let l = (v ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(k)
        return l.isEmpty ? nil : l.joined(separator: "\n")
    }

    public static func model(_ d: JSONValue?) -> WidgetCardModel {
        let ph = phase(d)
        let b = s(d?["branch"])
        let repo = s(d?["repo"])
        var m = WidgetCardModel(title: s(d?["title"]) ?? "Coding", chip: vocab[ph])
        m.lines = [[repo, b].compactMap { $0 }.joined(separator: " · ")].filter { !$0.isEmpty }
        let pr = d?["pr"]
        switch ph {
        case "running":
            if let st = s(d?["step"]) { m.lines.append(st) }
            if d?["live"]?.boolValue == true || s(d?["state"]) == "queued" { m.actions = [.init(label: "Stop", action: "stop")] }
        case "needs_you":
            let w = d?["waiting"]
            m.lines.append(lines(s(w?["title"]), 1) ?? "It is waiting for you")
            let isApproval = s(w?["kind"]) == "approval" && s(w?["approvalId"]) != nil
            // Approve is offered only when the whole command is on the card (same rule as the Mac and the server).
            let cmd = s(w?["command"]) ?? s(w?["detail"]) // the raw command; `detail` adds derived lines (where it runs, Steps:)
            let whole = !isApproval || wholeCommandShown(detail: cmd, cut: w?["detailCut"]?.boolValue == true, toolName: s(w?["toolName"]))
            if let det = lines(cmd, whole ? 4 : 2) { m.lines.append(det) }
            if isApproval {
                if whole {
                    let sensitive = ApprovalSensitivity.isSensitive(surface: "", title: s(w?["title"]) ?? "", summary: cmd ?? "")
                    m.actions = [.init(label: "Approve", action: "approve", primary: true, faceID: sensitive), .init(label: "Deny", action: "deny")]
                }
                else {
                    m.lines.append("This command is long or has characters that could hide something. Open the session on your Mac to read all of it before approving.")
                    m.actions = [.init(label: "Deny", action: "deny")]
                }
            } else { m.lines.append("Answer it on your Mac.") }
        case "ready":
            if let f = facts(d) { m.lines.append("Measured: \(f)") }
            if let num = pr?["number"]?.numberValue, let url = WidgetCardModel.Action.open(s(pr?["url"]))?.url {
                let checks = s(pr?["checks"]).flatMap { $0 == "none" ? nil : " · checks \($0)" } ?? ""
                m.lines.append("PR #\(Int(num)) · \(s(pr?["state"]) ?? "open")\(pr?["draft"]?.boolValue == true ? " · draft" : "")\(checks)")
                m.actions = [.init(label: "Open PR", action: "", primary: true, url: url)]
            } else {
                m.lines.append(s(d?["prNote"]) ?? (s(d?["reviewOn"]) == "branch" ? "Pushed to \(b ?? "its branch"). No pull request was opened." : "No remote: work is on branch \(b ?? "its branch") only."))
            }
            if let sum = excerpt(s(d?["message"])) { m.lines.append("Worker's summary: \(sum)") }
        case "no_changes":
            if let sum = excerpt(s(d?["message"])) { m.lines.append("Worker's summary: \(sum)") }
        case "failed":
            if let e = s(d?["error"]) { m.lines.append(String(e.prefix(300))) }
            m.actions = [.init(label: "Resume", action: "resume", primary: true)]
        case "stopped":
            m.actions = [.init(label: "Resume", action: "resume", primary: true)]
        default: // done
            let num = pr?["number"]?.numberValue.map { Int($0) }
            switch s(pr?["state"]) {
            case "merged"?: m.lines.append("PR #\(num ?? 0) merged")
            case "closed"?: m.lines.append("PR #\(num ?? 0) closed")
            default: m.lines.append(d?["mergedLocally"]?.boolValue == true ? "Merged locally" : d?["discarded"]?.boolValue == true ? "Discarded" : "Finished")
            }
        }
        return m
    }
}
