import BoathouseKit
import SwiftUI

/// The server's Settings pages that exist with Tweaker mode off: General and Plugins. The page list lives in BoathouseKit.
struct SettingsPagesView: View {
    var body: some View {
        List {
            ForEach(SettingsPage.allCases) { p in
                NavigationLink(p.title) {
                    switch p {
                    case .general: GeneralSettingsView()
                    case .plugins: PluginsSettingsView()
                    }
                }
            }
            Section { Text("The rest of Settings is on your Mac.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .parityChrome("Settings")
    }
}

struct GeneralSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var notify = false
    @State private var budget: [String: JSONValue] = [:]
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        Form {
            if let error { Text(Visibility.surfaceError(error)).foregroundStyle(Theme.bad).font(.footnote) }
            Section {
                Toggle("Notifications", isOn: $notify)
            } footer: { Text("A ping on your phone when something needs you.") }
            if !state.canWrite { Text("Changes are off while you are offline.").font(.footnote).foregroundStyle(Theme.warn) }
        }
        .parityChrome("General")
        .disabled(!loaded || !state.canWrite)
        .task {
            guard let s = try? await state.api?.settings() else { error = "Could not load settings."; return }
            if case .object(let b)? = s["budget"] { budget = b }
            notify = budget["ntfy"]?.boolValue ?? false
            loaded = true
        }
        .onChange(of: notify) { _, v in
            guard loaded else { return }
            budget["ntfy"] = .bool(v)
            let b = budget
            Task { await state.attempt { _ = try await state.api?.patchSettings(["budget": .object(b)]) } }
        }
    }
}

struct PluginsSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var rows: [AppRow] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            if rows.isEmpty { LoadNote(error: error, empty: loaded ? "No plugins" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(rows.filter(\.plainPlugin)) { r in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.name).font(.subheadline.weight(.medium))
                        Text(r.description ?? "").font(.caption).foregroundStyle(Theme.text3).lineLimit(2)
                    }
                    Spacer()
                    if r.alwaysOn == true { Text("Always on").font(.caption).foregroundStyle(Theme.text3) }
                    else {
                        Toggle(r.name, isOn: Binding(get: { r.enabledGlobally ?? true }, set: { v in set(r, v) })).labelsHidden().disabled(!state.canWrite)
                    }
                }
            }
            Section { Text("Install, update and remove plugins on your Mac. Per-Bot use is set in Apps.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .parityChrome("Plugins")
        .refreshable { await load() }
        .task { await load() }
    }

    private func set(_ r: AppRow, _ on: Bool) {
        Task {
            if await state.attempt({ try await state.api?.setPluginEnabled(r.id, enabled: on) }) { await load() }
        }
    }

    private func load() async {
        do { rows = try await state.api?.managedPlugins() ?? []; error = nil } catch { self.error = error.localizedDescription }
        loaded = true
    }
}
