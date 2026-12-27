import BoathouseKit
import SwiftUI

/// Settings as a grouped list: this phone, the usage card, the app-wide places (only from Home), then the desktop's pages.
/// Pages the phone has a screen for open it; the rest say so and point at the Mac. The page list is `SettingsIA` in BoathouseKit.
struct SettingsPagesView: View {
    @Environment(AppState.self) private var state
    @AppStorage("devMode") private var devMode = false
    /// Leaves the sheet for a full screen; nil when Settings is itself a pushed screen.
    private let open: ((NavDestination) -> Void)?

    init(open: ((NavDestination) -> Void)? = nil) { self.open = open }

    var body: some View {
        List {
            Section {
                NavigationLink { ThisPhoneSettingsView() } label: { phoneRow }
            }.listRowBackground(Theme.surface)
            Section {
                NavigationLink { UsageSettingsView() } label: { UsageCard() }
            }.listRowBackground(Theme.surface)
            if let open { work(open).listRowBackground(Theme.surface) }
            ForEach(Array(SettingsIA.groups(devMode: devMode).enumerated()), id: \.offset) { _, group in
                Section {
                    ForEach(group, id: \.id) { row($0) }
                }.listRowBackground(Theme.surface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Settings").navigationBarTitleDisplayMode(.large)
    }

    /// The first row: this phone (name, Face ID, backend, devices), with the connection state.
    private var phoneRow: some View {
        HStack(spacing: Metrics.inner) {
            Text(state.ownerInitials).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                .frame(width: Metrics.tap, height: Metrics.tap).background(Theme.surface2, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text("This phone").font(.body).foregroundStyle(Theme.text)
                Text(state.banner.message ?? (state.isOwner ? "Connected · full control" : "Connected · limited access")).font(.footnote).foregroundStyle(Theme.text3)
            }
        }
    }

    private func work(_ open: @escaping (NavDestination) -> Void) -> some View {
        Section("Work") {
            place("Library", "books.vertical") { open(.library) }
            place("Coding", "chevron.left.forwardslash.chevron.right") { open(.coding(nil)) }
            place("Crews", "person.3") { open(.crews) }
            place("Apps", "square.grid.2x2") { open(.apps) }
        }
    }

    private func place(_ title: String, _ symbol: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Label(title, systemImage: symbol).foregroundStyle(Theme.text) }
    }

    private func row(_ e: SettingsIA.Entry) -> some View {
        NavigationLink { page(e.id, e.title) } label: { Label(e.title, systemImage: e.symbol).foregroundStyle(Theme.text) }
            .badge(e.id == "safety" ? state.approvalBadge : 0)
    }

    @ViewBuilder private func page(_ id: String, _ title: String) -> some View {
        switch id {
        case "general": GeneralSettingsView()
        case "backends": ServersView()
        case "bots": BotsSettingsView()
        case "memory": MemoryFilesSettingsView()
        case "connections": ConnectionsSettingsView()
        case "safety": AutonomySettingsView()
        case "models": ModelsSettingsView()
        case "shortcuts": ShortcutsSettingsView()
        case "advanced": AdvancedSettingsView()
        case "advanced/tuning": TuningSettingsView()
        case "advanced/engines": PluginsSettingsView()
        case "advanced/server": ServerSettingsView()
        default: PlaceholderView(title: title)
        }
    }
}

/// Every Bot, opening its editor (the desktop Bots page).
struct BotsSettingsView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        List(state.agents.filter { $0.kind == "bot" }) { b in
            NavigationLink(value: NavDestination.botEditor(b.id)) {
                HStack(spacing: 12) { BotCrewmate(agent: b, size: 32, still: true); Text(b.name) }
            }
        }
        .parityChrome("Bots")
    }
}

/// Per-Bot files and memory (what the Bot remembers and has in context).
struct MemoryFilesSettingsView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        List {
            ForEach(state.agents.filter { $0.kind == "bot" }) { b in
                Section {
                    NavigationLink(value: NavDestination.files(b.id)) { Label("Files", systemImage: "doc") }
                    NavigationLink(value: NavDestination.context(b.id)) { Label("Context", systemImage: "square.stack.3d.up") }
                } header: { HStack(spacing: 6) { BotCrewmate(agent: b, size: 20, still: true); Text(b.name) } }
            }
        }
        .parityChrome("Memory & files")
    }
}

/// Plugins and the signed-in browser logins.
struct ConnectionsSettingsView: View {
    var body: some View {
        List {
            NavigationLink("Plugins") { PluginsSettingsView() }
            NavigationLink("Logins") { LoginsSettingsView() }
        }
        .parityChrome("Connections")
    }
}

/// This week's spend and who spent it, from `/api/usage/range` (the mockup's top card). Opens the Usage page.
struct UsageCard: View {
    @Environment(AppState.self) private var state
    @State private var usage: UsageRangeResponse?

    var body: some View {
        let bots = (usage?.bots ?? []).filter { $0.usd > 0 }.sorted { $0.usd > $1.usd }
        let sum = max(bots.reduce(0) { $0 + $1.usd }, 0.0001)
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("THIS WEEK").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
                Text(usage.map { Self.money($0.total) } ?? "–").font(.system(.largeTitle, design: .rounded, weight: .bold)).foregroundStyle(Theme.text)
            }
            if !bots.isEmpty {
                GeometryReader { g in
                    HStack(spacing: 2) {
                        ForEach(bots, id: \.id) { b in Capsule().fill(color(b.id)).frame(width: max(4, (g.size.width - CGFloat(bots.count - 1) * 2) * b.usd / sum)) }
                    }
                }
                .frame(height: 10).clipShape(Capsule())
                FlowRow(spacing: 14) {
                    ForEach(bots, id: \.id) { b in
                        HStack(spacing: 6) {
                            Circle().fill(color(b.id)).frame(width: 8, height: 8)
                            Text("\(state.name(of: b.id)) \(Self.money(b.usd))").font(.caption).foregroundStyle(Theme.text3)
                        }
                    }
                }
            } else if usage != nil { Text("No spend yet this week.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .padding(.vertical, Metrics.tight).frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Open usage")
        .task { usage = try? await state.api?.usageRange("7d") }
    }

    private func color(_ id: String) -> Color { id.isEmpty ? Theme.text3 : Color(mateOf: state.agent(id)) }
    static func money(_ v: Double) -> String { v < 10 ? String(format: "$%.2f", v) : String(format: "$%.0f", v) }
}

/// Wraps its children onto new lines (the legend under the usage bar).
struct FlowRow: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { layout(proposal.width ?? 300, subviews).size }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let l = layout(bounds.width, subviews)
        for (i, p) in l.points.enumerated() { subviews[i].place(at: CGPoint(x: bounds.minX + p.x, y: bounds.minY + p.y), proposal: .unspecified) }
    }
    private func layout(_ width: CGFloat, _ subviews: Subviews) -> (size: CGSize, points: [CGPoint]) {
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, maxX: CGFloat = 0
        var pts: [CGPoint] = []
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0, x + s.width > width { x = 0; y += rowH + 6; rowH = 0 }
            pts.append(CGPoint(x: x, y: y)); x += s.width + spacing; rowH = max(rowH, s.height); maxX = max(maxX, x - spacing)
        }
        return (CGSize(width: maxX, height: y + rowH), pts)
    }
}

/// The Usage page: a period picker, the total against the one before, and spend by Bot.
struct UsageSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var range = "7d"
    @State private var usage: UsageRangeResponse?
    @State private var error: String?
    private static let ranges = [("today", "Today"), ("7d", "7 days"), ("30d", "30 days"), ("month", "This month")]

    var body: some View {
        List {
            Section { Picker("Period", selection: $range) { ForEach(Self.ranges, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented) }
            if let u = usage {
                Section {
                    LabeledContent("Spend", value: UsageCard.money(u.total))
                    LabeledContent("Before that", value: UsageCard.money(u.prevTotal))
                    LabeledContent("Calls", value: "\(u.calls)")
                }
                Section("By Bot") {
                    ForEach(u.bots.sorted { $0.usd > $1.usd }, id: \.id) { b in
                        HStack { Text(b.id.isEmpty ? "No Bot" : state.name(of: b.id)); Spacer(); Text(UsageCard.money(b.usd)).foregroundStyle(Theme.text3).monospacedDigit() }
                    }
                }
                if u.unpriced == true { Section { Text("Some calls have no known price, so they show as $0.").font(.footnote).foregroundStyle(Theme.text3) } }
            } else { LoadNote(error: error, empty: nil, retry: { Task { await load() } }, loading: true).listRowBackground(Color.clear) }
        }
        .parityChrome("Usage")
        .task(id: range) { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        do { usage = try await state.api?.usageRange(range); error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}

struct GeneralSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var notify = false
    @State private var zone = ""
    @State private var showNewBot = false
    @AppStorage("devMode") private var devMode = false
    @State private var runOn = RunOnChoice.auto
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        Form {
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            AppearanceSection()
            Section {
                Toggle("Notifications", isOn: $notify)
            }
            Section {
                Picker("Timezone", selection: $zone) {
                    Text("Auto (\(state.serverName.isEmpty ? "the server" : state.serverName))").tag("")
                    ForEach(SettingChoices.timezones(), id: \.self) { Text($0.replacingOccurrences(of: "_", with: " ")).tag($0) }
                }
            } header: { Text("Time and work") }
            Section {
                Button { showNewBot = true } label: { Label("New Bot", systemImage: "person.crop.circle.badge.plus") }
            } header: { Text("Bots") }
            Section {
                Toggle("Dev mode", isOn: $devMode)
            } header: { Text("Dev mode") } footer: { Text("Shows the Tuning, Engines and Server pages in Settings.") }
            Section {
                Picker("Run work on", selection: $runOn) { ForEach(RunOnChoice.allCases) { Text($0.label(server: state.serverName)).tag($0) } }
            } footer: { Text("Where Bots run commands and files by default. A Bot can choose its own in its editor.") }
            .disabled(!loaded || !state.canWrite || state.limited)
            if state.limited { Section { LimitedNote(what: "change where Bots run commands and files") } }
            if !state.canWrite { Text("Changes are off while you are offline.").font(.footnote).foregroundStyle(Theme.warn) }
        }
        .parityChrome("General")
        .sheet(isPresented: $showNewBot) { NewBotSheet() }
        .task { await load() }
        .onChange(of: runOn) { _, v in
            guard loaded else { return }
            Task { do { _ = try await state.api?.patchSettings(["runOn": v.settingValue]) } catch { state.fail(error, doing: "change this setting") } }
        }
        .onChange(of: zone) { _, v in
            guard loaded else { return }
            Task { await state.attempt { _ = try await state.api?.patchSettings(["timezone": .string(v)]) } }
        }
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
            zone = s["timezone"]?.stringValue ?? ""
            runOn = RunOnChoice(stored: s["runOn"]?.stringValue)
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
                        Toggle(r.name, isOn: Binding(get: { r.enabledGlobally ?? true }, set: { v in set(r, v) })).labelsHidden().disabled(!state.canWrite || state.limited)
                    }
                }
            }
            if state.limited { Section { LimitedNote(what: "turn plugins on or off") } }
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
    @State private var reading: PendingApproval?
    @State private var domains: [String] = []
    @State private var draft = ""
    @State private var level = "high"
    @State private var loaded = false
    @State private var error: String?
    @State private var confirmAct = false

    var body: some View {
        Form {
            if error != nil { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            if state.limited { Section { LimitedNote(what: "change what Bots may do without asking") } }
            Section {
                Picker("Autonomy level", selection: Binding(get: { level }, set: setLevel)) {
                    if level == "custom" { Text("Custom").tag("custom") }
                    ForEach(AutonomyModel.levels, id: \.id) { Text($0.label).tag($0.id) }
                }
            } header: { Text("Autonomy") } footer: {
                Text(level == "custom" ? "Some switches are set by hand on your Mac. Pick a level to reset them." : AutonomyModel.levels.first { $0.id == level }?.desc ?? "")
            }.disabled(state.limited)

            Section {
                if waiting.isEmpty { Text("Nothing is waiting.").foregroundStyle(Theme.text3) }
                ForEach(waiting) { r in
                    VStack(alignment: .leading, spacing: 8) {
                        Text("\(state.name(of: r.botId)): \(r.title)").font(.subheadline.weight(.medium))
                        Text(r.summary).font(.footnote).foregroundStyle(Theme.text3).lineLimit(2)
                        // Non-inline cards (Touch ID, vault) are answered in chat or on the Mac.
                        if r.inline {
                            HStack {
                                // The sheet shows the exact command, then Approve.
                                if r.canApprove { Button("Approve") { reading = r }.buttonStyle(.borderedProminent).accessibilityHint("Opens the whole request first") }
                                else { Text(ApprovalDetail.cutNote).font(.caption).foregroundStyle(Theme.text3) }
                                Button("Deny") { answer(r, .deny) }.buttonStyle(.bordered)
                            }.controlSize(.large)
                        } else { Text("Open this in its chat or on your Mac.").font(.caption).foregroundStyle(Theme.text3) }
                    }
                }
                if !waiting.isEmpty { Button("Deny all", role: .destructive) { act { try await state.api?.denyAllApprovals() } } }
            } header: { Text("Needs you") } footer: { Text("Requests the Bots are waiting on.") }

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
                .disabled(state.limited)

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
                .disabled(state.limited)
        }
        .disabled(!loaded && error == nil || !state.canWrite)
        .parityChrome("Safety")
        .confirmationDialog("Act on its own?", isPresented: $confirmAct, titleVisibility: .visible) {
            Button("Turn on", role: .destructive) { applyLevel("high") }
        } message: { Text(PermissionSteps.actConfirmationCopy) }
        .sheet(item: $reading, onDismiss: { Task { await load() } }) { r in
            ApprovalSheet(approvalId: r.approvalId, agentId: r.botId, fallback: ApprovalBody(r), sensitive: ApprovalSensitivity.isSensitive(r))
        }
        .task { await load() }
    }

    private func add() {
        let next = AutonomyModel.adding(draft, to: domains)
        draft = ""
        if next != domains { saveDomains(next) }
    }

    private func setLevel(_ l: String) {
        let next = PermissionSteps.steps.first { $0.autonomy == l }?.id ?? "act"
        let current = PermissionSteps.steps.first { $0.autonomy == level }?.id ?? "act"
        if PermissionSteps.needsActConfirmation(from: current, to: next) { confirmAct = true; return }
        applyLevel(l)
    }

    private func applyLevel(_ l: String) {
        let old = level
        level = l
        Task { if await state.attempt({ _ = try await state.api?.patchSettings(AutonomyModel.levelPatch(l)) }) == false { level = old } }
    }

    private func saveDomains(_ list: [String]) {
        act { _ = try await state.api?.patchSettings(["trustedDomains": .array(list.map { .string($0) })]); domains = list }
    }

    private func answer(_ r: PendingApproval, _ res: ApprovalResolution) {
        guard let h = r.actionHash else { state.toast = "Can't approve this here. Open it in its chat or on your Mac."; return }
        if res != .deny && !r.canApprove { state.toast = ApprovalDetail.cutNote; return }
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

/// Logins: what each Bot is signed in on (desktop Settings > General > Logins). Revoke here; Import asks Chrome on the Mac.
struct LoginsSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var rows: [ChromeLogin] = []
    @State private var loaded = false
    @State private var error: String?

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
                            Button("Revoke", role: .destructive) { revoke(l) }.buttonStyle(.borderless)
                        }
                    }
                }
            }
            Section { Text("Only cookies are copied. Cookie values are never shown on the phone or sent to the AI model. Revoke removes them from the Bot's computer. Import Chrome logins on your Mac.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .disabled(!state.canWrite && loaded)
        .parityChrome("Logins")
        .refreshable { await load() }
        .task { await load() }
    }


    private func revoke(_ l: ChromeLogin) {
        Task { if await state.attempt({ try await state.api?.revokeChromeLogin(l.id) }) { await load() } }
    }

    private func load() async {
        do { rows = try await state.api?.chromeLogins() ?? []; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}

