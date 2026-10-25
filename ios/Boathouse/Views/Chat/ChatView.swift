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
    @State private var showCrewSettings = false
    @State private var confirmStop = false
    private var crewMembers: [Agent] { (state.crew(id)?.memberIds ?? []).compactMap { state.agent($0) } }

    private var agent: Agent? { state.agent(id) }

    var body: some View {
        let raw = state.entries[id] ?? []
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
                            EntryRow(entry: e, agentId: id, entries: raw, stopIds: ChatParity.stoppable(list), reply: $reply, viewing: $viewing) { entryId in
                                withAnimation { proxy.scrollTo(entryId, anchor: .center) }
                            }
                            .id(e.entryId)
                        }
                        ForEach(queued) { OutboxBubble(item: $0) }
                        if working(list) { WorkingMark().frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 4) }
                        Color.clear.frame(height: 1).id("bottom")
                            .onAppear { atBottom = true }.onDisappear { atBottom = false }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                }
                .scrollDismissesKeyboard(.interactively)
                // Open at the newest message, and stay pinned there as late messages and images grow the content.
                .defaultScrollAnchor(.bottom)
                .modifier(PinBottomOnResize())
                .opacity(didInitialScroll || list.isEmpty ? 1 : 0)
                .onChange(of: list.last?.updatedSeq) { _, _ in if state.focusEntry == nil && atBottom { proxy.scrollTo("bottom", anchor: .bottom) } }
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
                .safeAreaInset(edge: .bottom, spacing: 0) { ComposerView(agentId: id, isCrew: isCrew, reply: $reply, voice: voice) }
            }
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
        .sheet(isPresented: $showCrewSettings) { CrewSettingsView(id: id) }
        .confirmationDialog("Stop this crew?", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop crew", role: .destructive) { Task { await state.stopCrew(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Every Bot rowing in this crew's thread holds water. You can send the next message afterwards.") }
        #if DEBUG
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-uiPreviewViewer"), let a = list.compactMap({ e -> AttachmentRef? in if case .userMessage(let m) = e.body { return m.attachments?.first }; return nil }).first else { return }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            viewing = ViewerItem(kind: .attachment(a.id), title: a.name)
        }
        #endif
    }

    /// Same busy condition as the composer; the typing dots cover the streaming case.
    private func working(_ list: [Entry]) -> Bool {
        let busy = isCrew ? state.crewFloors[id]?.running == true : (agent?.status ?? .idle) != .idle
        if case .assistantText(let m) = list.last?.body, m.streaming == true { return false }
        return busy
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
                    Button { state.screen = ScreenRoute(id: id) } label: { Label("Bot's computer", systemImage: "display") }
                    Button { state.terminals = ScreenRoute(id: id) } label: { Label("Terminals", systemImage: "terminal") }
                } else {
                    Button { showCrewSettings = true } label: { Label("Crew settings", systemImage: "gearshape") }
                    if state.crewFloors[id]?.running == true {
                        Button(role: .destructive) { confirmStop = true } label: { Label("Stop crew", systemImage: "stop.circle") }.disabled(!state.canWrite)
                    }
                    ForEach(crewMembers) { a in NavigationLink(value: NavDestination.chat(a.id)) { Label(a.name, systemImage: "person") } }
                }
            } label: { circle("moreH") }.accessibilityLabel("More")
        }
        .padding(.horizontal, 16).padding(.vertical, 6).background(Theme.bg)
    }

    @ViewBuilder private var header: some View {
        if isCrew { crewHeader } else { botHeader }
    }

    /// Crew chats: only the member bots, compact avatar + name, centered between back and ⋯.
    private var crewHeader: some View {
        HStack(spacing: 10) {
            ForEach(crewMembers.prefix(4)) { a in
                HStack(spacing: 4) {
                    BotAvatar(agent: a, size: 22)
                    Text(a.name).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.text).lineLimit(1)
                }
            }
            if crewMembers.count > 4 { Text("+\(crewMembers.count - 4)").font(.system(size: 13)).foregroundStyle(Theme.text3) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(crewMembers.map(\.name).joined(separator: ", "))
        .accessibilityIdentifier("crewMemberStack")
        .frame(height: 44).frame(maxWidth: 260)
    }

    private var botHeader: some View {
        HStack(spacing: 8) {
            BotAvatar(agent: agent, size: 28)
            VStack(alignment: .leading, spacing: 0) {
                Text(state.name(of: id)).font(.system(size: 17, weight: .medium)).lineLimit(1)
                if let a = agent, a.status != .idle {
                    Text(Visibility.presenceLine(state.activity[id]) ?? a.status.call).font(.system(size: 11)).foregroundStyle(Theme.text3).lineLimit(1)
                }
            }
        }
        .padding(.horizontal, 10).frame(height: 44)
        .frame(maxWidth: 220)
    }
}

/// iOS 18+: keep the bottom anchored when content changes size (images, late messages).
private struct PinBottomOnResize: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) { content.defaultScrollAnchor(.bottom, for: .sizeChanges) } else { content }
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

/// Small boat bobbing over a ripple while a Bot or crew is working (mirrors the desktop WorkingMark).
struct WorkingMark: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var up = false

    var body: some View {
        ZStack {
            SVGPath.parse("M4 23c5 2.2 9-2.2 14 0s9 2.2 14 0 9-2.2 14 0 9 2.2 10 0")
                .stroke(Theme.text2, style: StrokeStyle(lineWidth: 1.4, lineCap: .round)).opacity(up ? 0.35 : 0.8)
            SVGPath.parse("M16 14h24l-3.5 6H19.5z").fill(Theme.text2).offset(y: up ? -1.5 : 0)
        }
        .frame(width: 56, height: 28)
        .onAppear { if !reduceMotion { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { up = true } } }
        .accessibilityElement().accessibilityLabel("Working")
    }
}
