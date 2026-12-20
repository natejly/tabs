import AppIntents
import BoathouseKit
import SwiftUI
import WidgetKit

// "Custom Widget": draws one agent-made widget (HomeWidgets.swift) chosen by title. iOS does not let an app place a widget,
// so the owner adds this one from the gallery, edits it and picks the widget. Unverified on a signed device.

struct HomeWidgetEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Widget"
    static var defaultQuery = HomeWidgetQuery()
    var id: String
    var title: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }
}
struct HomeWidgetQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [HomeWidgetEntity] { HomeWidgetStore.appGroup().widgets().filter { identifiers.contains($0.id) }.map { .init(id: $0.id, title: $0.title) } }
    func suggestedEntities() async throws -> [HomeWidgetEntity] { HomeWidgetStore.appGroup().widgets().map { .init(id: $0.id, title: $0.title) } }
}
struct SelectHomeWidgetIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Choose widget"
    static var description = IntentDescription("Pick a widget a Bot made.")
    @Parameter(title: "Widget") var widget: HomeWidgetEntity?
}

/// Ticks and counter taps work without opening the app: they change the mirror and queue for the server (the app sends them when it next opens).
struct ToggleHomeItemIntent: AppIntent {
    static var title: LocalizedStringResource = "Tick item"
    @Parameter(title: "Widget") var widgetId: String
    @Parameter(title: "Element") var element: Int
    @Parameter(title: "Item") var item: Int
    init() {}
    init(widgetId: String, element: Int, item: Int) { self.widgetId = widgetId; self.element = element; self.item = item }
    func perform() async throws -> some IntentResult {
        HomeWidgetStore.appGroup().toggle(widget: widgetId, element: element, item: item)
        WidgetCenter.shared.reloadTimelines(ofKind: "HomeWidget")
        return .result()
    }
}
struct BumpHomeCounterIntent: AppIntent {
    static var title: LocalizedStringResource = "Change counter"
    @Parameter(title: "Widget") var widgetId: String
    @Parameter(title: "Element") var element: Int
    @Parameter(title: "Delta") var delta: Int
    init() {}
    init(widgetId: String, element: Int, delta: Int) { self.widgetId = widgetId; self.element = element; self.delta = delta }
    func perform() async throws -> some IntentResult {
        HomeWidgetStore.appGroup().bump(widget: widgetId, element: element, by: delta)
        WidgetCenter.shared.reloadTimelines(ofKind: "HomeWidget")
        return .result()
    }
}

struct HomeWidgetEntry: TimelineEntry { let date: Date; let widget: HomeWidget? }
struct HomeWidgetProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> HomeWidgetEntry { HomeWidgetEntry(date: Date(), widget: nil) }
    func snapshot(for configuration: SelectHomeWidgetIntent, in context: Context) async -> HomeWidgetEntry { entry(configuration) }
    func timeline(for configuration: SelectHomeWidgetIntent, in context: Context) async -> Timeline<HomeWidgetEntry> {
        Timeline(entries: [entry(configuration)], policy: .after(Date().addingTimeInterval(30 * 60)))
    }
    private func entry(_ c: SelectHomeWidgetIntent) -> HomeWidgetEntry {
        let s = HomeWidgetStore.appGroup()
        return HomeWidgetEntry(date: Date(), widget: c.widget.flatMap { s.widget($0.id) })
    }
}

private func toneColor(_ t: String?) -> Color {
    switch t { case "accent": return .blue; case "success": return .green; case "warning": return .orange; case "danger": return .red; case "secondary": return .secondary; default: return .primary }
}

struct HomeWidgetBody: View {
    let w: HomeWidget
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(w.title).font(.caption.weight(.semibold)).foregroundStyle(.secondary).lineLimit(1)
            ForEach(Array(w.elements.enumerated()), id: \.offset) { i, e in element(e, index: i) }
            Spacer(minLength: 0)
        }
        .containerBackground(.fill.tertiary, for: .widget)
        .widgetURL(w.agentId.flatMap { URL(string: "boathouse://chat/\($0)") })
    }

    @ViewBuilder private func element(_ e: HomeWidgetElement, index: Int, rowIndex: Int? = nil) -> some View {
        switch e.type {
        case "text":
            let t = Text(e.text ?? "").foregroundStyle(toneColor(e.tone))
            switch e.style { case "title": t.font(.headline); case "metric": t.font(.title.bold()); case "caption": t.font(.caption); default: t.font(.subheadline) }
        case "gauge":
            VStack(alignment: .leading, spacing: 2) {
                HStack { Text(e.label ?? "").font(.caption); Spacer(); Text(e.valueText ?? "\(Int((e.value ?? 0) * 100))%").font(.caption.monospacedDigit()) }
                ProgressView(value: e.value ?? 0).tint(toneColor(e.tone))
            }
        case "list":
            ForEach(Array((e.items ?? []).enumerated()), id: \.offset) { n, it in
                let line = HStack(spacing: 6) {
                    if let done = it.done { Image(systemName: done ? "checkmark.circle.fill" : "circle").foregroundStyle(done ? Color.green : .secondary) }
                    Text(it.text).font(.caption).strikethrough(it.done == true).lineLimit(1)
                    if let d = it.detail { Spacer(); Text(d).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                }
                if e.toggleable == true { Button(intent: ToggleHomeItemIntent(widgetId: w.id, element: index, item: n)) { line }.buttonStyle(.plain) } else { line }
            }
        case "counter":
            HStack {
                Text(e.label ?? "").font(.caption).lineLimit(1)
                Spacer()
                Button(intent: BumpHomeCounterIntent(widgetId: w.id, element: index, delta: -1)) { Image(systemName: "minus.circle") }.buttonStyle(.plain)
                Text("\(Int(e.value ?? 0))").font(.subheadline.monospacedDigit().bold()).foregroundStyle(toneColor(e.tone))
                Button(intent: BumpHomeCounterIntent(widgetId: w.id, element: index, delta: 1)) { Image(systemName: "plus.circle") }.buttonStyle(.plain)
            }
        case "button": button(e, element: index, index: rowIndex)
        case "row":
            HStack(alignment: .top) { ForEach(Array((e.row ?? []).enumerated()), id: \.offset) { n, x in AnyView(element(x, index: index, rowIndex: n)).frame(maxWidth: .infinity) } }
        default: EmptyView() // an element type a newer server wrote: skipped
        }
    }

    /// A URL opens directly; a message to the Bot or a routine run goes through the app (`boathouse://widget-press`), which asks the server.
    @ViewBuilder private func button(_ e: HomeWidgetElement, element: Int, index: Int?) -> some View {
        let label = Text(e.label ?? "").font(.caption.weight(.semibold)).foregroundStyle(toneColor(e.tone))
        if e.action?.type == "url", let u = e.action?.url.flatMap(URL.init(string:)) { Link(destination: u) { label } }
        else if let u = HomeWidgetLink.press(widget: w.id, element: element, index: index) { Link(destination: u) { label } }
    }
}

struct HomeWidgetView: View {
    let e: HomeWidgetEntry
    var body: some View {
        if let w = e.widget { HomeWidgetBody(w: w) }
        else { Text("Edit this widget and pick one a Bot made").font(.caption).foregroundStyle(.secondary).containerBackground(.fill.tertiary, for: .widget) }
    }
}

struct HomeWidgetWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "HomeWidget", intent: SelectHomeWidgetIntent.self, provider: HomeWidgetProvider()) { HomeWidgetView(e: $0) }
            .configurationDisplayName("Custom Widget").description("A widget a Bot made for you.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
