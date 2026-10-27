import BoathouseKit
import SwiftUI

/// The server's Settings pages that exist with Dev mode off: General and Plugins. The page list lives in BoathouseKit.
struct SettingsPagesView: View {
    var body: some View {
        List {
            ForEach(SettingsPage.allCases) { p in
                NavigationLink(p.title) {
                    switch p {
                    case .general: GeneralSettingsView()
                    case .autonomy: AutonomySettingsView()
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
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            Section {
                Toggle("Notifications", isOn: $notify)
            }
            .disabled(!loaded || !state.canWrite)
            if !state.canWrite { Text("Changes are off while you are offline.").font(.footnote).foregroundStyle(Theme.warn) }
        }
        .parityChrome("General")
        .task { await load() }
        .onChange(of: notify) { _, v in
            guard loaded else { return }
            budget["ntfy"] = .bool(v)
            let b = budget
            Task { await state.attempt { _ = try await state.api?.patchSettings(["budget": .object(b)]) } }
        }
    }

    private func load() async {
        do {
            guard let s = try await state.api?.settings() else { error = "Not connected."; return }
            error = nil
            if case .object(let b)? = s["budget"] { budget = b }
            notify = budget["ntfy"]?.boolValue ?? false
            loaded = true
        } catch { self.error = error.localizedDescription }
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
                    Text(r.name).font(.subheadline.weight(.medium))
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
        do { rows = try await state.api?.managedPlugins() ?? []; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}

/// Permissions: what the Bots are waiting on, tools they may always use, and the trusted-sites list (desktop Settings > Autonomy).
struct AutonomySettingsView: View {
    @Environment(AppState.self) private var state
    @State private var waiting: [PendingApproval] = []
    @State private var domains: [String] = []
    @State private var draft = ""
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        Form {
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            Section {
                if waiting.isEmpty { Text("Nothing is waiting.").foregroundStyle(Theme.text3) }
                ForEach(waiting) { r in
                    VStack(alignment: .leading, spacing: 8) {
                        Text("\(state.name(of: r.botId)): \(r.title)").font(.subheadline.weight(.medium))
                        Text(r.summary).font(.footnote).foregroundStyle(Theme.text3).lineLimit(2)
                        // Non-inline cards (Touch ID, vault) are answered in chat or on the Mac.
                        if r.inline {
                            HStack {
                                Button("Approve") { answer(r, .allowOnce) }.buttonStyle(.borderedProminent)
                                Button("Deny") { answer(r, .deny) }.buttonStyle(.bordered)
                            }
                        } else { Text("Open this in its chat or on your Mac.").font(.caption).foregroundStyle(Theme.text3) }
                    }
                }
                if !waiting.isEmpty { Button("Deny all", role: .destructive) { act { try await state.api?.denyAllApprovals() } } }
            } header: { Text("Waiting for you") } footer: { Text("Requests the Bots are waiting on.") }

            Section {
                let rows = state.agents.flatMap { a in (a.allowTools ?? []).map { (a, $0) } }
                if rows.isEmpty { Text("None yet.").foregroundStyle(Theme.text3) }
                ForEach(rows, id: \.1.self) { a, tool in
                    HStack {
                        Text("\(a.name): \(tool)").font(.subheadline)
                        Spacer()
                        Button("Remove", role: .destructive) {
                            act { if let u = try await state.api?.updateAgent(a.id, AgentPatch(allowTools: (a.allowTools ?? []).filter { $0 != tool })) { state.applyAgent(u) } }
                        }.buttonStyle(.borderless)
                    }
                }
            } header: { Text("Standing permissions") } footer: { Text("Tools a Bot may use without asking. Sends and other forced requests still ask.") }

            Section {
                ForEach(domains, id: \.self) { d in
                    HStack {
                        Text(d)
                        Spacer()
                        Button("Remove", role: .destructive) { saveDomains(domains.filter { $0 != d }) }.buttonStyle(.borderless)
                    }
                }
                HStack {
                    TextField("github.com or *.example.org", text: $draft).textInputAutocapitalization(.never).autocorrectionDisabled().onSubmit(add)
                    Button("Add", action: add).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            } header: { Text("Trusted domains") } footer: { Text("Web fetch, search and Chrome skip approval on these sites, even after reading untrusted content.") }
        }
        .disabled(!loaded && error == nil || !state.canWrite)
        .parityChrome("Permissions")
        .task { await load() }
    }

    private func add() {
        let next = AutonomyModel.adding(draft, to: domains)
        draft = ""
        if next != domains { saveDomains(next) }
    }

    private func saveDomains(_ list: [String]) {
        act { _ = try await state.api?.patchSettings(["trustedDomains": .array(list.map { .string($0) })]); domains = list }
    }

    private func answer(_ r: PendingApproval, _ res: ApprovalResolution) {
        act { try await state.api?.resolveApproval(r.approvalId, res) }
    }

    private func act(_ f: @escaping () async throws -> Void) {
        Task { _ = await state.attempt(f); await load() }
    }

    private func load() async {
        do {
            guard let api = state.api else { error = "Not connected."; return }
            waiting = try await api.pendingApprovals()
            if case .array(let l)? = try await api.settings()["trustedDomains"] { domains = l.compactMap { if case .string(let s) = $0 { return s } else { return nil } } }
            error = nil; loaded = true
        } catch { self.error = error.localizedDescription }
    }
}
