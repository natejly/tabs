import BoathouseKit
import SwiftUI

extension AppState {
    func startFresh(_ id: String) async {
        do { try await api?.freshSession(id); await loadTranscript(id) } catch { fail(error, doing: "start a fresh conversation") }
    }
}

/// The desktop's Bot Details, on the phone: context window, standing approvals, Start fresh, Bot settings and Past threads.
struct BotDetailsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    @State private var rules: [ChatRule] = []
    @State private var confirmFresh = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    NavigationLink { ContextView(agentId: agentId) } label: { Label("Context window", systemImage: "square.stack.3d.up") }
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
                Section {
                    Button { confirmFresh = true } label: { Label("Start fresh", systemImage: "square.and.pencil") }.disabled(!state.canWrite)
                    Button { dismiss(); state.open(.botEditor(agentId)) } label: { Label("Bot settings", systemImage: "gearshape") }
                    NavigationLink { PastThreadsList(agentId: agentId) } label: { Label("Past threads", systemImage: "clock.arrow.circlepath") }
                }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle(state.name(of: agentId)).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .confirmationDialog("Start fresh?", isPresented: $confirmFresh, titleVisibility: .visible) {
                Button("Start fresh") { Task { await state.startFresh(agentId); dismiss() } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("The Bot starts a new conversation. The old one stays under Past threads.") }
            .task { await refetch() }
        }
        .presentationDetents([.medium, .large])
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
        .scrollContentBackground(.hidden).background(Theme.bg)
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
