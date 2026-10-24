import BoathouseKit
import SwiftUI

struct ChatView: View {
    @Environment(AppState.self) private var state
    let id: String
    var isCrew = false
    @State private var viewing: ViewerItem?
    @State private var didInitialScroll = false
    @State private var reply: ReplyDraft?
    @State private var voice = VoiceSession()

    private var agent: Agent? { state.agent(id) }

    var body: some View {
        let list = state.shown(id)
        let queued = state.outbox.filter { $0.agentId == id }
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 12) {
                        if !(state.entries[id] ?? []).isEmpty {
                            Button("Load earlier messages") { Task { await state.loadOlder(id) } }
                                .font(.footnote).foregroundStyle(Theme.text3).padding(.top, 8)
                        }
                        ForEach(list) { e in
                            EntryRow(entry: e, agentId: id, entries: list, stopIds: ChatParity.stoppable(list), reply: $reply, viewing: $viewing) { entryId in
                                withAnimation { proxy.scrollTo(entryId, anchor: .center) }
                            }
                            .id(e.entryId)
                        }
                        ForEach(queued) { OutboxBubble(item: $0) }
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: list.last?.updatedSeq) { _, _ in if state.focusEntry == nil { proxy.scrollTo("bottom", anchor: .bottom) } }
                .onChange(of: queued.count) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
                .onChange(of: list.count) { _, _ in focusIfNeeded(proxy, list) }
                .onAppear { focusIfNeeded(proxy, list) }
            }
            ComposerView(agentId: id, isCrew: isCrew, reply: $reply, voice: voice)
        }
        .background(Theme.bg)
        .environment(voice)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { header }
            if !isCrew {
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 16) {
                        NavigationLink(value: NavDestination.files(id)) { Image(systemName: "folder") }.accessibilityLabel("Files")
                        NavigationLink(value: NavDestination.botEditor(id)) { Image(systemName: "info.circle") }.accessibilityLabel("Bot")
                    }
                }
            }
        }
        .task(id: id) {
            await state.loadTranscript(id)
            if let a = agent, a.markedUnread == true { _ = try? await state.api?.updateAgent(id, AgentPatch(markedUnread: false)) }
        }
        .sheet(item: $viewing) { ViewerSheet(item: $0) }
    }

    private func focusIfNeeded(_ proxy: ScrollViewProxy, _ list: [Entry]) {
        if let f = state.focusEntry, list.contains(where: { $0.entryId == f }) {
            withAnimation { proxy.scrollTo(f, anchor: .center) }
            state.focusEntry = nil
            didInitialScroll = true
        } else if !didInitialScroll, !list.isEmpty, state.focusEntry == nil {
            proxy.scrollTo("bottom", anchor: .bottom)
            didInitialScroll = true
        }
    }

    private var header: some View {
        VStack(spacing: 1) {
            Text(state.name(of: id)).font(.headline)
            if let a = agent {
                HStack(spacing: 5) {
                    StatusDot(status: a.status)
                    Text(state.activity[id] ?? a.status.call).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                }
            }
        }
    }
}

struct OutboxBubble: View {
    @Environment(AppState.self) private var state
    let item: OutboxItem
    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            Text(item.text.isEmpty ? "(attachment)" : item.text)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 16)).foregroundStyle(Theme.text3)
            HStack(spacing: 12) {
                Text(item.lastError ?? "Not sent yet").font(.caption).foregroundStyle(item.lastError == nil ? Theme.text3 : Theme.bad)
                Button("Retry") { Task { await state.retryOutbox(item.messageId) } }.font(.caption.weight(.semibold))
                Button("Delete", role: .destructive) { Task { await state.deleteOutbox(item.messageId) } }.font(.caption.weight(.semibold))
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}
