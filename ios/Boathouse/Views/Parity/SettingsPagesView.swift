import BoathouseKit
import SwiftUI

/// Settings, regrouped to the desktop's eight pages (iOS-Settings mockup): a usage card on top, then two inset groups with icons.
/// Pages the phone has a screen for open it; the rest say so and point at the Mac. The page list is `SettingsIA` in BoathouseKit.
struct SettingsPagesView: View {
    @Environment(AppState.self) private var state

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                NavigationLink { UsageSettingsView() } label: { UsageCard() }.buttonStyle(.plain)
                ForEach(Array(SettingsIA.groups.enumerated()), id: \.offset) { _, group in
                    VStack(spacing: 0) {
                        ForEach(Array(group.enumerated()), id: \.element.id) { i, e in
                            NavigationLink { page(e.id, e.title) } label: { row(e) }.buttonStyle(.plain)
                            if i < group.count - 1 { Divider().overlay(Theme.border).padding(.leading, 56) }
                        }
                    }
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
                    .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.border, lineWidth: 1))
                }
                Text("Models, voices and shortcuts are set up on your Mac.").font(.footnote).foregroundStyle(Theme.text3)
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
        }
        .background(Theme.page)
        .navigationTitle("Settings").navigationBarTitleDisplayMode(.large)
    }

    private func row(_ e: SettingsIA.Entry) -> some View {
        HStack(spacing: 12) {
            Image(systemName: e.symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.onMate)
                .frame(width: 30, height: 30).background(Bean.color(e.tint), in: RoundedRectangle(cornerRadius: 8))
            Text(e.title).font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if e.id == "privacy", state.approvalBadge > 0 {
                Text("\(state.approvalBadge)").font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.onMate)
                    .padding(.horizontal, 6).frame(minWidth: 20, minHeight: 20).background(Bean.color(e.tint), in: Capsule())
            } else if let n = detail(e.id) { Text(n).font(.system(size: 14)).foregroundStyle(Theme.text3) }
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.text3)
        }
        .padding(.horizontal, 14).frame(minHeight: 52).contentShape(Rectangle())
    }

    private func detail(_ id: String) -> String? {
        id == "bots" ? "\(state.agents.filter { $0.kind == "bot" }.count)" : nil
    }

    @ViewBuilder private func page(_ id: String, _ title: String) -> some View {
        switch id {
        case "general": GeneralSettingsView()
        case "bots": BotsSettingsView()
        case "voice": Form { VoiceSettingsSection() }.parityChrome(title)
        case "memory": MemoryFilesSettingsView()
        case "connections": ConnectionsSettingsView()
        case "privacy": AutonomySettingsView()
        case "usage": UsageSettingsView()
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
                Text("THIS WEEK").font(.system(size: 11, weight: .semibold)).tracking(1.3).foregroundStyle(Theme.text3)
                Text(usage.map { Self.money($0.total) } ?? "–").font(.system(size: 32, weight: .bold, design: .rounded)).foregroundStyle(Theme.text)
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
                            Text("\(state.name(of: b.id)) \(Self.money(b.usd))").font(.system(size: 12)).foregroundStyle(Theme.text3)
                        }
                    }
                }
            } else if usage != nil { Text("No spend yet this week.").font(.system(size: 13)).foregroundStyle(Theme.text3) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.border, lineWidth: 1))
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
    @State private var confirmAct = false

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
        .confirmationDialog("Act on its own?", isPresented: $confirmAct, titleVisibility: .visible) {
            Button("Turn on", role: .destructive) { applyLevel("high") }
        } message: { Text(PermissionSteps.actConfirmationCopy) }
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
