import Foundation
#if os(iOS)
import ActivityKit
#endif

/// What the Home Screen widgets and the Live Activity show: which Bots are busy, who needs you, today's spend.
/// The app writes it (`SharedStore`); the widget extension only reads it.
public struct ActivitySnapshot: Codable, Equatable, Sendable {
    public struct Run: Codable, Equatable, Sendable, Identifiable {
        public var id: String; public var name: String; public var state: String
        public init(id: String, name: String, state: String) { self.id = id; self.name = name; self.state = state }
    }
    public var updatedAt: Date
    public var runs: [Run]
    public var waiting: Int
    public var todayUsd: Double?
    public var budgetUsd: Double?
    public init(updatedAt: Date = Date(), runs: [Run] = [], waiting: Int = 0, todayUsd: Double? = nil, budgetUsd: Double? = nil) {
        self.updatedAt = updatedAt; self.runs = runs; self.waiting = waiting; self.todayUsd = todayUsd; self.budgetUsd = budgetUsd
    }

    /// Busy Bots first those that need you, then thinking/working. Idle Bots are left out; `max` caps the list.
    public static func make(agents: [Agent], waiting: Int, todayUsd: Double?, budgetUsd: Double?, now: Date = Date(), max: Int = 4) -> ActivitySnapshot {
        let busy = agents.filter { $0.status != .idle && $0.archived != true }
        let ranked = busy.sorted { ($0.status == .waiting ? 0 : 1) < ($1.status == .waiting ? 0 : 1) }
        let runs = ranked.prefix(max).map { Run(id: $0.id, name: $0.name, state: $0.status.call) }
        return ActivitySnapshot(updatedAt: now, runs: runs, waiting: waiting, todayUsd: todayUsd, budgetUsd: budgetUsd)
    }

    public var isBusy: Bool { !runs.isEmpty || waiting > 0 }
    /// 0...1 of today's budget, nil without a budget.
    public var budgetFraction: Double? {
        guard let t = todayUsd, let b = budgetUsd, b > 0 else { return nil }
        return min(1, t / b)
    }
    /// One line for the Live Activity and the small widget.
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

/// Home Screen quick actions (long-press the app icon): each maps to a `boathouse://` link `DeepLink` already understands.
public enum QuickAction {
    public static let askType = "com.natejly.boathouse.ask", newBotType = "com.natejly.boathouse.newbot"
    public static func link(for type: String) -> URL? {
        switch type {
        case askType: return URL(string: "boathouse://inbox")
        case newBotType: return URL(string: "boathouse://new")
        default: return nil
        }
    }
}

#if os(iOS)
/// The lock-screen Live Activity. The app updates it locally while it runs; updates while it is suspended need APNs push (not built).
public struct AgentRunAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var headline: String; public var busy: Int; public var waiting: Int
        public init(headline: String, busy: Int, waiting: Int) { self.headline = headline; self.busy = busy; self.waiting = waiting }
    }
    public var title: String
    public init(title: String = "Boathouse") { self.title = title }
}
#endif
