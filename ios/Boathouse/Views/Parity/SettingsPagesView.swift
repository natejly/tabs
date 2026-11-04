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
                    case .logins: LoginsSettingsView()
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
            Task { await state.attempt { _ = try await state.api?.patchSettings(["budget": .object(["ntfy": .bool(v)])]) } } // only the changed key: the server merges budget
        }
    }

    private func load() async {
        do {
            guard let s = try await state.api?.settings() else { error = "Not connected."; return }
            error = nil
            notify = s["budget"]?["ntfy"]?.boolValue ?? false
            loaded = true
        } catch { self.error = Visibility.errorText(error.localizedDescription) }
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
                        if let d = r.defaultOn { Text(d ? "Default on" : "Off by default").font(.caption).foregroundStyle(Theme.text3) }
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
    @State private var level = "high"
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        Form {
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            Section {
                Picker("Autonomy level", selection: Binding(get: { level }, set: setLevel)) {
                    if level == "custom" { Text("Custom").tag("custom") }
                    ForEach(AutonomyModel.levels, id: \.id) { Text($0.label).tag($0.id) }
                }
            } header: { Text("Autonomy") } footer: {
                Text(level == "custom" ? "Some switches are set by hand on your Mac. Pick a level to reset them." : AutonomyModel.levels.first { $0.id == level }?.desc ?? "")
            }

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
            } header: { Text("Needs your OK") } footer: { Text("Requests the Bots are waiting on.") }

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

    private func setLevel(_ l: String) {
        let old = level
        level = l
        Task { if await state.attempt({ _ = try await state.api?.patchSettings(AutonomyModel.levelPatch(l)) }) == false { level = old } }
    }

    private func saveDomains(_ list: [String]) {
        act { _ = try await state.api?.patchSettings(["trustedDomains": .array(list.map { .string($0) })]); domains = list }
    }

    private func answer(_ r: PendingApproval, _ res: ApprovalResolution) {
        guard let h = r.actionHash else { state.toast = "Can't approve this here. Open it in its chat or on your Mac."; return }
        act { try await state.api?.resolveApproval(r.approvalId, res, actionHash: h) }
    }

    private func act(_ f: @escaping () async throws -> Void) {
        Task { _ = await state.attempt(f); await load() }
    }

    private func load() async {
        do {
            guard let api = state.api else { error = "Not connected."; return }
            waiting = try await api.pendingApprovals()
            let st = try await api.settings()
            level = AutonomyModel.shown(st)
            if case .array(let l)? = st["trustedDomains"] { domains = l.compactMap { if case .string(let s) = $0 { return s } else { return nil } } }
            error = nil; loaded = true
        } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}

/// Logins: what each Bot is signed in on (desktop Settings > Computer > Logins). Revoke here; Import asks Chrome on the Mac.
struct LoginsSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var rows: [ChromeLogin] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var importing = false

    var body: some View {
        List {
            if rows.isEmpty { LoadNote(error: error, empty: loaded ? "No logins yet" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(LoginsModel.groups(rows), id: \.agentId) { g in
                Section(g.agentName) {
                    ForEach(g.rows) { l in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(l.site).font(.subheadline.weight(.medium))
                                Text(LoginsModel.line(l, now: Date().timeIntervalSince1970 * 1000)).font(.caption).foregroundStyle(Theme.text3)
                            }
                            Spacer()
                            if LoginsModel.needsRenew(l) { Button("Renew") { renew = l; importing = true }.buttonStyle(.bordered) }
                            Button("Revoke", role: .destructive) { revoke(l) }.buttonStyle(.borderless)
                        }
                    }
                }
            }
            Section { Text("Only cookies are copied. Cookie values are never shown on the phone or sent to the AI model. Revoke removes them from the Bot's computer.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .disabled(!state.canWrite && loaded)
        .parityChrome("Logins")
        .toolbar { ToolbarItem(placement: .primaryAction) { Button("Import") { renew = nil; importing = true }.disabled(!state.canWrite) } }
        .refreshable { await load() }
        .task { await load() }
        .sheet(isPresented: $importing, onDismiss: { Task { await load() } }) { LoginsImportSheet(botId: renew?.agentId, site: renew?.site) }
    }

    @State private var renew: ChromeLogin?

    private func revoke(_ l: ChromeLogin) {
        Task { if await state.attempt({ try await state.api?.revokeChromeLogin(l.id) }) { await load() } }
    }

    private func load() async {
        do { rows = try await state.api?.chromeLogins() ?? []; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}

/// Import from Chrome on the Mac. The Keychain prompt shows on the Mac, so the phone only waits: "Approve on your Mac".
struct LoginsImportSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State var botId: String?
    var site: String?
    @State private var origins: [ChromeOrigin] = []
    @State private var chosen: Set<String> = []
    @State private var typed: [String: String] = [:]
    @State private var expiry = ChromeExpiry.default
    @State private var running = false
    @State private var lines: [String]?
    @State private var error: String?

    init(botId: String?, site: String?) { _botId = State(initialValue: botId); self.site = site }

    var body: some View {
        NavigationStack {
            Form {
                if let lines {
                    Section { ForEach(lines.isEmpty ? ["Nothing was copied."] : lines, id: \.self) { Text($0) } }
                } else {
                    if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
                    Section("Bot") {
                        Picker("Bot", selection: Binding(get: { botId ?? "" }, set: { botId = $0 })) {
                            ForEach(state.agents.filter { $0.kind == nil || $0.kind == "bot" }) { Text($0.name).tag($0.id) }
                        }
                    }
                    Section {
                        ForEach(origins) { o in
                            Toggle(isOn: Binding(get: { chosen.contains(o.site) }, set: { on in if on { chosen.insert(o.site) } else { chosen.remove(o.site) } })) {
                                VStack(alignment: .leading) { Text(o.site); Text("\(o.cookies) cookie\(o.cookies == 1 ? "" : "s")").font(.caption).foregroundStyle(Theme.text3) }
                            }
                        }
                    } header: { Text("Sites in Chrome") } footer: { Text(LoginsModel.keychainNote) }
                    ForEach(LoginsModel.sensitiveChosen(Array(chosen)).sorted(), id: \.self) { s in
                        Section {
                            TextField("Type \(s) to allow it", text: Binding(get: { typed[s] ?? "" }, set: { typed[s] = $0 })).textInputAutocapitalization(.never).autocorrectionDisabled()
                        } footer: { Text(LoginsModel.sensitiveNote) }
                    }
                    Section("How long") {
                        Picker("How long", selection: $expiry) { ForEach(ChromeExpiry.allCases) { Text($0.title).tag($0) } }
                    }
                    Section {
                        Button(LoginsModel.importLabel(chosen.count, waiting: running)) { go() }
                            .disabled(running || (botId ?? "").isEmpty || !LoginsModel.canImport(chosen: Array(chosen), typed: typed))
                    }
                }
            }
            .navigationTitle("Import from Chrome")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(lines == nil ? "Cancel" : "Done") { dismiss() } } }
            .task { if botId == nil { botId = state.agents.first(where: { $0.kind == nil || $0.kind == "bot" })?.id }; if let site { chosen = [site] }; await load() }
        }
    }

    private func load() async {
        do { origins = try await state.api?.chromeOrigins().origins ?? []; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }

    private func go() {
        guard let id = botId else { return }
        running = true
        Task {
            _ = await state.attempt { lines = LoginsModel.resultLines(try await state.api!.chromeImport(agentId: id, sites: Array(chosen).sorted(), expiry: expiry)) }
            running = false
        }
    }
}
