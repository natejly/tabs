import Foundation

// Desktop-parity (Dev mode off) models, request bodies and view logic that the SwiftUI views share and the tests cover.

// MARK: - Settings pages

/// The phone screens under Settings that have their own enum case: General, Permissions (the desktop Safety page), Logins and Plugins.
/// `desktopPages` and `devPages` mirror lib/nav.ts; packages/desktop/src/test/nav.test.ts fails when they drift.
public enum SettingsPage: String, CaseIterable, Identifiable, Sendable {
    case general, autonomy, logins, plugins
    public var id: String { rawValue }
    public var title: String {
        switch self { case .general: return "General"; case .autonomy: return "Permissions"; case .logins: return "Logins"; case .plugins: return "Plugins" }
    }
    /// `visibleSettingsPages(false)` in lib/nav.ts: the desktop's plain-mode pages, in tab order.
    public static let desktopPages = ["general", "backends", "models", "safety", "connections", "shortcuts", "advanced"]
    /// `ADVANCED_PAGES` in lib/nav.ts: Dev mode only (the phone's General page has the switch).
    public static let devPages = ["advanced/tuning", "advanced/engines", "advanced/server"]
}

/// The phone's Settings list: every desktop page in `desktopPages` order, then the Dev-mode pages when Dev mode is on. Bots and Memory are Bot screens the phone also lists here.
public enum SettingsIA {
    public struct Entry: Equatable, Sendable { public let id: String, title: String, symbol: String, tint: UInt32 }
    public static let entries: [Entry] = [
        Entry(id: "general", title: "General", symbol: "slider.horizontal.3", tint: 0x9B9BB0),
        Entry(id: "backends", title: "Serving", symbol: "server.rack", tint: 0x5ED3A6),
        Entry(id: "models", title: "Models", symbol: "diamond.fill", tint: 0x8E8CF8),
        Entry(id: "safety", title: "Safety", symbol: "shield.fill", tint: 0xF38DC2),
        Entry(id: "connections", title: "Connections", symbol: "link", tint: 0x5DB4F6),
        Entry(id: "shortcuts", title: "Shortcuts", symbol: "keyboard", tint: 0xB69CF2),
        Entry(id: "advanced", title: "Advanced", symbol: "wrench.and.screwdriver.fill", tint: 0xF39A4B),
    ]
    /// `ADVANCED_PAGES` in lib/nav.ts, shown under "Dev mode" only while the owner has Dev mode on.
    public static let devEntries: [Entry] = [
        Entry(id: "advanced/tuning", title: "Tuning", symbol: "waveform.path.ecg", tint: 0x5DB4F6),
        Entry(id: "advanced/engines", title: "Engines", symbol: "terminal.fill", tint: 0x8E8CF8),
        Entry(id: "advanced/server", title: "Server", symbol: "globe", tint: 0x5ED3A6),
    ]
    /// On the Mac these live on each Bot (its editor), not in Settings. The phone lists them here too.
    public static let phoneBotEntries: [Entry] = [
        Entry(id: "bots", title: "Bots", symbol: "person.2.fill", tint: 0x5ED3A6),
        Entry(id: "memory", title: "Memory", symbol: "square.stack.3d.up.fill", tint: 0xF4C64E),
    ]
    public static func groups(devMode: Bool) -> [[Entry]] { [entries] + (devMode ? [devEntries] : []) + [phoneBotEntries] }
}

// MARK: - Bot editor (general + proactivity)

public enum BotColors {
    /// BLADE_COLORS in packages/protocol/src/botid.ts.
    public static let all: [(name: String, hex: String)] = [
        ("Teal", "#2BB3A3"), ("Coral", "#F07B6B"), ("Lilac", "#9B8CF2"), ("Sage", "#7FB685"),
        ("Sky", "#5DA9E9"), ("Butter", "#F2C14E"), ("Rose", "#E58FB5"), ("Tangerine", "#F39A4B"),
    ]
}

/// Editable copy of a Bot's non-Dev-mode fields; `patch(against:)` builds the PATCH /api/agents/:id body with only what changed.
public struct BotEditorForm: Equatable, Sendable {
    public static let intervals = [30, 60, 120, 240, 480, 720, 1440]
    public static let minInterval = 30
    public static let roleMax = 32

    public var name: String
    public var role: String          // shown only when the owner wrote it; empty means "auto"
    public var instructions: String
    public var color: String
    public var heartbeatOn: Bool
    public var heartbeatMinutes: Int
    public var activeHoursOn: Bool
    public var activeStart: String
    public var activeEnd: String
    public var digestOn: Bool
    public var digestTime: String

    public init(_ a: Agent) {
        name = a.name; instructions = a.instructions ?? ""; color = a.color ?? BotColors.all[0].hex
        role = a.roleBy == "owner" ? (a.role ?? "") : ""
        let p = a.proactivity
        heartbeatOn = p?.heartbeat.enabled ?? false
        heartbeatMinutes = p?.heartbeat.everyMinutes ?? 120
        activeHoursOn = p == nil ? true : p?.activeHours != nil
        activeStart = p?.activeHours?.start ?? "09:00"; activeEnd = p?.activeHours?.end ?? "21:00"
        digestOn = p == nil ? true : p?.digestTime != nil
        digestTime = p?.digestTime ?? "08:30"
    }

    public var proactivity: Proactivity {
        Proactivity(heartbeat: .init(enabled: heartbeatOn, everyMinutes: heartbeatMinutes),
                    activeHours: activeHoursOn ? .init(start: activeStart, end: activeEnd) : nil,
                    digestTime: digestOn ? digestTime : nil)
    }

    /// Heartbeat intervals to offer: the standard ones plus the Bot's current value if it is custom.
    public var intervalChoices: [Int] { Self.intervals.contains(heartbeatMinutes) ? Self.intervals : (Self.intervals + [heartbeatMinutes]).sorted() }

    /// lib/format.ts `intervalLabel`.
    public static func intervalLabel(_ m: Int) -> String {
        if m <= 1 { return "Every minute" }
        if m < 60 { return "Every \(m) minutes" }
        if m % 1440 == 0 { return m == 1440 ? "Every day" : "Every \(m / 1440) days" }
        if m % 60 == 0 { return m == 60 ? "Every hour" : "Every \(m / 60) hours" }
        return "Every \(m) minutes"
    }

    public var error: String? {
        if name.trimmingCharacters(in: .whitespaces).isEmpty { return "Give the Bot a name." }
        if heartbeatMinutes < Self.minInterval { return "Heartbeat must be at least \(Self.minInterval) minutes." }
        return nil
    }

    public func patch(against a: Agent) -> AgentPatch {
        var p = AgentPatch()
        let n = name.trimmingCharacters(in: .whitespaces)
        if n != a.name { p.name = n }
        if instructions != (a.instructions ?? "") { p.instructions = instructions }
        if color.lowercased() != (a.color ?? "").lowercased() { p.color = color }
        let owned = a.roleBy == "owner" ? (a.role ?? "") : ""
        let r = String(role.trimmingCharacters(in: .whitespaces).prefix(Self.roleMax))
        if r != owned {
            if r.isEmpty { p.role = ""; p.roleBy = "auto" } else { p.role = r; p.roleBy = "owner" }
        }
        if a.proactivity.map({ $0 != proactivity }) ?? true { p.proactivity = proactivity }
        return p
    }
}

// MARK: - Crew

public enum CrewColors {
    /// CREW_COLORS in the protocol.
    public static let all = ["blue", "green", "amber", "red", "violet", "gray"]
    public static func label(_ c: String) -> String { c.prefix(1).uppercased() + c.dropFirst() }
    public static let maxInstructions = 8000
}

/// PATCH /api/crews/:id body; only set fields are sent.
public struct CrewPatch: Codable, Equatable, Sendable {
    public var name: String?
    public var color: String?
    public var instructions: String?
    public var memberIds: [String]?
    public init(name: String? = nil, color: String? = nil, instructions: String? = nil, memberIds: [String]? = nil) {
        self.name = name; self.color = color; self.instructions = instructions; self.memberIds = memberIds
    }
}

/// One-line status for a Bot-to-Bot exchange (lib/exchanges.ts `exchangeStatus`, without the live-Bot lookup).
public func exchangeStatusLabel(_ x: BotExchange, targetName: String) -> String {
    let ask = x.kind == "ask"
    let note = { (s: String) in x.note.map { "\(s): \($0)" } ?? s }
    switch x.status {
    case "delivered", "thinking": return ask || x.status == "thinking" ? "\(targetName) is thinking" : "Delivered"
    case "replied": return ask ? "Answered" : "Replied"
    case "passed": return "\(targetName) had nothing to add"
    case "failed": return note("Failed")
    case "blocked": return note("Blocked")
    case "muted": return note("Muted")
    default: return x.status.capitalized
    }
}

// MARK: - Routines

public enum RoutineText {
    private static let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    private static func time12(_ h: Int, _ m: Int) -> String {
        let hh = h % 12 == 0 ? 12 : h % 12
        return "\(hh):\(String(format: "%02d", m)) \(h < 12 ? "AM" : "PM")"
    }

    /// Minimal cron to English (lib/routines.ts `humanCron`); nil for shapes it does not know.
    public static func humanCron(_ cron: String) -> String? {
        let p = cron.split(whereSeparator: \.isWhitespace).map(String.init)
        guard p.count == 5 else { return nil }
        let (m, h, dom, mon, dow) = (p[0], p[1], p[2], p[3], p[4])
        if m.hasPrefix("*/"), let n = Int(m.dropFirst(2)), h == "*", dom == "*", mon == "*", dow == "*" { return "Every \(n) minutes" }
        guard let mi = Int(m), dom == "*", mon == "*" else { return nil }
        if h == "*", dow == "*" { return mi == 0 ? "Every hour" : "Hourly at :\(String(format: "%02d", mi))" }
        guard let hi = Int(h) else { return nil }
        let t = time12(hi, mi)
        if dow == "*" { return "Daily at \(t)" }
        if dow == "1-5" { return "Weekdays at \(t)" }
        if let d = Int(dow), (0...6).contains(d) { return "\(days[d])s at \(t)" }
        return nil
    }

    /// The short chip: "Weekdays at 9:00 AM", "Once", "Webhook", or the event name.
    public static func trigger(_ r: Routine) -> String {
        switch r.trigger?["kind"]?.stringValue {
        case "cron": return humanCron(r.trigger?["cron"]?.stringValue ?? r.cron ?? "") ?? "Custom schedule"
        case "once": return "Once"
        case "webhook": return "Webhook"
        case "plugin": return r.trigger?["event"]?.stringValue ?? "On event"
        default: return r.cron.flatMap(humanCron) ?? "Scheduled"
        }
    }

    /// Active, Paused or Done.
    public static func stateLabel(_ r: Routine) -> String {
        switch r.state { case "active": return "Active"; case "done": return "Done"; default: return "Paused" }
    }
    public static func canTogglePause(_ r: Routine) -> Bool { r.state != "done" }
    public static func isActive(_ r: Routine) -> Bool { r.state == "active" }

    /// `now` is epoch milliseconds, like the server's times.
    public static func nextText(_ r: Routine, now: Double) -> String {
        if r.state == "done" { return "Done" }
        if let n = r.needs, !n.isEmpty { return n }
        if r.state != "active" { return "Paused" }
        guard let next = r.nextRunAt else { return "On event" }
        let diff = (next - now) / 1000
        if diff < 0 { return "Overdue" }
        if diff < 60 { return "< 1 min" }
        if diff < 3600 { return "in \(Int(diff / 60)) min" }
        if diff < 86400 { return "in \(Int(diff / 3600)) hr" }
        return "in \(Int(diff / 86400)) d"
    }

    /// The outcome of the last run. Nil while a newer run is going: the server moves `lastRunAt` at the start and `lastResult` at the end, so in between the two belong to different runs.
    private static func result(_ r: Routine) -> RoutineResult? { r.lastResult.flatMap { $0.at >= (r.lastRunAt ?? 0) ? $0 : nil } }

    /// Why the last run failed, in the server's words.
    public static func failure(_ r: Routine) -> String? {
        guard let l = result(r), l.outcome == "error", let t = l.text, !t.isEmpty else { return nil }
        return t
    }

    public static func lastText(_ r: Routine, now: Double) -> String {
        guard let last = r.lastRunAt else { return "Never run" }
        let diff = (now - last) / 1000
        let ago = diff < 60 ? "< 1 min ago" : diff < 3600 ? "\(Int(diff / 60)) min ago" : diff < 86400 ? "\(Int(diff / 3600)) hr ago" : "\(Int(diff / 86400)) d ago"
        if let outcome = result(r)?.outcome, !outcome.isEmpty, outcome != "ok" { return "\(ago) · \(outcome)" }
        return ago
    }

    /// The run a "Run now" tap started: the oldest one the log did not have before. The log is newest first, and a webhook or the schedule can start another meanwhile.
    /// By id, not by time: the phone's clock may be off from the server's.
    public static func started(_ runs: [RoutineRun], known: Set<String>) -> RoutineRun? { runs.last { !known.contains($0.id) } }

    /// How a run ended: "Done", "Failed: No plan".
    public static func finished(_ run: RoutineRun) -> String {
        let what: String
        switch run.status { case "ok": what = "Done"; case "queued": what = "Queued"; case "skipped": what = "Skipped"; default: what = "Failed" }
        guard let s = run.summary, !s.isEmpty else { return what }
        if s.lowercased().hasPrefix(what.lowercased()) { return s } // the server's own "Skipped: Claude plan limit"
        return "\(what): \(s)"
    }
}

// MARK: - Audit

public enum AuditText {
    /// One-line summary of an audit row (lib/audit.ts `summarizeAudit`, trimmed).
    public static func summary(_ e: AuditEvent) -> String {
        let d = e.data
        func s(_ v: JSONValue?, _ k: String) -> String? { v?[k]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
        func clip(_ t: String) -> String { let c = t.split(whereSeparator: \.isWhitespace).joined(separator: " "); return c.count > 140 ? String(c.prefix(139)) + "…" : c }
        switch e.kind {
        case "tool_call":
            let i = d?["input"]
            let detail = s(i, "command") ?? s(i, "path") ?? s(i, "query") ?? s(i, "url") ?? s(i, "text")
            return clip([s(d, "tool") ?? "tool", detail, s(d, "status").map { "(\($0))" }].compactMap { $0 }.joined(separator: " "))
        case "settings_change":
            if case .object(let o)? = d?["changes"], !o.isEmpty { return "Changed " + o.keys.sorted().joined(separator: ", ") }
            return "Settings changed"
        case "kill_switch": return s(d, "action") == "resume" ? "Resumed" : "Stopped all agents"
        case "approval_decided": return clip("\(s(d, "surface") ?? "approval") \(s(d, "status") ?? "")")
        case "heartbeat": return "Heartbeat: \(s(d, "result") ?? "ran")"
        case "budget_refusal": return clip(s(d, "message") ?? "Daily spend limit reached")
        default:
            if let f = ["reason", "message", "error", "why", "name", "tool", "command", "path", "rule"].lazy.compactMap({ s(d, $0) }).first { return clip(f) }
            if case .object(let o)? = d { return o.keys.sorted().joined(separator: ", ") }
            return ""
        }
    }
}

// MARK: - Apps and plugins

public struct AppRow: Codable, Equatable, Sendable, Identifiable {
    public struct Account: Codable, Equatable, Sendable { public var label: String }
    public var id: String
    public var name: String
    public var description: String?
    public var kind: String?
    public var state: String?
    public var account: Account?
    public var usedBy: [String]?
    public var version: String?
    public var alwaysOn: Bool?
    /// On for a newly created Bot; absent on always-on rows.
    public var defaultOn: Bool?
    public var enabledGlobally: Bool?
    public var app: Bool?
    /// Present on installed packages (`GET /api/plugins/manage`); only its presence matters.
    public var package: JSONValue?

    /// Settings > Apps without Dev mode: built-in plugins always show, installed packages only while on (`groupPage`).
    public var plainPlugin: Bool {
        if package != nil || id.hasPrefix("pkg:") { return enabledGlobally ?? true }
        return kind == "builtin" && app != true
    }

    /// lib/apps.ts `pillOf`.
    public var pill: String {
        if enabledGlobally == false { return "Off in Settings" }
        switch state {
        case "error": return "Error"
        case "needs_connection": return kind == "builtin" ? "Needs setup" : "Needs sign-in"
        case "needs_review": return "Review changes"
        default: return (usedBy?.isEmpty == false || alwaysOn == true) ? "Connected" : "Off"
        }
    }
}

public struct SkillRow: Codable, Equatable, Sendable, Identifiable {
    public var name: String
    public var description: String?
    public var status: String?
    public var id: String { name }
}

// MARK: - Settings writes and usage

/// One row of GET /api/approvals (`PendingApproval` in the protocol).
public struct PendingApproval: Codable, Equatable, Identifiable, Sendable {
    public var approvalId: String; public var botId: String; public var title: String; public var summary: String; public var inline: Bool
    public var actionHash: String?; public var expiresAt: Double?
    /// The card text and the server's "this list cut something" flag (`detailCut`). A cut card is Deny-only everywhere on the phone.
    public var detail: String?; public var command: String?; public var detailCut: Bool?
    /// Nil on older servers.
    public var surface: String?
    public var id: String { approvalId }
    /// Approve is offered only when the whole action is on screen: the server did not cut it and the phone's own limit does not either.
    public var canApprove: Bool { ApprovalDetail.canApprove(detail: detail, command: command, serverCut: detailCut == true) }
}

/// The one permission scale, mirroring protocol `PERMISSION_STEPS` / `chatStep` / `chatStepPatch` / `skipPatch` and desktop lib/composerMode.ts. Plan is a separate toggle; Skip permissions is its own mode on top of Act.
public enum PermissionSteps {
    public static let steps: [(id: String, label: String, autonomy: String, desc: String)] = [
        ("ask", "Ask first", "careful", "Asks before every write or send"),
        ("review", "Auto", "balanced", "A reviewer checks writes and sends"),
        ("act", "Act on its own", "high", "Runs without asking, except sending as you, payments, force pushes and saved secrets"),
    ]
    public static let skipLabel = "Skip permissions"
    public static let skipDesc = "Never asks. Dangerous"
    public static let planDesc = "Writes a plan for you to approve before acting"
    public static func step(ofAutonomy l: String) -> String { steps.first { $0.autonomy == l }?.id ?? "act" }
    public static func label(_ id: String) -> String { id == "skip" ? skipLabel : steps.first { $0.id == id }?.label ?? id }
    /// Act when Skip is on, else the chat's override, else the global level; Auto reads as Ask first while its reviewer (`autoMode`) is off.
    public static func chatStep(_ a: Agent?, global: String) -> String {
        if a?.skipPermissions == true { return "act" }
        let s = step(ofAutonomy: a?.autonomy ?? global)
        return s == "review" && a?.autoMode == false ? "ask" : s
    }
    /// What the composer's mode chip shows: one of the three steps, or "skip".
    public static func mode(_ a: Agent?, global: String) -> String { a?.skipPermissions == true ? "skip" : chatStep(a, global: global) }
    public static func next(_ id: String) -> String { steps[((steps.firstIndex { $0.id == id } ?? 0) + 1) % steps.count].id }
    public static let actConfirmationCopy = "The Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets, and anything done after it reads outside content (mail, web pages, fetched files). Routines and background runs still ask."
    /// Same text as SKIP_CONFIRM_COPY in desktop lib/composerMode.ts.
    public static let skipConfirmCopy = "Skip permissions turns off every approval card in this chat. The Bot will write files, run commands and use your accounts without asking, and it can delete or overwrite things. It approves force pushes and hard resets too. Only sending as you, payments and saved secrets still ask. This also covers routines, heartbeats, tasks and Bot-to-Bot work, and pages in the Bot's browser can use your camera, microphone and location. It stays on until you turn it off."
    public static func needsActConfirmation(from: String, to: String) -> Bool { from != "act" && to == "act" }
    /// Agent patch for a chat step: the override plus the flags it drives (review = the Auto classifier). Always clears Skip, which is its own switch (`skipPatch`).
    public static func patch(_ id: String) -> AgentPatch {
        id == "skip" ? skipPatch : AgentPatch(skipPermissions: false, autoMode: id == "review", autonomy: steps.first { $0.id == id }?.autonomy)
    }
    public static let skipPatch = AgentPatch(skipPermissions: true, autoMode: false, autonomy: "high")
}

public enum AutonomyModel {
    /// Autonomy levels, labels and descriptions as on desktop Settings > Privacy (the permission scale, least autonomous first).
    public static let levels: [(id: String, label: String, desc: String)] = PermissionSteps.steps.map { (id: $0.autonomy, label: $0.label, desc: $0.desc) }
    /// The level to show: "custom" when the owner set the switches by hand (`autonomyOverride`), else the stored level.
    public static func shown(_ settings: JSONValue) -> String {
        guard case .object(let o) = settings else { return "high" }
        if case .bool(true)? = o["autonomyOverride"] { return "custom" }
        if case .string(let l)? = o["autonomy"] { return l }
        return "high"
    }
    /// PUT body for picking a level: the server applies the preset; override off so the level decides again.
    public static func levelPatch(_ level: String) -> [String: JSONValue] { ["autonomy": .string(level), "autonomyOverride": .bool(false)] }
    /// Append a trimmed, non-empty, not-yet-listed domain.
    public static func adding(_ domain: String, to list: [String]) -> [String] {
        let d = domain.trimmingCharacters(in: .whitespacesAndNewlines)
        return d.isEmpty || list.contains(where: { $0.caseInsensitiveCompare(d) == .orderedSame }) ? list : list + [d]
    }
}

public enum Fmt {
    public static func usd(_ v: Double) -> String { v < 0.01 && v > 0 ? "<$0.01" : String(format: "$%.2f", v) }
    public static func relative(ms: Double, now: Date = Date()) -> String {
        let f = RelativeDateTimeFormatter(); f.unitsStyle = .short
        return f.localizedString(for: Date(timeIntervalSince1970: ms / 1000), relativeTo: now)
    }
    /// Per-day total spend, oldest first.
    public static func byDay(_ rows: [UsageRow]) -> [(day: String, usd: Double)] {
        Dictionary(grouping: rows, by: \.day).map { (day: $0.key, usd: $0.value.reduce(0) { $0 + $1.usd }) }.sorted { $0.day < $1.day }
    }
}

// MARK: - Extra API calls for the parity views

extension BoathouseAPI {
    public func updateCrew(_ id: String, _ patch: CrewPatch) async throws -> Crew { try await call("PATCH", "/api/crews/\(id)", body: patch) }
    public func crewFloor(_ id: String) async throws -> CrewFloor { try await call("GET", "/api/crews/\(id)/floor") }
    /// GET /api/exchanges?crewId=&agentId=&limit= -> newest first.
    public func exchanges(crewId: String? = nil, agentId: String? = nil, limit: Int = 200) async throws -> [BotExchange] {
        struct R: Decodable { var exchanges: [BotExchange] }
        let r: R = try await call("GET", "/api/exchanges", query: ["crewId": crewId, "agentId": agentId, "limit": String(limit)])
        return r.exchanges
    }
    public func apps() async throws -> [AppRow] { try await call("GET", "/api/apps") }
    public func skills() async throws -> [SkillRow] { try await call("GET", "/api/skills") }
    public func managedPlugins() async throws -> [AppRow] { try await call("GET", "/api/plugins/manage") }
    public func setPluginEnabled(_ id: String, enabled: Bool) async throws {
        let enc = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: Empty = try await call("PUT", "/api/plugins/\(enc)/enabled", body: ["enabled": enabled])
    }
    /// PUT only the changed keys (the server merges them, nested records one level deep); a whole-object PUT would revert writes made meanwhile elsewhere.
    public func patchSettings(_ changes: [String: JSONValue]) async throws -> JSONValue {
        try await call("PUT", "/api/settings", body: changes)
    }
}

/// Pending approvals as the one source for the "needs your OK" pill, the row mark and the app icon badge.
public enum ApprovalBadge {
    public static func count(pending: [PendingApproval]) -> Int { pending.count }
    /// Bots with a pending approval.
    public static func botIds(_ pending: [PendingApproval]) -> Set<String> { Set(pending.map(\.botId)) }
}

// MARK: - Dev-mode Server page

/// One row of GET /api/errors (desktop RecentErrors).
public struct RecentError: Decodable, Equatable, Sendable, Identifiable {
    public var ts: String
    public var source: String?
    public var scope: String
    public var msg: String
    public var id: String { ts + scope + msg }
}

public extension BoathouseAPI {
    /// GET /api/loop-log?n= -> the last lines of the agent loop's trace, oldest first.
    func loopLog(lines n: Int = 200) async throws -> [String] {
        struct R: Decodable { var lines: [String]? }
        let r: R = try await call("GET", "/api/loop-log", query: ["n": String(n)])
        return r.lines ?? []
    }
    func recentErrors() async throws -> [RecentError] {
        struct R: Decodable { var errors: [RecentError]? }
        let r: R = try await call("GET", "/api/errors")
        return r.errors ?? []
    }
}

/// Settings > Advanced / Dev values the phone edits as pickers (same sets as the desktop selects).
public enum SettingChoices {
    public static let persistence = ["low", "normal", "high"]
    public static let dashboardStyles: [(id: String, label: String)] = [("apple-hig", "Default"), ("editorial", "Editorial"), ("terminal", "Compact"), ("boathouse", "Match Tabs")]
    /// IANA zones for the Timezone picker, with the local zone and UTC included.
    public static func timezones(local: String = TimeZone.current.identifier, known: [String] = TimeZone.knownTimeZoneIdentifiers) -> [String] {
        Array(Set(known + ["UTC", local])).sorted()
    }
}

// MARK: - Bot details

/// The Bot pill sheet's numbers.
public enum ContextUsage {
    /// Whole percent of the window used, 0...100; 0 when the window is unknown.
    public static func percent(used: Int, window: Int) -> Int { window > 0 ? min(100, max(0, Int((Double(used) / Double(window) * 100).rounded()))) : 0 }
    /// "37% of context".
    public static func line(used: Int, window: Int) -> String { "\(percent(used: used, window: window))% of context" }
}

/// The subtitle rows shown in the ⋯ menu, the Bot pill sheet and the home grid.
public enum BotLines {
    /// "Opus 5.5 · Medium": the model's short name and the effort.
    public static func model(name: String, effort: String?) -> String {
        name.replacingOccurrences(of: "^Claude\\s+", with: "", options: .regularExpression) + " · " + EffortLevel.label(effort)
    }
    /// "Act on its own", plus " · Plan" while Plan first is on.
    public static func permissions(mode: String, plan: Bool) -> String { PermissionSteps.label(mode) + (plan ? " · Plan" : "") }
}
