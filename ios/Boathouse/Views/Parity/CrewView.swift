import BoathouseKit
import SwiftUI

/// A crew: members and Stop in the header, then Thread (the shared chat), Activity (Bot-to-Bot messages) and Crew settings.
struct CrewView: View {
    @Environment(AppState.self) private var state
    let id: String
    enum Tab: String, CaseIterable, Identifiable { case thread = "Thread", activity = "Activity"; var id: String { rawValue } }
    @State private var tab: Tab = .thread
    @State private var showSettings = false
    @State private var confirmStop = false

    private var crew: Crew? { state.crew(id) }
    private var running: Bool { state.crewFloors[id]?.running == true }

    var body: some View {
        VStack(spacing: 0) {
            if let crew { header(crew) }
            Picker("View", selection: $tab) { ForEach(Tab.allCases) { Text($0.rawValue).tag($0) } }
                .pickerStyle(.segmented).padding(.horizontal, 14).padding(.bottom, 8)
            switch tab {
            case .thread: ChatView(id: id, isCrew: true)
            case .activity: ExchangeList(crewId: id)
            }
        }
        .background(Theme.bg)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                HStack {
                    if running { Button("Stop") { confirmStop = true }.tint(Theme.bad).disabled(!state.canWrite) }
                    Button { showSettings = true } label: { Image(systemName: "slider.horizontal.3") }.accessibilityLabel("Crew settings")
                }
            }
        }
        .task(id: id) { await state.loadFloor(id) }
        .sheet(isPresented: $showSettings) { CrewSettingsView(id: id) }
        .confirmationDialog("Stop this crew?", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop crew", role: .destructive) { Task { await state.stopCrew(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Every Bot rowing in this crew's thread holds water. You can send the next message afterwards.") }
    }

    private func header(_ crew: Crew) -> some View {
        let members = crew.memberIds.compactMap { state.agent($0) }
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Crew · \(members.count) \(members.count == 1 ? "Bot" : "Bots")").font(.caption).foregroundStyle(Theme.text3)
                if running { Pill(text: "Drive", tone: .ok) }
                if let p = state.crewFloors[id]?.paused { Text(p).font(.caption).foregroundStyle(Theme.warn).lineLimit(1) }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(members) { a in
                        NavigationLink(value: NavDestination.chat(a.id)) {
                            VStack(spacing: 2) { BotAvatar(agent: a, size: 36); Text(a.name).font(.caption2).lineLimit(1).frame(maxWidth: 56) }
                        }.buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Bot-to-Bot messages, newest first. With `crewId`: only this crew's.
struct ExchangeList: View {
    @Environment(AppState.self) private var state
    var crewId: String?
    @State private var rows: [BotExchange] = []
    @State private var botId = ""
    @State private var open: String?
    @State private var error: String?
    @State private var loaded = false

    private var bots: [Agent] {
        let ids = crewId.flatMap { state.crew($0)?.memberIds }
        return state.agents.filter { $0.kind == "bot" && $0.archived != true && (ids?.contains($0.id) ?? true) }
    }
    private var shown: [BotExchange] { rows.filter { botId.isEmpty || $0.from == botId || $0.to == botId } }

    var body: some View {
        List {
            Section {
                Picker("Bot", selection: $botId) {
                    Text("All Bots").tag("")
                    ForEach(bots) { Text($0.name).tag($0.id) }
                }
            } footer: { Text("\(shown.count) message\(shown.count == 1 ? "" : "s")") }
            if shown.isEmpty { LoadNote(error: error, empty: loaded ? "No Bot-to-Bot messages yet" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(shown) { x in row(x) }
        }
        .parityChrome("Bot messages")
        .refreshable { await load() }
        .task { await load() }
    }

    private func row(_ x: BotExchange) -> some View {
        let isOpen = open == x.id
        return Button { open = isOpen ? nil : x.id } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("\(state.name(of: x.from)) → \(state.name(of: x.to))").font(.subheadline.weight(.medium)).lineLimit(1)
                    Spacer()
                    Text(Fmt.relative(ms: x.at)).font(.caption).foregroundStyle(Theme.text3)
                }
                Text(x.text).font(.footnote).foregroundStyle(Theme.text2).lineLimit(isOpen ? nil : 2)
                HStack(spacing: 6) {
                    Pill(text: x.kind == "ask" ? "ask" : "message")
                    Pill(text: exchangeStatusLabel(x, targetName: state.name(of: x.to)), tone: tone(x.status))
                }
                if isOpen, let r = x.replyText { Text("Reply").font(.caption).foregroundStyle(Theme.text3); Text(r).font(.footnote) }
            }
        }.buttonStyle(.plain)
    }

    private func tone(_ s: String) -> Pill.Tone {
        switch s { case "replied": return .ok; case "failed": return .bad; case "blocked", "muted": return .warn; case "thinking": return .info; default: return .plain }
    }

    private func load() async {
        do { rows = try await state.api?.exchanges(crewId: crewId) ?? []; error = nil } catch { self.error = error.localizedDescription }
        loaded = true
    }
}

/// Crew settings (Tweaker off): name, color, instructions and members. Shared files stay on the Mac.
struct CrewSettingsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var name = ""
    @State private var color = "blue"
    @State private var text = ""
    @State private var loaded = false
    @State private var busy = false

    private var crew: Crew? { state.crew(id) }
    private var members: [Agent] { (crew?.memberIds ?? []).compactMap { state.agent($0) } }
    private var others: [Agent] { state.agents.filter { $0.kind == "bot" && $0.archived != true && !(crew?.memberIds.contains($0.id) ?? true) } }

    var body: some View {
        NavigationStack {
            Form {
                Section("Crew") {
                    TextField("Name", text: $name)
                    Picker("Color", selection: $color) { ForEach(CrewColors.all, id: \.self) { Text(CrewColors.label($0)).tag($0) } }
                }
                Section {
                    TextEditor(text: $text).frame(minHeight: 120)
                } header: { Text("Instructions") } footer: {
                    Text("A brief every Bot in this crew reads before it replies. \(text.count) / \(CrewColors.maxInstructions)")
                }
                Section("Members") {
                    if members.isEmpty { Text("No Bots in this crew yet.").foregroundStyle(Theme.text3) }
                    ForEach(members) { a in
                        HStack { BotAvatar(agent: a, size: 28); Text(a.name); Spacer()
                            Button("Remove", role: .destructive) { setMembers((crew?.memberIds ?? []).filter { $0 != a.id }) }.font(.footnote).disabled(!state.canWrite || busy)
                        }
                    }
                    if !others.isEmpty {
                        Menu {
                            ForEach(others) { a in Button(a.name) { setMembers((crew?.memberIds ?? []) + [a.id]) } }
                        } label: { Label("Add Bot", systemImage: "plus") }.disabled(!state.canWrite || busy)
                    }
                }
                if !state.canWrite { Section { Text("Saving is off while you are offline.").font(.footnote).foregroundStyle(Theme.warn) } }
            }
            .parityChrome("Crew settings")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save") { save() }.disabled(busy || !state.canWrite || name.trimmingCharacters(in: .whitespaces).isEmpty || text.count > CrewColors.maxInstructions)
                }
            }
            .onAppear {
                guard !loaded, let c = crew else { return }
                name = c.name; color = c.color ?? "blue"; text = c.instructions ?? ""; loaded = true
            }
        }
    }

    private func save() {
        busy = true
        Task {
            let ok = await state.attempt { _ = try await state.api?.updateCrew(id, CrewPatch(name: name.trimmingCharacters(in: .whitespaces), color: color, instructions: text)); await state.refresh() }
            busy = false
            if ok { dismiss() }
        }
    }

    private func setMembers(_ ids: [String]) {
        busy = true
        Task {
            await state.attempt { _ = try await state.api?.updateCrew(id, CrewPatch(memberIds: ids)); await state.refresh() }
            busy = false
        }
    }
}
