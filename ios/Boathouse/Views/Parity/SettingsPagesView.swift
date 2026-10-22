import BoathouseKit
import SwiftUI

/// The server's Settings pages that exist with Tweaker mode off: General, Plugins, Usage, Activity. The page list lives in BoathouseKit.
struct SettingsPagesView: View {
    var body: some View {
        List {
            ForEach(SettingsPage.allCases) { p in
                NavigationLink(p.title) {
                    switch p {
                    case .general: GeneralSettingsView()
                    case .plugins: PluginsSettingsView()
                    case .usage: UsageSettingsView()
                    case .activity: ActivitySettingsView()
                    }
                }
            }
            Section { Text("Models, approvals, limits and the rest of the Tweaker pages are on your Mac.").font(.footnote).foregroundStyle(Theme.text3) }
        }
        .parityChrome("Settings")
    }
}

private let systemZone = "System"

struct GeneralSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var zone = systemZone
    @State private var webhooks = false
    @State private var loaded = false
    @State private var error: String?

    private var zones: [String] { [systemZone] + TimeZone.knownTimeZoneIdentifiers.sorted() }

    var body: some View {
        Form {
            if let error { Text(error).foregroundStyle(Theme.bad).font(.footnote) }
            Section {
                Picker("Timezone", selection: $zone) { ForEach(zones, id: \.self) { Text($0 == systemZone ? "System (\(TimeZone.current.identifier))" : $0).tag($0) } }
            } footer: { Text("Routines and the daily digest use this zone.") }
            Section {
                Toggle("Allow incoming webhooks", isOn: $webhooks)
            } footer: { Text("Lets a routine's secret web address wake a Bot. It only works if your server is reachable from the internet.") }
            if !state.canWrite { Text("Changes are off while you are offline.").font(.footnote).foregroundStyle(Theme.warn) }
        }
        .parityChrome("General")
        .disabled(!loaded || !state.canWrite)
        .task {
            guard let s = try? await state.api?.settings() else { error = "Could not load settings."; return }
            let tz = s["timezone"]?.stringValue ?? ""
            zone = tz.isEmpty ? systemZone : tz
            webhooks = s["allowWebhooks"]?.boolValue ?? false
            loaded = true
        }
        .onChange(of: zone) { _, v in if loaded { save(["timezone": .string(v == systemZone ? "" : v)]) } }
        .onChange(of: webhooks) { _, v in if loaded { save(["allowWebhooks": .bool(v)]) } }
    }

    private func save(_ changes: [String: JSONValue]) { Task { await state.attempt { _ = try await state.api?.patchSettings(changes) } } }
}

struct PluginsSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var rows: [AppRow] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            if rows.isEmpty { LoadNote(error: error, empty: loaded ? "No plugins" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(rows) { r in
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

struct UsageSettingsView: View {
    @Environment(AppState.self) private var state
    @State private var days = 7
    @State private var data: UsageResponse?
    @State private var error: String?
    @State private var perBot = ""
    @State private var total = ""

    var body: some View {
        List {
            Section { Picker("Range", selection: $days) { Text("7 days").tag(7); Text("14 days").tag(14); Text("30 days").tag(30) }.pickerStyle(.segmented) }
            if let d = data {
                Section("Today") {
                    row("All Bots", d.today.total, d.budget.dailyUsdTotal)
                    ForEach(state.agents.filter { $0.kind == "bot" || (d.today.perBot[$0.id] ?? 0) > 0 }) { a in row(a.name, d.today.perBot[a.id] ?? 0, d.budget.dailyUsdPerBot) }
                }
                let byDay = Fmt.byDay(d.rows)
                Section("Last \(days) days") {
                    if byDay.isEmpty { Text("No usage").foregroundStyle(Theme.text3) }
                    ForEach(byDay, id: \.day) { LabeledContent($0.day, value: Fmt.usd($0.usd)) }
                    if !byDay.isEmpty { LabeledContent("Total", value: Fmt.usd(byDay.reduce(0) { $0 + $1.usd })).fontWeight(.semibold) }
                    if d.rows.contains(where: { $0.priced == false }) { Text("Some models have no known price; their cost shows as zero.").font(.caption).foregroundStyle(Theme.text3) }
                }
                Section {
                    LabeledContent("Per Bot (USD)") { TextField("0", text: $perBot).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
                    LabeledContent("All Bots (USD)") { TextField("0", text: $total).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
                    Button("Save caps") { saveCaps() }.disabled(!state.canWrite || caps == nil || !dirty(d))
                } header: { Text("Daily caps") } footer: { Text("0 turns a cap off.") }
            } else { LoadNote(error: error, empty: nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
        }
        .parityChrome("Usage")
        .refreshable { await load() }
        .task(id: days) { await load() }
    }

    private var caps: (Double, Double)? {
        guard let a = Double(perBot.replacingOccurrences(of: ",", with: ".")), let b = Double(total.replacingOccurrences(of: ",", with: ".")), a >= 0, b >= 0 else { return nil }
        return (a, b)
    }
    private func dirty(_ d: UsageResponse) -> Bool { caps.map { $0.0 != d.budget.dailyUsdPerBot || $0.1 != d.budget.dailyUsdTotal } ?? false }

    private func row(_ name: String, _ spent: Double, _ cap: Double) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack { Text(name).lineLimit(1); Spacer(); Text(cap > 0 ? "\(Fmt.usd(spent)) of \(Fmt.usd(cap))" : Fmt.usd(spent)).font(.caption).foregroundStyle(spent >= cap && cap > 0 ? Theme.bad : Theme.text3) }
            if cap > 0 { ProgressView(value: min(spent, cap), total: cap).tint(spent >= cap ? Theme.bad : spent >= cap * 0.8 ? Theme.warn : Theme.ok) }
        }
    }

    private func saveCaps() {
        guard let (a, b) = caps else { return }
        Task {
            if await state.attempt({ _ = try await state.api?.patchSettings(["budget": .object(["dailyUsdPerBot": .number(a), "dailyUsdTotal": .number(b)])]) }) { await load() }
        }
    }

    private func load() async {
        do {
            let d = try await state.api?.usage(days: days)
            data = d; error = nil
            if let d { perBot = trim(d.budget.dailyUsdPerBot); total = trim(d.budget.dailyUsdTotal) }
        } catch { self.error = error.localizedDescription }
    }
    private func trim(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(v) }
}

struct ActivitySettingsView: View {
    @Environment(AppState.self) private var state
    @State private var events: [AuditEvent] = []
    @State private var agentId = ""
    @State private var query = ""
    @State private var open: String?
    @State private var more = false
    @State private var error: String?
    @State private var loaded = false
    private let page = 200

    private var shown: [AuditEvent] {
        let q = query.lowercased()
        return q.isEmpty ? events : events.filter { "\($0.kind) \(AuditText.summary($0))".lowercased().contains(q) }
    }

    var body: some View {
        List {
            Section {
                NavigationLink("Bot messages") { ExchangeList() }
                Picker("Bot", selection: $agentId) {
                    Text("All Bots").tag("")
                    ForEach(state.agents) { Text($0.name).tag($0.id) }
                }
            }
            if shown.isEmpty { LoadNote(error: error, empty: loaded ? (events.isEmpty ? "No activity" : "No matches") : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(shown) { e in
                Button { open = open == e.id ? nil : e.id } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack { Pill(text: e.kind); Spacer(); Text(Fmt.relative(ms: e.ts)).font(.caption).foregroundStyle(Theme.text3) }
                        Text(AuditText.summary(e)).font(.footnote).foregroundStyle(Theme.text2).lineLimit(open == e.id ? nil : 2)
                        Text(e.agentId.map { state.name(of: $0) } ?? "System").font(.caption2).foregroundStyle(Theme.text3)
                    }
                }.buttonStyle(.plain)
            }
            if more { Button("Load more") { Task { await loadMore() } } }
        }
        .parityChrome("Activity")
        .searchable(text: $query, prompt: "Search activity")
        .refreshable { await load() }
        .task(id: agentId) { await load() }
    }

    private func load() async {
        do {
            let p = try await state.api?.audit(agentId: agentId.isEmpty ? nil : agentId, limit: page) ?? []
            events = p; more = p.count >= page; error = nil
        } catch { self.error = error.localizedDescription }
        loaded = true
    }

    private func loadMore() async {
        guard let last = events.last, let p = try? await state.api?.audit(agentId: agentId.isEmpty ? nil : agentId, limit: page, before: last.id) else { return }
        let ids = Set(events.map(\.id))
        events += p.filter { !ids.contains($0.id) }
        more = p.count >= page
    }
}
