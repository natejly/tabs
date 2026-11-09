import BoathouseKit
import SwiftUI

/// Everything waiting on you. Item buttons are only the ones the server attached (`actions`); the app never invents any.
struct InboxView: View {
    @Environment(AppState.self) private var state
    @State private var items: [InboxItem] = []
    @State private var agentId = ""
    @State private var archived = false
    @State private var error: String?
    @State private var loaded = false
    @State private var busy: String?
    @State private var deleting: InboxItem?
    @Environment(\.openURL) private var openURL

    private var sections: [(title: String, items: [InboxItem])] { InboxModel.sections(items, agentId: agentId.isEmpty ? nil : agentId, showArchived: archived) }

    var body: some View {
        List {
            Section {
                Picker("Bot", selection: $agentId) {
                    Text("All Bots").tag("")
                    ForEach(state.agents.filter { $0.kind == "bot" }) { Text($0.name).tag($0.id) }
                }
                Toggle("Show archived", isOn: $archived)
            }
            if sections.isEmpty { LoadNote(error: error, empty: loaded ? "Nothing is waiting on you" : nil, retry: { Task { await load() } }, loading: true).listRowBackground(Color.clear) }
            ForEach(sections, id: \.title) { s in
                Section(s.title) { ForEach(s.items) { row($0) } }
            }
        }
        .parityChrome("Inbox")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Mark all read") { Task { await write { try await state.api?.inboxReadAll() } } }.disabled(state.inboxUnread == 0 || !state.canWrite) } }
        .refreshable { await load() }
        .task { await load() }
        .onChange(of: state.inboxUnread) { _, _ in Task { await load() } }
        .onChange(of: archived) { _, _ in Task { await load() } }
        .confirmationDialog("Delete for good?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Delete", role: .destructive) { if let i = deleting { Task { await write { try await state.api?.inboxDelete(i.id) } } } }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func row(_ i: InboxItem) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { open(i) } label: {
                HStack(alignment: .top, spacing: 8) {
                    BotAvatar(agent: state.agent(i.agentId), size: 32)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            if !i.read { Circle().fill(Theme.accent).frame(width: 7, height: 7).accessibilityLabel("Unread") }
                            Text(i.title).font(.subheadline.weight(.medium)).lineLimit(2)
                        }
                        Text(i.summary).font(.footnote).foregroundStyle(Theme.text3).lineLimit(2)
                        Text(Fmt.relative(ms: i.createdAt)).font(.caption2).foregroundStyle(Theme.text3)
                    }
                }
            }.buttonStyle(.plain)
            let actions = (i.actions ?? []).filter { InboxModel.route($0) != .hidden }
            if !actions.isEmpty {
                HStack {
                    ForEach(Array(actions.enumerated()), id: \.offset) { _, a in
                        Button(a.label) {
                            if case .open(let u) = InboxModel.route(a) { openURL(u) }
                            else { Task { await write { _ = try await state.api?.inboxAction(i.id, action: a.id) } } }
                        }
                            .buttonStyle(AccentButtonStyle(tone: a.style == "danger" ? Theme.bad : Theme.accent, filled: a.style == "primary"))
                            .disabled(!state.canWrite || busy != nil)
                    }
                }
            } else if i.actionable { Text(i.actions?.isEmpty == false ? "Open on your Mac to finish" : "Open to review").font(.caption).foregroundStyle(Theme.text3) }
        }
        .swipeActions(edge: .trailing) {
            Button(i.archived ? "Unarchive" : "Archive") { Task { await write { try await state.api?.inboxArchive(i.id, archived: !i.archived) } } }.tint(Theme.borderStrong)
            if !i.actionable { Button("Delete", role: .destructive) { deleting = i } }
        }
        .swipeActions(edge: .leading) {
            Button(i.read ? "Mark unread" : "Mark read") { Task { await write { try await state.api?.inboxRead(i.id, read: !i.read) } } }.tint(Theme.accent)
        }
    }

    private func open(_ i: InboxItem) {
        if !i.read { Task { await write { try await state.api?.inboxRead(i.id, read: true) } } }
        if let t = InboxModel.chatTarget(i.href) { state.open(agentId: t.agentId, entry: t.entryId) }
        else if i.href == nil { state.open(agentId: i.agentId) }
    }

    private func write(_ f: @escaping () async throws -> Void) async {
        busy = "x"; defer { busy = nil }
        if await state.attempt(f) { await load() }
    }

    private func load() async {
        guard let api = state.api else { return }
        do { items = try await api.inbox(includeArchived: archived).items; error = nil } catch { self.error = Visibility.errorText(error.localizedDescription) }
        loaded = true
    }
}
