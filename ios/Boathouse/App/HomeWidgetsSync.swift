import BoathouseKit
import SwiftUI
import WidgetKit

/// Agent-made Home Screen widgets: mirrors the server's list into the App Group for the widget extension and sends the taps made on
/// the Home Screen. The server plugin is off by default; a 404 just means there is nothing to show. Unverified on a signed device.
extension AppState {
    func syncHomeWidgets() async {
        guard let api else { return }
        let store = HomeWidgetStore.appGroup()
        let sent = store.pendingEdits()
        for (id, e) in sent where !e.isEmpty { _ = try? await api.json("POST", "/api/home-widgets/\(id)/edits", body: e) }
        guard let v = try? await api.json("GET", "/api/home-widgets"), let d = try? JSONEncoder().encode(v["widgets"] ?? .array([])),
              let list = try? JSONDecoder().decode([HomeWidget].self, from: d) else { return }
        store.clearEdits(Array(sent.keys)) // after the list came back: it already includes what was just sent
        store.replace(with: list)
        homeWidgets = list
        WidgetCenter.shared.reloadTimelines(ofKind: "HomeWidget")
    }

    /// A Home Screen button that needs the server: message the Bot that made the widget, or run its routine.
    func pressHomeWidget(id: String, element: Int, index: Int?) async {
        guard let api else { return }
        struct Body: Encodable { var element: Int; var index: Int? }
        _ = try? await api.json("POST", "/api/home-widgets/\(id)/press", body: Body(element: element, index: index))
        if let a = HomeWidgetStore.appGroup().widget(id)?.agentId { open(agentId: a) }
    }
}

struct HomeWidgetsView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        Form {
            Section {
                if state.homeWidgets.isEmpty { Text("None yet. Ask a Bot for a widget, with the Home Screen widgets plugin on.").foregroundStyle(.secondary) }
                ForEach(state.homeWidgets) { w in
                    VStack(alignment: .leading) { Text(w.title); Text("\(w.elements.count) elements").font(.caption).foregroundStyle(.secondary) }
                }
            } header: { Text("Widgets") }
            Section {
                Text("1. Long-press the Home Screen and tap Add.\n2. Add Custom Widget from Tabs.\n3. Press and hold it, tap Edit Widget and pick a widget by title.")
            } header: { Text("Add one") } footer: { Text("Preview, unverified. iOS does not let an app place widgets, and widgets need a signed build with an App Group. Tapping a widget opens the chat that made it.") }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Home Screen widgets").navigationBarTitleDisplayMode(.inline)
        .task { await state.syncHomeWidgets() }
    }
}
