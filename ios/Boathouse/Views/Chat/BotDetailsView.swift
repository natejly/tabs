import BoathouseKit
import SwiftUI

extension AppState {
    func startFresh(_ id: String) async {
        do { try await api?.freshSession(id); await loadTranscript(id) } catch { fail(error, doing: "start a fresh conversation") }
    }
}

/// Tap the Bot pill: avatar, status, context usage, and quick rows for model, permissions and Bot settings (plus standing approvals).
struct BotDetailsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    let controls: BotControls
    @State private var rules: [ChatRule] = []
    @State private var ctx: ContextResponse?
    @State private var showModel = false
    @State private var showPerms = false

    private var agent: Agent? { state.agent(agentId) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        BotCrewmate(agent: agent, size: 44)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(state.name(of: agentId)).font(.system(size: 20, weight: .semibold)).foregroundStyle(Theme.text)
                            Text((agent?.status ?? .idle).call).font(.subheadline).foregroundStyle(Theme.text3)
                        }
                        Spacer(minLength: 0)
                    }.listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                }
                Section {
                    NavigationLink { ContextView(agentId: agentId) } label: { contextRow }
                }
                Section {
                    Button { showModel = true } label: { SubtitleRow(title: "Model", icon: "cpu", subtitle: controls.modelLine(agent)) }
                    Button { showPerms = true } label: { SubtitleRow(title: "Permissions", icon: "lock.shield", subtitle: controls.permissionsLine(agent, global: state.autonomy), danger: PermissionSteps.mode(agent, global: state.autonomy) == "skip") }
                    Button { dismiss(); state.open(.botEditor(agentId)) } label: { SubtitleRow(title: "Bot settings", icon: "gearshape") }
                }
                if !rules.isEmpty {
                    Section {
                        ForEach(rules) { r in
                            HStack {
                                Text(r.label).foregroundStyle(Theme.text)
                                Spacer()
                                Button("Revoke", role: .destructive) { Task { try? await state.api?.revokeChatRule(agentId: agentId, id: r.id); await refetch() } }.font(.footnote)
                            }
                        }
                    } header: { Text("Auto-approving") } footer: { Text("Standing approvals for this chat.") }
                }
            }
            .glassSheet()
            .navigationBarTitleDisplayMode(.inline)
            .environment(\.defaultMinListRowHeight, 44)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .sheet(isPresented: $showModel, onDismiss: { Task { await controls.load(state, agentId: agentId) } }) { ModelPickerSheet(agentId: agentId, controls: controls) }
            .sheet(isPresented: $showPerms) { PermissionsSheet(agentId: agentId) }
            .task { await refetch(); await loadContext() }
        }
        .presentationDetents([.medium, .large])
    }

    @ViewBuilder private var contextRow: some View {
        let pct = ctx.map { ContextUsage.percent(used: $0.used, window: $0.window) } ?? 0
        HStack(spacing: 14) {
            ZStack {
                Circle().stroke(Theme.border, lineWidth: 5)
                Circle().trim(from: 0, to: CGFloat(pct) / 100).stroke(pct > 85 ? Theme.warn : Theme.accent, style: StrokeStyle(lineWidth: 5, lineCap: .round)).rotationEffect(.degrees(-90))
            }.frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 1) {
                Text(ctx.map { ContextUsage.line(used: $0.used, window: $0.window) } ?? "Context").foregroundStyle(Theme.text)
                if let c = ctx { Text("\(c.used.formatted()) of \(c.window.formatted()) tokens").font(.caption).foregroundStyle(Theme.text3) }
            }
        }
    }

    private func loadContext() async {
        #if DEBUG
        if state.api == nil, ProcessInfo.processInfo.arguments.contains("-uiPreviewFixtures") { ctx = try? JSONDecoder().decode(ContextResponse.self, from: Data(#"{"model":"claude-opus-5-5","window":200000,"used":74000}"#.utf8)); return }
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
                    EntryRow(entry: e, agentId: agentId, mate: true, reply: $reply, viewing: $viewing)
                }
            }.padding(.horizontal, 16).padding(.vertical, 8)
        }
        .background(Theme.page)
        .navigationTitle(thread.shownTitle).navigationBarTitleDisplayMode(.inline)
        .sheet(item: $viewing) { ViewerSheet(item: $0) }
        .task { await load() }
    }

    private func load() async {
        do { entries = try await state.api?.transcript(agentId, sessionId: thread.id) ?? []; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}
