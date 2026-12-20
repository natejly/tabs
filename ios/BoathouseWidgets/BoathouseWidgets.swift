import ActivityKit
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

struct AgentActivityView: View {
    let e: SnapshotEntry
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let s = e.snap {
                Text(s.headline).font(.headline)
                ForEach(s.runs.prefix(3)) { r in
                    HStack { Text(r.name).lineLimit(1); Spacer(); Text(r.state).foregroundStyle(.secondary) }.font(.caption)
                }
                Spacer(minLength: 0)
                Text("Updated \(s.updatedAt, style: .relative) ago").font(.caption2).foregroundStyle(.secondary)
            } else {
                Text("Open Tabs to load your Bots").font(.caption).foregroundStyle(.secondary)
            }
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

struct UsageView: View {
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

struct AgentActivityWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AgentActivity", provider: SnapshotProvider()) { AgentActivityView(e: $0) }
            .configurationDisplayName("Agent Activity").description("Which Bots are working and who needs you.")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct UsageWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Usage", provider: SnapshotProvider()) { UsageView(e: $0) }
            .configurationDisplayName("Usage").description("Today's spend against your daily budget.")
            .supportedFamilies([.systemSmall, .accessoryRectangular])
    }
}

struct AgentRunLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentRunAttributes.self) { ctx in
            VStack(alignment: .leading) {
                Text(ctx.attributes.title).font(.caption).foregroundStyle(.secondary)
                Text(ctx.state.headline).font(.headline)
            }.padding()
        } dynamicIsland: { ctx in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) { Text(ctx.state.headline) }
            } compactLeading: { Text("\(ctx.state.busy)") } compactTrailing: { Image(systemName: ctx.state.waiting > 0 ? "exclamationmark.bubble" : "ellipsis") } minimal: { Text("\(ctx.state.busy)") }
        }
    }
}

@main struct BoathouseWidgetBundle: WidgetBundle {
    var body: some Widget { AgentActivityWidget(); UsageWidget(); HomeWidgetWidget(); AgentRunLiveActivity() }
}
