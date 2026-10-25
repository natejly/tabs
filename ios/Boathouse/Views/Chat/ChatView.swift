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
    @State private var atBottom = true
    @Environment(\.dismiss) private var dismiss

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
                            .onAppear { atBottom = true }.onDisappear { atBottom = false }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: list.last?.updatedSeq) { _, _ in if state.focusEntry == nil { proxy.scrollTo("bottom", anchor: .bottom) } }
                .onChange(of: queued.count) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
                .onChange(of: list.count) { _, _ in focusIfNeeded(proxy, list) }
                .onAppear { focusIfNeeded(proxy, list) }
                .overlay(alignment: .bottomTrailing) {
                    if !atBottom {
                        Button { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } } label: {
                            BHIcon(name: "chevron", size: 20).rotationEffect(.degrees(90)).foregroundStyle(Theme.text)
                                .frame(width: 44, height: 44).background(Theme.surface2, in: Circle())
                                .overlay(Circle().strokeBorder(Theme.borderStrong, lineWidth: 1))
                        }
                        .padding(.trailing, 16).padding(.bottom, 10).transition(.opacity)
                        .accessibilityLabel("Scroll to latest")
                    }
                }
                .animation(.easeInOut(duration: 0.15), value: atBottom)
            }
            ComposerView(agentId: id, isCrew: isCrew, reply: $reply, voice: voice)
        }
        .background(Theme.bg)
        .environment(voice)
        .toolbar(.hidden, for: .navigationBar)
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .task(id: id) {
            await state.loadTranscript(id)
            if let a = agent, a.markedUnread == true { _ = try? await state.api?.updateAgent(id, AgentPatch(markedUnread: false)) }
        }
        .sheet(item: $viewing) { ViewerSheet(item: $0) }
        #if DEBUG
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-uiPreviewViewer"), let a = list.compactMap({ e -> AttachmentRef? in if case .userMessage(let m) = e.body { return m.attachments?.first }; return nil }).first else { return }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            viewing = ViewerItem(kind: .attachment(a.id), title: a.name)
        }
        #endif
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

    private func circle(_ icon: String, rotate: Double = 0) -> some View {
        BHIcon(name: icon, size: 22).rotationEffect(.degrees(rotate)).foregroundStyle(Theme.text)
            .frame(width: 44, height: 44).background(Theme.surface2, in: Circle())
            .overlay(Circle().strokeBorder(Theme.borderStrong, lineWidth: 1))
    }

    private var topBar: some View {
        HStack {
            Button { dismiss() } label: { circle("chevron", rotate: 180) }.accessibilityLabel("Back")
            Spacer(minLength: 8)
            header
            Spacer(minLength: 8)
            Menu {
                if !isCrew {
                    NavigationLink(value: NavDestination.files(id)) { Label("Files", systemImage: "folder") }
                    NavigationLink(value: NavDestination.botEditor(id)) { Label("Bot details", systemImage: "info.circle") }
                    Button { state.screen = ScreenRoute(id: id) } label: { Label("Mac screen", systemImage: "display") }
                } else {
                    NavigationLink(value: NavDestination.crew(id)) { Label("Crew", systemImage: "person.3") }
                }
            } label: { circle("moreH") }.accessibilityLabel("More")
        }
        .padding(.horizontal, 16).padding(.vertical, 6).background(Theme.bg)
    }

    private var header: some View {
        HStack(spacing: 8) {
            BotAvatar(agent: agent, size: 28, badge: false)
            VStack(alignment: .leading, spacing: 0) {
                Text(state.name(of: id)).font(.system(size: 17, weight: .medium)).lineLimit(1)
                if let a = agent, a.status != .idle {
                    Text(Visibility.presenceLine(state.activity[id]) ?? a.status.call).font(.system(size: 11)).foregroundStyle(Theme.text3).lineLimit(1)
                }
            }
        }
        .padding(.leading, 10).padding(.trailing, 16).frame(height: 44)
        .background(Theme.surface2, in: Capsule()).overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 1))
        .frame(maxWidth: 220)
    }
}

struct OutboxBubble: View {
    @Environment(AppState.self) private var state
    let item: OutboxItem
    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            Text(item.text.isEmpty ? "(attachment)" : item.text)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Theme.userBubble.opacity(0.6), in: RoundedRectangle(cornerRadius: 18)).foregroundStyle(Theme.text3)
            HStack(spacing: 12) {
                Text(item.lastError.map(Visibility.surfaceError) ?? "Not sent yet").font(.caption).foregroundStyle(item.lastError == nil ? Theme.text3 : Theme.bad)
                Button("Retry") { Task { await state.retryOutbox(item.messageId) } }.font(.caption.weight(.semibold))
                Button("Delete", role: .destructive) { Task { await state.deleteOutbox(item.messageId) } }.font(.caption.weight(.semibold))
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}
