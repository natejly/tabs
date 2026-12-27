import BoathouseKit
import SwiftUI

extension AppState {
    func startFresh(_ id: String) async {
        do { try await api?.freshSession(id); await loadTranscript(id) } catch { fail(error, doing: "start a fresh conversation") }
    }
}

/// Tap the Bot's name: who it is, its computer and Library, its routines, then context, model, permissions and Bot settings (plus standing approvals).
struct BotDetailsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    let controls: BotControls
    @State private var rules: [ChatRule] = []
    @State private var routines: [Routine] = []
    @State private var ctx: ContextResponse?
    @State private var showModel = false
    @State private var showPerms = false
    @ScaledMetric private var ring: CGFloat = 34

    private var agent: Agent? { state.agent(agentId) }
    private var working: Bool { agent?.status == .working || agent?.status == .thinking }

    var body: some View {
        NavigationStack {
            List {
                identity
                places
                routineSection
                settings
                approvals
            }
            .listStyle(.insetGrouped)
            .glassSheet()
            .navigationBarTitleDisplayMode(.inline)
            .environment(\.defaultMinListRowHeight, Metrics.tap)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .sheet(isPresented: $showModel, onDismiss: { Task { await controls.load(state, agentId: agentId) } }) { ModelPickerSheet(agentId: agentId, controls: controls) }
            .sheet(isPresented: $showPerms) { PermissionsSheet(agentId: agentId) }
            .task { await refetch(); await loadRoutines(); await loadContext() }
            .reloadsRoutines(routines) { await loadRoutines() }
        }
        .presentationDetents([.medium, .large])
    }

    private var identity: some View {
        Section {
            VStack(spacing: Metrics.gap) {
                BotCrewmate(agent: agent, size: Metrics.heroAvatar)
                Text(state.name(of: agentId)).font(.title2.bold()).foregroundStyle(Theme.text).multilineTextAlignment(.center)
                Text((agent?.status ?? .idle).call).font(.subheadline).foregroundStyle(Theme.text3)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
            .listRowBackground(Color.clear)
        }
    }

    private var places: some View {
        Section {
            Button { openComputer() } label: { SubtitleRow(title: "Computer", icon: "display", subtitle: working ? "Active" : nil) }
            Button { openLibrary() } label: { SubtitleRow(title: "Library", icon: "books.vertical") }
        }
    }

    @ViewBuilder private var routineSection: some View {
        if !routines.isEmpty {
            Section("Routines") {
                ForEach(routines) { r in RoutineCard(routine: r, changed: { await loadRoutines() }) }
            }
        }
    }

    private var settings: some View {
        Section {
            NavigationLink { ContextView(agentId: agentId) } label: { contextRow }
            Button { showModel = true } label: { SubtitleRow(title: "Model", icon: "cpu", subtitle: controls.modelLine(agent)) }
            Button { showPerms = true } label: { SubtitleRow(title: "Permissions", icon: "lock.shield", subtitle: controls.permissionsLine(agent, global: state.autonomy), danger: PermissionSteps.mode(agent, global: state.autonomy) == "skip") }
            Button { dismiss(); state.open(.botEditor(agentId)) } label: { SubtitleRow(title: "Bot settings", icon: "gearshape") }
        }
    }

    @ViewBuilder private var approvals: some View {
        if !rules.isEmpty {
            Section {
                ForEach(rules) { r in
                    HStack {
                        Text(r.label).foregroundStyle(Theme.text)
                        Spacer()
                        Button(role: .destructive) { Task { try? await state.api?.revokeChatRule(agentId: agentId, id: r.id); await refetch() } } label: { Text("Revoke").tapTarget() }
                            .font(.footnote).buttonStyle(.borderless)
                    }
                }
            } header: { Text("Auto-approving") } footer: { Text("Standing approvals for this chat.") }
        }
    }

    /// The computer is presented from the root: this sheet has to be gone first.
    private func openComputer() {
        let app = state, id = agentId
        dismiss()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { app.screen = ScreenRoute(id: id) }
    }

    /// The Library opens on this Bot's chip, as from the chat's menu.
    private func openLibrary() {
        UserDefaults.standard.set(agentId, forKey: "library.agentId")
        dismiss()
        state.open(.library)
    }

    private var contextRow: some View {
        let pct = ctx.map { ContextUsage.percent(used: $0.used, window: $0.window) } ?? 0
        return HStack(spacing: Metrics.inner) {
            ZStack {
                Circle().stroke(Theme.border, lineWidth: 5)
                Circle().trim(from: 0, to: CGFloat(pct) / 100).stroke(pct > 85 ? Theme.warn : Theme.accent, style: StrokeStyle(lineWidth: 5, lineCap: .round)).rotationEffect(.degrees(-90))
            }.frame(width: ring, height: ring).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(ctx.map { ContextUsage.line(used: $0.used, window: $0.window) } ?? "Context").foregroundStyle(Theme.text)
                if let c = ctx { Text("\(c.used.formatted()) of \(c.window.formatted()) tokens").font(.caption).foregroundStyle(Theme.text3) }
            }
        }
    }

    private func loadRoutines() async { routines = (try? await state.api?.routines(agentId: agentId)) ?? routines }

    private func loadContext() async {
        #if DEBUG
        if state.api == nil, ProcessInfo.processInfo.arguments.contains("-uiPreviewFixtures") { ctx = try? JSONDecoder().decode(ContextResponse.self, from: Data(#"{"model":"claude-opus-5-5","window":1000000,"used":74000}"#.utf8)); return }
        #endif
        ctx = try? await state.api?.contextWindow(agentId: agentId)
    }

    private func refetch() async { rules = (try? await state.api?.chatRules(agentId: agentId)) ?? [] }
}

/// The ⋯ menu's Past threads: the same list as Details, as its own sheet.
struct PastThreadsView: View {
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    var body: some View {
        NavigationStack {
            PastThreadsList(agentId: agentId)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

struct PastThreadsList: View {
    @Environment(AppState.self) private var state
    let agentId: String
    @State private var threads: [ThreadInfo] = []
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        List {
            if threads.isEmpty { LoadNote(error: error, empty: loaded ? "No past threads" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(threads) { t in
                NavigationLink { PastThreadView(agentId: agentId, thread: t) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.shownTitle).foregroundStyle(Theme.text).lineLimit(1)
                        HStack {
                            if let m = t.lastMessage, !m.isEmpty { Text(m).lineLimit(1) }
                            Spacer(minLength: 8)
                            Text(Fmt.relative(ms: t.lastActivityAt))
                        }.font(.caption).foregroundStyle(Theme.text3)
                    }
                }
            }
        }
        .glassSheet()
        .navigationTitle("Past threads").navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        do { threads = ThreadInfo.old(try await state.api?.threads(agentId) ?? []); error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}

/// An old thread: read-only history (no composer).
struct PastThreadView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    let thread: ThreadInfo
    @State private var entries: [Entry] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var reply: ReplyDraft?
    @State private var viewing: ViewerItem?

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 12) {
                if entries.isEmpty { LoadNote(error: error, empty: loaded ? "Nothing in this thread" : nil, retry: { Task { await load() } }) }
                ForEach(entries.filter { !Typing.hidden($0) }) { e in
                    EntryRow(entry: e, agentId: agentId, reply: $reply, viewing: $viewing)
                }
            }.padding(.horizontal, 16).padding(.vertical, 8)
        }
        .background(Theme.bg)
        .navigationTitle(thread.shownTitle).navigationBarTitleDisplayMode(.inline)
        .sheet(item: $viewing) { ViewerSheet(item: $0) }
        .task { await load() }
    }

    private func load() async {
        do { entries = try await state.api?.transcript(agentId, sessionId: thread.id) ?? []; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}
