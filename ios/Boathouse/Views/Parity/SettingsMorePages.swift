import BoathouseKit
import SwiftUI

/// The desktop Settings pages the phone did not have: Models, Shortcuts, Advanced and the Dev-mode Tuning and Server pages.
/// Known value sets are pickers (models, effort, styles, persistence); numbers are steppers. Each write sends only the changed key.

private func writeSetting(_ state: AppState, _ changes: [String: JSONValue]) {
    Task { await state.attempt { _ = try await state.api?.patchSettings(changes) } }
}

struct ModelsSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var settings: JSONValue?
    @State private var groups: [ModelPick.Group] = []
    @State private var providers: [JSONValue] = []
    @State private var error: String?

    private var main: String { ModelPick.full(settings?["model"]?.stringValue ?? "") }
    private var background: String { settings?["reviewerModel"]?.stringValue ?? "" }
    private var options: [ModelPick.Option] { groups.flatMap(\.options) }

    var body: some View {
        Form {
            if state.limited { Section { LimitedNote(what: "change the background model") } }
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            Section {
                Picker("Main model", selection: Binding(get: { main }, set: { v in settings = merged("model", .string(v)); writeSetting(state, ["model": .string(v)]) })) {
                    if !main.isEmpty, !options.contains(where: { $0.id == main }) { Text(ModelPick.name(main, groups: groups)).tag(main) }
                    ForEach(groups) { g in Section(g.label) { ForEach(g.options) { Text($0.label).tag($0.id) } } }
                }
                Picker("Background model", selection: Binding(get: { background }, set: { v in settings = merged("reviewerModel", .string(v)); writeSetting(state, ["reviewerModel": .string(v)]) })) {
                    if !background.isEmpty, !options.contains(where: { $0.id == background }) { Text(ModelPick.name(background, groups: groups)).tag(background) }
                    ForEach(groups) { g in Section(g.label) { ForEach(g.options) { Text($0.label).tag($0.id) } } }
                }.disabled(state.limited)
            } header: { Text("Defaults") } footer: { Text("The main model is used by every Bot without its own. The background model does small jobs: titles, safety checks and the status line.") }
            .disabled(!state.canWrite || settings == nil)

            Section {
                if providers.isEmpty { Text("No providers yet.").foregroundStyle(Theme.text3) }
                ForEach(Array(providers.enumerated()), id: \.offset) { _, p in
                    HStack {
                        Text(p["label"]?.stringValue ?? p["name"]?.stringValue ?? p["id"]?.stringValue ?? "Provider")
                        Spacer()
                        Pill(text: p["connected"]?.boolValue == true ? "Connected" : "Not connected", tone: p["connected"]?.boolValue == true ? .ok : .plain)
                    }
                }
            } header: { Text("Connected") } footer: { Text("Sign in to a plan or add a key on your Mac.") }

            Section {
                NavigationLink { UsageSettingsView() } label: { Label("Usage", systemImage: "chart.bar") }
            }
        }
        .parityChrome("Models")
        .task { await load() }
    }

    private func merged(_ k: String, _ v: JSONValue) -> JSONValue {
        guard case .object(var o)? = settings else { return .object([k: v]) }
        o[k] = v; return .object(o)
    }

    private func load() async {
        guard let api = state.api else { error = "Not connected."; return }
        do {
            settings = try await api.settings()
            let p = try await api.providers()
            providers = p.arrayValue ?? []
            groups = ModelPick.groups(fromProviders: p, server: state.serverName)
            error = nil
        } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}

struct ShortcutsSettingsView: View {
    var body: some View {
        Form {
            Section {
                Text("The quick-entry shortcut and the keyboard shortcut list are set on the desktop app. On iPad with a keyboard, Return sends a message and Shift+Return starts a new line.")
                    .font(.footnote).foregroundStyle(Theme.text3)
            } header: { Text("Shortcuts") }
            Section("iPad keyboard") {
                LabeledContent("Send", value: "Return")
                LabeledContent("New line", value: "Shift Return")
                LabeledContent("Send (any keyboard)", value: "Command Return")
            }
        }
        .parityChrome("Shortcuts")
    }
}

struct AdvancedSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var effort = "medium"
    @State private var webhooks = true
    @State private var style = "apple-hig"
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        Form {
            if state.limited { Section { LimitedNote(what: "let other apps start routines") } }
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            Section {
                Picker("Thinking effort", selection: $effort) { ForEach(EffortLevel.all, id: \.id) { Text($0.label).tag($0.id) } }
            } header: { Text("Models") } footer: { Text("Higher thinks longer and costs more. A chat can pick its own from the composer.") }
            Section {
                Toggle("Let other apps start routines", isOn: $webhooks).disabled(state.limited)
                Picker("Style of pages a Bot builds", selection: $style) { ForEach(SettingChoices.dashboardStyles, id: \.id) { Text($0.label).tag($0.id) } }
            } header: { Text("Work") } footer: { Text("Another app starts a routine by opening a private link.") }
        }
        .disabled(!loaded || !state.canWrite)
        .parityChrome("Advanced")
        .task { await load() }
        .onChange(of: effort) { _, v in if loaded { writeSetting(state, ["effort": .string(v)]) } }
        .onChange(of: webhooks) { _, v in if loaded { writeSetting(state, ["allowWebhooks": .bool(v)]) } }
        .onChange(of: style) { _, v in if loaded { writeSetting(state, ["dashboardStyle": .string(v)]) } }
    }

    private func load() async {
        do {
            guard let s = try await state.api?.settings() else { error = "Not connected."; return }
            effort = s["effort"]?.stringValue ?? "medium"
            webhooks = s["allowWebhooks"]?.boolValue ?? true
            style = SettingChoices.dashboardStyles.contains { $0.id == s["dashboardStyle"]?.stringValue } ? s["dashboardStyle"]!.stringValue! : "apple-hig"
            error = nil; loaded = true
        } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}

/// Dev mode > Tuning: the agent loop's limits.
struct TuningSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var rounds = 40
    @State private var sub = 20
    @State private var parallel = 3
    @State private var stall = 15
    @State private var persistence = "normal"
    @State private var loaded = false
    @State private var error: String?

    // In parts throughout: as one expression CI's Swift gives up type-checking the page.
    var body: some View {
        saving
            .onChange(of: stall) { _, v in save("jobStallMin", v) }
            .onChange(of: persistence) { (_: String, v: String) in saveValue("persistence", .string(v)) }
    }

    private var saving: some View {
        page
            .onChange(of: rounds) { _, v in save("maxRounds", v) }
            .onChange(of: sub) { _, v in save("subagentMaxRounds", v) }
            .onChange(of: parallel) { _, v in save("subagentMaxConcurrent", v) }
    }

    private var page: some View {
        Form {
            notes
            limits
        }
        .disabled(!loaded || !state.canWrite)
        .parityChrome("Tuning")
        .task { await load() }
    }

    @ViewBuilder private var notes: some View {
        if state.limited { Section { LimitedNote(what: "change the step limits") } }
        if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
    }

    private var limits: some View {
        Section { steppers } header: { Text("Agent loop") } footer: { Text("Steps are model rounds, each of which may call tools. Persistence is how hard a Bot keeps trying other routes before it gives up. A job stall wakes the Bot when a background job's log stops growing.") }
    }

    @ViewBuilder private var steppers: some View {
        Stepper("Max steps per turn: \(rounds)", value: $rounds, in: 1...200).disabled(state.limited)
        Picker("Persistence", selection: $persistence) { ForEach(SettingChoices.persistence, id: \.self) { Text($0.capitalized).tag($0) } }
        Stepper("Max steps per subagent: \(sub)", value: $sub, in: 1...100).disabled(state.limited)
        Stepper("Parallel subagents: \(parallel)", value: $parallel, in: 1...10).disabled(state.limited)
        Stepper("Job stall: \(stall) min", value: $stall, in: 1...240)
    }

    private func save(_ key: String, _ v: Int) { saveValue(key, .number(Double(v))) }
    private func saveValue(_ key: String, _ v: JSONValue) { if loaded { writeSetting(state, ["loop": .object([key: v])]) } }

    private func load() async {
        do {
            guard let s = try await state.api?.settings() else { error = "Not connected."; return }
            let l = s["loop"]
            rounds = Int(l?["maxRounds"]?.numberValue ?? 40); sub = Int(l?["subagentMaxRounds"]?.numberValue ?? 20)
            parallel = Int(l?["subagentMaxConcurrent"]?.numberValue ?? 3); stall = Int(l?["jobStallMin"]?.numberValue ?? 15)
            persistence = l?["persistence"]?.stringValue ?? "normal"
            error = nil
            try? await Task.sleep(for: .milliseconds(100)) // let the onChange calls from the assignments above pass before writes are allowed
            loaded = true
        } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}

/// Dev mode > Server: the loop log and recent errors.
struct ServerSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var lines: [String] = []
    @State private var errors: [RecentError] = []
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        List {
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            Section("Recent errors") {
                if errors.isEmpty { Text(loaded ? "None" : "Loading").foregroundStyle(Theme.text3) }
                ForEach(errors.prefix(20)) { e in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e.msg).font(.footnote).foregroundStyle(Theme.text).lineLimit(4)
                        Text("\(e.scope) · \(e.ts)").font(.caption2).foregroundStyle(Theme.text3)
                    }
                }
            }
            Section("Loop log") {
                Text(lines.isEmpty ? (loaded ? "Empty" : "Loading") : lines.suffix(80).joined(separator: "\n"))
                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.text2).textSelection(.enabled)
            }
        }
        .parityChrome("Server")
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        guard let api = state.api else { error = "Not connected."; return }
        do { lines = try await api.loopLog(); errors = try await api.recentErrors(); error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}

/// Settings > Diagnostics: startup crash and hang reports kept on this phone. Each can be shared with the developer; nothing is sent on its own.
struct DiagnosticsView: View {
    @State private var reports: [URL] = CrashReports.list()
    var body: some View {
        List {
            Section {
                if reports.isEmpty { Text("No crash reports").foregroundStyle(Theme.text3) }
                ForEach(reports, id: \.self) { u in
                    ShareLink(item: u) { Label(CrashReports.title(u), systemImage: "square.and.arrow.up") }
                }
            } footer: { Text("Reports from the last launches that crashed or hung. They stay on this phone until you share one. Unverified: delivered by iOS on a device build only.") }
            if !reports.isEmpty { Section { Button("Clear reports", role: .destructive) { CrashReports.clear(); reports = [] } } }
        }
        .parityChrome("Diagnostics")
    }
}
