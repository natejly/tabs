import Foundation

// Desktop-parity (Dev mode off) models, request bodies and view logic that the SwiftUI views share and the tests cover.

// MARK: - Settings pages

/// The Settings pages the phone shows: General, Permissions (the desktop Approvals & privacy page), Logins and Plugins. Appearance, Connections accounts and Devices stay desktop-only.
/// `desktopPages` and `devPages` mirror lib/nav.ts; packages/desktop/src/test/nav.test.ts fails when they drift.
public enum SettingsPage: String, CaseIterable, Identifiable, Sendable {
    case general, autonomy, logins, plugins
    public var id: String { rawValue }
    public var title: String {
        switch self { case .general: return "General"; case .autonomy: return "Permissions"; case .logins: return "Logins"; case .plugins: return "Plugins" }
    }
    /// `visibleSettingsPages(false)` in lib/nav.ts: the desktop's plain-mode pages, in tab order.
    public static let desktopPages = ["general", "models", "safety", "connections", "voice", "advanced"]
    /// `ADVANCED_PAGES` in lib/nav.ts: Dev mode only, which the phone never has.
    public static let devPages = ["advanced/tuning", "advanced/engines", "advanced/server"]
    /// Pages that must never appear on the phone: the Dev pages, Advanced, and every desktop page except the two it mirrors (General, Safety as Permissions).
    public static let neverShown = devPages + desktopPages.filter { $0 != "general" && $0 != "safety" }
}

/// The phone's Settings list: the desktop's five everyday pages in `desktopPages` order (Advanced is never on the phone). Which of them has a phone screen of its own is the view's call. Bots and Memory are on the Bot now, not in Settings.
public enum SettingsIA {
    public struct Entry: Equatable, Sendable { public let id: String, title: String, symbol: String, tint: UInt32 }
    public static let entries: [Entry] = [
        Entry(id: "general", title: "General", symbol: "slider.horizontal.3", tint: 0x9B9BB0),
        Entry(id: "models", title: "Models", symbol: "diamond.fill", tint: 0x8E8CF8),
        Entry(id: "safety", title: "Safety", symbol: "shield.fill", tint: 0xF38DC2),
        Entry(id: "connections", title: "Connections", symbol: "link", tint: 0x5DB4F6),
        Entry(id: "voice", title: "Voice & shortcuts", symbol: "mic.fill", tint: 0xFF8A6B),
    ]
    /// On the Mac these live on each Bot (its editor), not in Settings. The phone has no Bot screen for them yet, so its Settings list keeps pointing at the existing Bots and Memory screens.
    public static let phoneBotEntries: [Entry] = [
        Entry(id: "bots", title: "Bots", symbol: "person.2.fill", tint: 0x5ED3A6),
        Entry(id: "memory", title: "Memory", symbol: "square.stack.3d.up.fill", tint: 0xF4C64E),
    ]
    /// The five desktop pages, then the Bot screens the phone still lists here.
    public static let groups: [[Entry]] = [entries, phoneBotEntries]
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
        case "event": return r.trigger?["event"]?.stringValue ?? "On event"
        default: return r.cron.flatMap(humanCron) ?? "Scheduled"
        }
    }

    /// Active, Paused or Done.
    public static func stateLabel(_ r: Routine) -> String {
        switch r.state { case "active": return "Active"; case "done": return "Done"; default: return "Paused" }
    }
    public static func canTogglePause(_ r: Routine) -> Bool { r.state != "done" }
    public static func isActive(_ r: Routine) -> Bool { r.state == "active" }

    public static func nextText(_ r: Routine, now: Double) -> String {
        if r.state == "done" { return "Done" }
        if r.state != "active" { return "Paused" }
        if r.trigger?["kind"]?.stringValue == "event" { return "On event" }
        guard let next = r.nextRunAt else { return "Not scheduled" }
        let diff = next - now
        if diff < 0 { return "Overdue" }
        if diff < 60 { return "< 1 min" }
        if diff < 3600 { return "in \(Int(diff / 60)) min" }
        if diff < 86400 { return "in \(Int(diff / 3600)) hr" }
        return "in \(Int(diff / 86400)) d"
    }

    public static func lastText(_ r: Routine, now: Double) -> String {
        guard let last = r.lastRunAt else { return "Never run" }
        let diff = now - last
        let ago = diff < 60 ? "< 1 min ago" : diff < 3600 ? "\(Int(diff / 60)) min ago" : diff < 86400 ? "\(Int(diff / 3600)) hr ago" : "\(Int(diff / 86400)) d ago"
        if let outcome = r.lastResult?.outcome, !outcome.isEmpty, outcome != "ok" { return "\(ago) · \(outcome)" }
        return ago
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
    public var id: String { approvalId }
}

/// Trusted-domains list and voice-ack choices (`settings.trustedDomains`, `settings.voiceAckMs`).
/// The one permission scale, mirroring protocol `PERMISSION_STEPS` / `chatStep` / `chatStepPatch`. Plan is a separate toggle.
public enum PermissionSteps {
    public static let steps: [(id: String, label: String, autonomy: String, desc: String)] = [
        ("ask", "Ask first", "careful", "Asks before every write or send."),
        ("review", "Review, then act", "balanced", "A reviewer checks writes and sends."),
        ("act", "Act on its own", "high", "Runs without asking, except sending as you, payments, force pushes and saved secrets."),
    ]
    public static func step(ofAutonomy l: String) -> String { steps.first { $0.autonomy == l }?.id ?? "act" }
    public static func label(_ id: String) -> String { steps.first { $0.id == id }?.label ?? id }
    /// Act when Skip is on, else the chat's override, else the global level (`autoMode` never defines the step).
    public static func chatStep(_ a: Agent?, global: String) -> String {
        if a?.skipPermissions == true { return "act" }
        if let l = a?.autonomy { return step(ofAutonomy: l) }
        return step(ofAutonomy: global)
    }
    public static func next(_ id: String) -> String { steps[((steps.firstIndex { $0.id == id } ?? 0) + 1) % steps.count].id }
    public static let actConfirmationCopy = "The Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets. Routines and background runs still ask."
    public static func needsActConfirmation(from: String, to: String) -> Bool { from != "act" && to == "act" }
    /// Agent patch for a chat step: the override plus the flags it drives (act = Skip behaviour, review = the Auto classifier).
    public static func patch(_ id: String) -> AgentPatch {
        AgentPatch(skipPermissions: id == "act", autoMode: id == "review", autonomy: steps.first { $0.id == id }?.autonomy)
    }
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
    /// Voice acknowledgement delay choices in ms; 0 is off. The server default is 1200.
    public static let voiceAckChoices: [(ms: Int, label: String)] = [(0, "Off"), (800, "Short (0.8 s)"), (1200, "Default (1.2 s)"), (2000, "Long (2 s)")]
    public static let voiceAckDefault = 1200
    /// Nearest choice, so an odd value set on the Mac still selects something.
    public static func nearestAck(_ ms: Int) -> Int { voiceAckChoices.min { abs($0.ms - ms) < abs($1.ms - ms) }!.ms }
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
