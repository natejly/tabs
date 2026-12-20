import ActivityKit
import AppIntents
import BoathouseKit
import SwiftUI
import WidgetKit

struct SnapshotEntry: TimelineEntry { let date: Date; let snap: ActivitySnapshot? }

/// Reads what the app last wrote to the App Group; nil (no group, app never opened) shows a placeholder.
struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: Date(), snap: nil) }
    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) { completion(SnapshotEntry(date: Date(), snap: SharedStore.appGroup().read())) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        let e = SnapshotEntry(date: Date(), snap: SharedStore.appGroup().read())
        completion(Timeline(entries: [e], policy: .after(Date().addingTimeInterval(15 * 60))))
    }
}

private func icon(_ p: AgentPhase) -> String {
    switch p {
    case .starting: return "hourglass"
    case .running: return "bolt.fill"
    case .waitingApproval, .waitingInput: return "exclamationmark.bubble.fill"
    case .completed: return "checkmark.circle.fill"
    case .failed: return "xmark.octagon.fill"
    case .stale: return "clock.badge.exclamationmark"
    }
}

struct AgentActivityView: View {
    @Environment(\.widgetFamily) private var family
    let e: SnapshotEntry
    var body: some View {
        content
            .widgetURL(URL(string: "boathouse://inbox"))
            .containerBackground(.fill.tertiary, for: .widget)
    }
    @ViewBuilder private var content: some View {
        if let s = e.snap {
            VStack(alignment: .leading, spacing: 4) {
                Text(s.headline).font(family == .accessoryRectangular ? .caption.bold() : .headline)
                ForEach(s.runs.prefix(family == .systemMedium ? 3 : family == .accessoryRectangular ? 2 : 2)) { r in
                    let ph = s.phase(of: r, now: e.date)
                    HStack(spacing: 4) { Image(systemName: icon(ph)); Text(r.name).lineLimit(1); Spacer(); Text(ph.label).foregroundStyle(.secondary).lineLimit(1) }.font(.caption)
                }
                if family != .accessoryRectangular {
                    Spacer(minLength: 0)
                    Text(s.isStale(now: e.date) ? "Out of date, open Tabs" : "Updated \(s.updatedAt, style: .relative) ago").font(.caption2).foregroundStyle(.secondary)
                }
            }
        } else {
            Text("Open Tabs to load your Bots").font(.caption).foregroundStyle(.secondary)
        }
    }
}

/// Today's spend against the daily budget.
struct SpendView: View {
    let e: SnapshotEntry
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Today's spend").font(.caption).foregroundStyle(.secondary)
            if let t = e.snap?.todayUsd {
                Text(t, format: .currency(code: "USD")).font(.title2.bold())
                if let f = e.snap?.budgetFraction { ProgressView(value: f) }
            } else {
                Text("Open Tabs to load").font(.caption)
            }
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

enum UsageProviderChoice: String, AppEnum {
    case both, claude, codex
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Provider"
    static var caseDisplayRepresentations: [UsageProviderChoice: DisplayRepresentation] = [.both: "Both", .claude: "Claude", .codex: "Codex"]
}
enum UsageWindowChoice: String, AppEnum {
    case both, session, weekly
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Limit"
    static var caseDisplayRepresentations: [UsageWindowChoice: DisplayRepresentation] = [.both: "Both", .session: "Session", .weekly: "Weekly"]
}
struct UsageConfigIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Subscription usage"
    @Parameter(title: "Provider", default: .both) var provider: UsageProviderChoice
    @Parameter(title: "Limit", default: .both) var window: UsageWindowChoice
}
struct UsageEntry: TimelineEntry { let date: Date; let snap: ActivitySnapshot?; let config: UsageConfigIntent }
struct UsageProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> UsageEntry { UsageEntry(date: Date(), snap: nil, config: UsageConfigIntent()) }
    func snapshot(for configuration: UsageConfigIntent, in context: Context) async -> UsageEntry { UsageEntry(date: Date(), snap: SharedStore.appGroup().read(), config: configuration) }
    func timeline(for configuration: UsageConfigIntent, in context: Context) async -> Timeline<UsageEntry> {
        Timeline(entries: [UsageEntry(date: Date(), snap: SharedStore.appGroup().read(), config: configuration)], policy: .after(Date().addingTimeInterval(15 * 60)))
    }
}

/// Subscription limits (Claude and Codex, session and weekly) from the connected server, as T3's usage widget shows them.
struct SubscriptionUsageView: View {
    @Environment(\.widgetFamily) private var family
    let e: UsageEntry
    private var plans: [PlanUsage] { (e.snap?.plans ?? []).filter { e.config.provider == .both || $0.provider == e.config.provider.rawValue } }
    var body: some View {
        Group {
            if plans.isEmpty {
                Text(e.snap == nil ? "Open Tabs to load" : "No plan limits reported").font(.caption).foregroundStyle(.secondary)
            } else if family == .accessoryRectangular {
                VStack(alignment: .leading) { ForEach(plans.prefix(2)) { p in Text("\(p.providerName) \(summary(p))").font(.caption2) } }
            } else {
                VStack(alignment: .leading, spacing: family == .systemSmall ? 6 : 10) {
                    ForEach(plans.prefix(family == .systemSmall ? 1 : 2)) { p in
                        Text(p.providerName + (p.plan.map { " · \($0)" } ?? "")).font(.caption.bold())
                        if e.config.window != .weekly, let v = p.sessionPercent { bar("Session", v, p.sessionResetsAt) }
                        if e.config.window != .session, let v = p.weeklyPercent { bar("Weekly", v, p.weeklyResetsAt) }
                    }
                    if family == .systemLarge || family == .systemExtraLarge { Spacer(minLength: 0) }
                }
            }
        }
        .widgetURL(URL(string: "boathouse://inbox"))
        .containerBackground(.fill.tertiary, for: .widget)
    }
    private func summary(_ p: PlanUsage) -> String {
        [e.config.window != .weekly ? p.sessionPercent.map { "S \(Int($0))%" } : nil, e.config.window != .session ? p.weeklyPercent.map { "W \(Int($0))%" } : nil].compactMap { $0 }.joined(separator: " ")
    }
    private func bar(_ label: String, _ percent: Double, _ resets: Double?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack { Text(label); Spacer(); Text("\(Int(percent))%") }.font(.caption2)
            ProgressView(value: min(100, max(0, percent)), total: 100)
            if let r = resets, family != .systemSmall { Text("Resets \(Date(timeIntervalSince1970: r / 1000), style: .relative)").font(.caption2).foregroundStyle(.secondary) }
        }
    }
}

struct AgentActivityWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AgentActivity", provider: SnapshotProvider()) { AgentActivityView(e: $0) }
            .configurationDisplayName("Agent Activity").description("Which Bots are working and who needs you.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

struct SpendWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Usage", provider: SnapshotProvider()) { SpendView(e: $0) }
            .configurationDisplayName("Spend").description("Today's spend against your daily budget.")
            .supportedFamilies([.systemSmall, .accessoryRectangular])
    }
}

struct SubscriptionUsageWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "SubscriptionUsage", intent: UsageConfigIntent.self, provider: UsageProvider()) { SubscriptionUsageView(e: $0) }
            .configurationDisplayName("Subscription usage").description("Claude and Codex plan limits: session, weekly or both.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryRectangular])
    }
}

struct AgentRunLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentRunAttributes.self) { ctx in
            HStack(spacing: 10) {
                Image(systemName: icon(ctx.state.phase)).font(.title3)
                VStack(alignment: .leading) {
                    Text(ctx.state.name).font(.headline).lineLimit(1)
                    Text(ctx.isStale ? AgentPhase.stale.label : ctx.state.phase.label).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
            }.padding().widgetURL(URL(string: "boathouse://chat/\(ctx.attributes.agentId)"))
        } dynamicIsland: { ctx in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Image(systemName: icon(ctx.state.phase)) }
                DynamicIslandExpandedRegion(.center) { Text(ctx.state.name).lineLimit(1) }
                DynamicIslandExpandedRegion(.bottom) { Text(ctx.isStale ? AgentPhase.stale.label : ctx.state.phase.label) }
            } compactLeading: { Image(systemName: icon(ctx.state.phase)) } compactTrailing: { Text(ctx.state.name.prefix(3)) } minimal: { Image(systemName: icon(ctx.state.phase)) }
        }
    }
}

@main struct BoathouseWidgetBundle: WidgetBundle {
    var body: some Widget { AgentActivityWidget(); SpendWidget(); SubscriptionUsageWidget(); HomeWidgetWidget(); AgentRunLiveActivity() }
}
