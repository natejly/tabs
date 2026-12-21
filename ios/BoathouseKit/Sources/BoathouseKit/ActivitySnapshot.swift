import Foundation
#if os(iOS)
import ActivityKit
#endif

/// Where a Bot's run is, as the lock-screen card and widgets word it. Raw values match the server's APNs content state (plugins/liveactivity/apns.ts).
public enum AgentPhase: String, Codable, Equatable, Sendable {
    case starting, running
    case waitingApproval = "waiting_approval", waitingInput = "waiting_input"
    case completed, failed, stale
    public var isBusy: Bool { self == .starting || self == .running || self == .waitingApproval || self == .waitingInput }
    public var label: String {
        switch self {
        case .starting: return "Starting"
        case .running: return "Working"
        case .waitingApproval: return "Needs your approval"
        case .waitingInput: return "Needs your answer"
        case .completed: return "Done"
        case .failed: return "Failed"
        case .stale: return "Out of date"
        }
    }
    /// Which phase a Bot's status is: `waiting` with no pending approval is a question to answer. `wasBusy` tells a fresh start from a continuing run.
    public static func of(_ status: AgentStatus, hasApproval: Bool, wasBusy: Bool) -> AgentPhase? {
        switch status {
        case .waiting: return hasApproval ? .waitingApproval : .waitingInput
        case .working: return .running
        case .thinking: return wasBusy ? .running : .starting
        case .idle: return nil
        }
    }
}

/// A coding-plan's two limits as the usage widget shows them (percent used, 0...100). Built from `GET /api/usage/limits`.
public struct PlanUsage: Codable, Equatable, Sendable, Identifiable {
    public var provider: String; public var plan: String?
    public var sessionPercent: Double?; public var weeklyPercent: Double?
    public var sessionResetsAt: Double?; public var weeklyResetsAt: Double?
    public var id: String { provider }
    public init(provider: String, plan: String? = nil, sessionPercent: Double? = nil, weeklyPercent: Double? = nil, sessionResetsAt: Double? = nil, weeklyResetsAt: Double? = nil) {
        self.provider = provider; self.plan = plan; self.sessionPercent = sessionPercent; self.weeklyPercent = weeklyPercent; self.sessionResetsAt = sessionResetsAt; self.weeklyResetsAt = weeklyResetsAt
    }
    public var providerName: String { provider == "claude" ? "Claude" : provider == "codex" ? "Codex" : provider.capitalized }

    /// Claude and Codex only (the two T3 shows); the 5-hour window is "session", the 7-day one "weekly".
    public static func make(from r: UsageLimitsResponse) -> [PlanUsage] {
        r.accounts.filter { $0.provider == "claude" || $0.provider == "codex" }.compactMap { a in
            func pick(_ weekly: Bool) -> UsageLimitsResponse.Window? {
                a.windows.first { w in
                    let t = "\(w.kind) \(w.label ?? "")".lowercased()
                    if t.contains("model_scoped") { return false }
                    let isWeek = t.contains("week") || t.contains("seven_day") || t.contains("secondary")
                    return weekly ? isWeek : !isWeek && w.percent != nil
                }
            }
            let s = pick(false), w = pick(true)
            guard s != nil || w != nil else { return nil }
            return PlanUsage(provider: a.provider, plan: a.plan, sessionPercent: s?.percent, weeklyPercent: w?.percent, sessionResetsAt: s?.resetsAt, weeklyResetsAt: w?.resetsAt)
        }
    }
}

/// What the Home Screen widgets and the Live Activity show: which Bots are busy, who needs you, today's spend, plan limits.
/// The app writes it (`SharedStore`); the widget extension only reads it.
public struct ActivitySnapshot: Codable, Equatable, Sendable {
    public struct Run: Codable, Equatable, Sendable, Identifiable {
        public var id: String; public var name: String; public var state: String; public var phase: AgentPhase
        public init(id: String, name: String, state: String, phase: AgentPhase = .running) { self.id = id; self.name = name; self.state = state; self.phase = phase }
    }
    /// A snapshot whose app has not refreshed it for this long shows unfinished work as out of date.
    public static let staleAfter: TimeInterval = 10 * 60
    public var updatedAt: Date
    public var runs: [Run]
    public var waiting: Int
    public var todayUsd: Double?
    public var budgetUsd: Double?
    public var plans: [PlanUsage]
    public init(updatedAt: Date = Date(), runs: [Run] = [], waiting: Int = 0, todayUsd: Double? = nil, budgetUsd: Double? = nil, plans: [PlanUsage] = []) {
        self.updatedAt = updatedAt; self.runs = runs; self.waiting = waiting; self.todayUsd = todayUsd; self.budgetUsd = budgetUsd; self.plans = plans
    }

    /// Busy Bots first those that need you, then thinking/working. Idle Bots are left out; `max` caps the list.
    public static func make(agents: [Agent], waiting: Int, todayUsd: Double?, budgetUsd: Double?, approvalBots: Set<String> = [], plans: [PlanUsage] = [], now: Date = Date(), max: Int = 4) -> ActivitySnapshot {
        let busy = agents.filter { $0.status != .idle && $0.archived != true }
        let ranked = busy.sorted { ($0.status == .waiting ? 0 : 1) < ($1.status == .waiting ? 0 : 1) }
        let runs = ranked.prefix(max).map { Run(id: $0.id, name: $0.name, state: $0.status.call, phase: AgentPhase.of($0.status, hasApproval: approvalBots.contains($0.id), wasBusy: true) ?? .running) }
        return ActivitySnapshot(updatedAt: now, runs: runs, waiting: waiting, todayUsd: todayUsd, budgetUsd: budgetUsd, plans: plans)
    }

    public func isStale(now: Date = Date()) -> Bool { now.timeIntervalSince(updatedAt) > Self.staleAfter }
    /// The phase a run is shown in: unfinished work in an old snapshot reads as stale.
    public func phase(of r: Run, now: Date = Date()) -> AgentPhase { r.phase.isBusy && isStale(now: now) ? .stale : r.phase }

    public var isBusy: Bool { !runs.isEmpty || waiting > 0 }
    /// 0...1 of today's budget, nil without a budget.
    public var budgetFraction: Double? {
        guard let t = todayUsd, let b = budgetUsd, b > 0 else { return nil }
        return min(1, t / b)
    }
    /// One line for the small widget.
    public var headline: String {
        if waiting > 0 { return waiting == 1 ? "1 needs you" : "\(waiting) need you" }
        if let r = runs.first { return runs.count == 1 ? "\(r.name) is \(r.state.lowercased())" : "\(runs.count) Bots working" }
        return "All quiet"
    }
}

/// App Group storage shared by the app and its extensions. The group id comes from Info.plist (`BoathouseAppGroup`).
/// Without the capability (a free Apple ID, a simulator build without signing) `directory` is nil and every call is a no-op:
/// widgets then show their placeholder. Unverified on a signed device.
public struct SharedStore: Sendable {
    public let directory: URL?
    public init(directory: URL?) { self.directory = directory }
    public static func appGroup(_ bundle: Bundle = .main) -> SharedStore {
        guard let id = bundle.object(forInfoDictionaryKey: "BoathouseAppGroup") as? String, !id.isEmpty, !id.contains("$(") else { return SharedStore(directory: nil) }
        return SharedStore(directory: FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id))
    }

    private var snapshotURL: URL? { directory?.appendingPathComponent("activity.json") }
    private var inboxURL: URL? { directory?.appendingPathComponent("share-inbox.json") }

    public func write(_ s: ActivitySnapshot) { if let u = snapshotURL, let d = try? JSONEncoder().encode(s) { try? d.write(to: u, options: .atomic) } }
    public func read() -> ActivitySnapshot? { snapshotURL.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(ActivitySnapshot.self, from: $0) } }

    /// The share extension appends text; the app drains it and sends it to the main Bot.
    public func appendShare(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let u = inboxURL else { return }
        var all = pendingShares()
        all.append(t)
        if let d = try? JSONEncoder().encode(all) { try? d.write(to: u, options: .atomic) }
    }
    public func pendingShares() -> [String] { inboxURL.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? [] }
    public func drainShares() -> [String] {
        let all = pendingShares()
        if let u = inboxURL, !all.isEmpty { try? FileManager.default.removeItem(at: u) }
        return all
    }
}

/// Home Screen quick actions (long-press the app icon): New Bot, then the three Bots used most recently. Each maps to a `boathouse://` link `DeepLink` understands.
public enum QuickAction {
    public static let newBotType = "com.natejly.boathouse.newbot", chatType = "com.natejly.boathouse.chat"
    public static func link(for type: String, agentId: String? = nil) -> URL? {
        switch type {
        case newBotType: return URL(string: "boathouse://new")
        case chatType: return agentId.flatMap { URL(string: "boathouse://chat/\($0)") }
        default: return nil
        }
    }
    /// Up to 3 Bots, most recently active first; hidden and archived ones are skipped.
    public static func recent(_ agents: [Agent], limit: Int = 3) -> [Agent] {
        Array(agents.filter { $0.archived != true && $0.hidden != true }.sorted { ($0.lastActiveAt ?? 0) > ($1.lastActiveAt ?? 0) }.prefix(limit))
    }
}

#if os(iOS)
/// One lock-screen Live Activity per running Bot. The app updates it while it runs; with the server's Live Activity push on, Apple push keeps it current in the background (`pushType: .token`).
public struct AgentRunAttributes: ActivityAttributes {
    /// Field names are the server's APNs `content-state` keys (plugins/liveactivity/apns.ts); `updatedAt` is Unix seconds.
    public struct ContentState: Codable, Hashable {
        public var name: String; public var phase: AgentPhase; public var headline: String; public var updatedAt: Double
        public init(name: String, phase: AgentPhase, headline: String, updatedAt: Double = Date().timeIntervalSince1970) { self.name = name; self.phase = phase; self.headline = headline; self.updatedAt = updatedAt }
    }
    public var agentId: String
    public init(agentId: String) { self.agentId = agentId }
}
#endif
