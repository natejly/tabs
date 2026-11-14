import BoathouseKit
import os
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
    /// Follow the newest message until the owner drags the list; reaching the bottom again re-pins.
    @State private var pinned = true
    @State private var revealed = false
    @State private var settle: Task<Void, Never>?
    @State private var settling = false
    @Environment(\.dismiss) private var dismiss
    @State private var showCrewSettings = false
    @State private var approvalRoute: ApprovalSheetRoute?
    @State private var dismissedApprovals: Set<String> = []
    @AppStorage("ipad-inspector") private var inspector = false
    @State private var confirmStop = false
    @State private var confirmSkip = false
    /// This Bot's tasks, polled: children still running after the main turn ended keep the shimmer up.
    @State private var childTasks: [TaskItem] = []
    private var crewMembers: [Agent] { (state.crew(id)?.memberIds ?? []).compactMap { state.agent($0) } }

    private var agent: Agent? { state.agent(id) }
    @State private var sheetShown: String?
    /// The newest pending approval in this chat that the phone can answer and the owner has not swiped away.
    private var sheetCandidate: String? {
        for e in (state.entries[id] ?? []).reversed() {
            if case .approval(let a) = e.body, a.status == .pending, !dismissedApprovals.contains(a.approvalId),
               ApprovalRules.ui(a, nowMs: Date().timeIntervalSince1970 * 1000).buttons.contains(.approve) { return a.approvalId }
        }
        return nil
    }

    var body: some View {
        let _ = Self.signposter.emitEvent("ChatView body")
        let raw = state.entries[id] ?? []
        let list = state.shown(id)
        let stamp = list.reduce(0) { max($0, $1.updatedSeq) }
        let queued = state.outbox.filter { $0.agentId == id }
        let visible: [Entry] = list.filter { !Typing.hidden($0) }
        let marks: [String: SpeakerRuns.Mark] = isCrew ? SpeakerRuns.marks(visible) : [:]
        let typers: [String] = typing(list)
        let statusers: [String] = statusing(list)
        let childLine: String? = (isCrew || !typers.isEmpty || !statusers.isEmpty) ? nil : Typing.childStatus(childTasks, agentId: id)
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 12) {
                        if !raw.isEmpty {
                            Button("Load earlier messages") { pinned = false; Task { await state.loadOlder(id) } }
                                .font(.footnote).foregroundStyle(Theme.text3).padding(.top, 8)
                        }
                        if let err = state.transcriptErrors[id] {
                            LoadNote(error: err, empty: nil, retry: { Task { await state.loadTranscript(id) } })
                        } else if visible.isEmpty, queued.isEmpty, state.transcriptLoads[id] != nil, let a = agent {
                            VStack(spacing: 8) {
                                BotCrewmate(agent: a, size: 48)
                                Text("No messages yet").font(.subheadline.weight(.medium)).foregroundStyle(Theme.text)
                                Text("Say something below to start the conversation.").font(.footnote).foregroundStyle(Theme.text3)
                            }.frame(maxWidth: .infinity).padding(.vertical, 48)
                        }
                        ForEach(visible) { e in
                            entryRow(e, raw: raw, marks: marks, proxy: proxy).id(e.entryId)
                        }
                        ForEach(queued) { OutboxBubble(item: $0) }
                        ForEach(typers, id: \.self) { who in typingRow(who) }
                        ForEach(statusers, id: \.self) { who in statusRow(who) }
                        if let childLine { StatusShimmer(text: childLine).frame(maxWidth: .infinity, alignment: .leading) }
                        Color.clear.frame(height: 1).id("bottom")
                            .onAppear { atBottom = true; pinned = true }.onDisappear { atBottom = false }
                    }
                    .padding(.horizontal, 16).padding(.vertical, 8)
                }
                .scrollDismissesKeyboard(.interactively)
                // Open at the newest message, and stay pinned there as late messages and images grow the content.
                .defaultScrollAnchor(.bottom)
                .modifier(PinBottomOnResize())
                .opacity(revealed || list.isEmpty ? 1 : 0)
                .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { _ in pin(false) })
                // Any row edited (a streamed or grown reply) can push the bottom down.
                .onChange(of: stamp) { _, _ in follow(proxy) }
                .modifier(OnContentHeight { follow(proxy) })
                .onChange(of: queued.count) { _, _ in pinned = true; follow(proxy) }
                .onChange(of: list.count) { _, _ in focusIfNeeded(proxy, list); follow(proxy) }
                .onChange(of: state.transcriptLoads[id]) { _, _ in follow(proxy) }
                .onAppear { focusIfNeeded(proxy, list); follow(proxy) }
                .onDisappear { stopSettle() }
                .overlay(alignment: .bottomTrailing) {
                    if !atBottom {
                        Button { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } } label: {
                            BHIcon(name: "chevron", size: 20).rotationEffect(.degrees(90)).foregroundStyle(Theme.text)
                                .frame(width: 44, height: 44).glassSurface(Circle(), interactive: true)
                        }
                        .padding(.trailing, 16).padding(.bottom, 8).transition(.opacity)
                        .accessibilityLabel("Scroll to latest")
                    }
                }
                .animation(.easeInOut(duration: 0.15), value: atBottom)
                .safeAreaInset(edge: .bottom, spacing: 0) { VStack(spacing: 0) { ChatRulesChips(agentId: id); ComposerView(agentId: id, isCrew: isCrew, reply: $reply, voice: voice) } }
            }
        }
        .background(Theme.page)
        .environment(voice)
        .toolbar(.hidden, for: .navigationBar)
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .task(id: id) {
            await state.loadTranscript(id)
            if let a = agent, a.markedUnread == true { _ = try? await state.api?.updateAgent(id, AgentPatch(markedUnread: false)) }
        }
        .task(id: id) {
            guard !isCrew else { return }
            while !Task.isCancelled {
                childTasks = (try? await state.api?.tasks(agentId: id)) ?? childTasks
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
        .sheet(item: $viewing) { ViewerSheet(item: $0) }
        .sheet(item: $approvalRoute, onDismiss: { if let id = sheetShown { dismissedApprovals.insert(id) } }) { r in ApprovalSheet(approvalId: r.id, agentId: id).onAppear { sheetShown = r.id } }
        .onChange(of: sheetCandidate, initial: true) { _, c in if approvalRoute == nil, let c { approvalRoute = ApprovalSheetRoute(id: c) } }
        .sheet(isPresented: $showCrewSettings) { CrewSettingsView(id: id) }
        .confirmationDialog("Act on its own?", isPresented: $confirmSkip, titleVisibility: .visible) {
            Button("Turn on", role: .destructive) { setStep("act") }
        } message: { Text("The Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets. Routines and background runs still ask.") }
        .confirmationDialog("Stop this crew?", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop crew", role: .destructive) { Task { await state.stopCrew(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Every Bot in this crew's thread stops. You can send the next message afterwards.") }
        #if DEBUG
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-uiPreviewViewer"), let a = list.compactMap({ e -> AttachmentRef? in if case .userMessage(let m) = e.body { return m.attachments?.first }; return nil }).first else { return }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            viewing = ViewerItem(kind: .attachment(a.id), title: a.name, agentId: id)
        }
        #endif
    }

    /// Same busy condition as the composer; the typing dots cover the streaming case.
    @ViewBuilder
    private func entryRow(_ e: Entry, raw: [Entry], marks: [String: SpeakerRuns.Mark], proxy: ScrollViewProxy) -> some View {
        let (quote, tag) = extras(e, raw)
        let row = EntryRow(entry: e, agentId: id, quote: quote, tag: tag, mate: !isCrew, reply: $reply, viewing: $viewing) { entryId in
            withAnimation { proxy.scrollTo(entryId, anchor: .center) }
        }.equatable()
        if let m = marks[e.entryId] { SpeakerRow(mark: m, agent: state.agent(m.speaker)) { row } } else { row }
    }

    /// The per-row lookups into the rest of the transcript, so EntryRow needs only values.
    private func extras(_ e: Entry, _ raw: [Entry]) -> (quote: String?, tag: String?) {
        switch e.body {
        case .userMessage(let m): return (m.replyTo.flatMap { ChatParity.quote(of: raw, id: $0) }, nil)
        case .widget(let w) where w.type == "google.event":
            return (nil, ChatCards.event(w.data).flatMap { ChatCards.approvedTag(toolUseId: w.toolUseId, title: $0.title, entries: raw) })
        default: return (nil, nil)
        }
    }

    @ViewBuilder
    private func typingRow(_ who: String) -> some View {
        Group {
            if isCrew { SpeakerRow(mark: SpeakerRuns.Mark(speaker: who, first: true, last: true), agent: state.agent(who)) { TypingBubble() } }
            else { TypingBubble() }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func statusRow(_ who: String) -> some View {
        let text = Visibility.presenceLine(state.activity[who]) ?? ((state.agent(who)?.status ?? .idle) == .idle ? "Thinking" : state.agent(who)!.status.call)
        let rowAgent = state.agent(who)
        Group {
            if isCrew { SpeakerRow(mark: SpeakerRuns.Mark(speaker: who, first: true, last: true), agent: rowAgent) { StatusShimmer(text: text) } }
            else {
                // The Bot's Crewmate beside its status word ("Thinking") while it works.
                HStack(spacing: 10) {
                    BotCrewmate(agent: rowAgent, size: 22)
                    StatusShimmer(text: text, size: 14)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Dots: bots actively outputting tokens.
    private func typing(_ list: [Entry]) -> [String] {
        if isCrew {
            guard let f = state.crewFloors[id], f.running else { return [] }
            return Typing.crew(thinking: f.thinking, list: list)
        }
        return Typing.bot(id, busy: (agent?.status ?? .idle) != .idle, list: list)
    }

    /// Shimmer: bots active but not yet outputting tokens.
    private func statusing(_ list: [Entry]) -> [String] {
        if isCrew {
            guard let f = state.crewFloors[id], f.running else { return [] }
            return Typing.statusCrew(thinking: f.thinking, list: list)
        }
        return Typing.statusBot(id, busy: (agent?.status ?? .idle) != .idle, list: list)
    }

    private static let signposter = OSSignposter(subsystem: "app.boathouse", category: "perf")

    private func stopSettle() { settle?.cancel(); settling = false }

    private func pin(_ on: Bool) { pinned = on; if !on { stopSettle(); revealed = true } }

    /// Jump to the bottom while pinned, then again after LazyVStack measures real row heights and images or
    /// markdown finish laying out: one `scrollTo` lands short on estimated heights. Reveal after the last jump.
    private func follow(_ proxy: ScrollViewProxy) {
        guard pinned, state.focusEntry == nil, !(state.entries[id] ?? []).isEmpty else { return }
        proxy.scrollTo("bottom", anchor: .bottom)
        guard !settling else { return } // a settle run is already going; while streaming the single scrollTo above is enough
        settling = true
        settle = Task { @MainActor in
            for ms in [16, 60, 150, 300, 600, 1000] {
                try? await Task.sleep(for: .milliseconds(ms))
                guard !Task.isCancelled, pinned else { settling = false; return }
                var t = Transaction(); t.disablesAnimations = true
                withTransaction(t) { proxy.scrollTo("bottom", anchor: .bottom) }
                if ms >= 150 { revealed = true }
            }
            settling = false
        }
    }

    private func focusIfNeeded(_ proxy: ScrollViewProxy, _ list: [Entry]) {
        if let f = state.focusEntry, list.contains(where: { $0.entryId == f }) {
            pinned = false; stopSettle()
            withAnimation { proxy.scrollTo(f, anchor: .center) }
            state.focusEntry = nil
            didInitialScroll = true; revealed = true
        } else if !didInitialScroll, !list.isEmpty, state.focusEntry == nil {
            proxy.scrollTo("bottom", anchor: .bottom)
            didInitialScroll = true
        }
    }

    private func circle(_ icon: String, rotate: Double = 0) -> some View {
        BHIcon(name: icon, size: 22).rotationEffect(.degrees(rotate)).foregroundStyle(Theme.text)
            .frame(width: 44, height: 44).glassSurface(Circle(), interactive: true).hoverEffect()
    }

    private func stepButton(_ step: String) -> some View {
        let current = PermissionSteps.chatStep(agent, global: state.autonomy) == step
        return Button {
            if step == "act" && !current { confirmSkip = true } else { setStep(step) }
        } label: {
            if current { Label(PermissionSteps.label(step), systemImage: "checkmark") } else { Text(PermissionSteps.label(step)) }
        }.disabled(!state.canWrite).accessibilityAddTraits(current ? .isSelected : [])
    }

    private func setStep(_ step: String) {
        Task { await state.rowAction { _ = try await $0.updateAgent(id, PermissionSteps.patch(step)); return nil } }
    }

    private var topBar: some View {
        // Phone Bot chat (mockup): back, 32 pt Crewmate, name over its status word, options; a hairline under it.
        let mockup = !state.split && !isCrew
        return HStack(spacing: mockup ? 4 : 8) {
            if mockup {
                Button { dismiss() } label: { BHIcon(name: "chevron", size: 22).rotationEffect(.degrees(180)).foregroundStyle(Theme.text).frame(width: 44, height: 44) }.accessibilityLabel("Back")
                botHeader
                Spacer(minLength: 8)
            } else if state.split {
                header // top-left like the Mac app; the sidebar is the way back
                Spacer(minLength: 8)
                if !isCrew { Button { inspector.toggle() } label: { circle("folder") }.accessibilityLabel("Toggle files") }
            } else {
                Button { dismiss() } label: { circle("chevron", rotate: 180) }.accessibilityLabel("Back")
                Spacer(minLength: 8)
                header
                Spacer(minLength: 8)
            }
            Menu {
                if !isCrew {
                    ForEach(PermissionSteps.steps, id: \.id) { stepButton($0.id) }
                    Button { Task { await state.rowAction { _ = try await $0.updateAgent(id, AgentPatch(planMode: agent?.planMode != true)); return nil } } } label: {
                        if agent?.planMode == true { Label("Plan", systemImage: "checkmark") } else { Text("Plan") }
                    }.disabled(!state.canWrite)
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
            } label: { mockup ? AnyView(BHIcon(name: "moreH", size: 22).foregroundStyle(Theme.text).frame(width: 44, height: 44)) : AnyView(circle("moreH")) }.accessibilityLabel("More")
        }
        .padding(.horizontal, mockup ? 8 : 16).padding(.vertical, mockup ? 6 : 8)
        .background(mockup ? Theme.page : Color.clear)
        .overlay(alignment: .bottom) { if mockup { Rectangle().fill(Theme.border).frame(height: 1) } }
    }

    @ViewBuilder private var header: some View {
        if isCrew { crewHeader } else { botHeader }
    }

    /// Crew chats: only the member bots, compact avatar + name, centered between back and ⋯.
    private var crewHeader: some View {
        HStack(spacing: 8) {
            ForEach(crewMembers.prefix(4)) { a in
                HStack(spacing: 4) {
                    BotCrewmate(agent: a, size: 22)
                    Text(a.name).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.text).lineLimit(1)
                }
                .contentShape(Rectangle())
                .onTapGesture { state.open(.chat(a.id)) }
                .contextMenu {
                    Button { state.open(.chat(a.id)) } label: {
                        Label("Open \(a.name)", systemImage: "person")
                    }
                    Button(role: .destructive) {
                        Task {
                            await state.rowAction {
                                _ = try await $0.updateCrew(id, CrewPatch(memberIds: state.crew(id)?.memberIds.filter { $0 != a.id } ?? []))
                                return nil
                            }
                        }
                    } label: {
                        Label("Remove from crew", systemImage: "person.badge.minus")
                    }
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
        let status = agent?.status ?? .idle
        let line = status == .idle ? nil : Visibility.presenceLine(state.activity[id])
        return HStack(spacing: 10) {
            BotCrewmate(agent: agent, size: 32)
            VStack(alignment: .leading, spacing: 0) {
                Text(state.name(of: id)).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                (Text(status.call).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.text) + Text(line.map { " · \($0.prefix(1).lowercased() + $0.dropFirst())" } ?? "").font(.system(size: 12)).foregroundStyle(Theme.text3))
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 8).frame(height: 44)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// Group chats: the sender's name over the first bubble of a run, their avatar at the top-left of the first.
private struct SpeakerRow<Content: View>: View {
    let mark: SpeakerRuns.Mark
    let agent: Agent?
    @ViewBuilder var content: Content
    private let size: CGFloat = 26
    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Group {
                if mark.first { BotCrewmate(agent: agent, size: size).accessibilityIdentifier("speakerAvatar") }
                else { Color.clear }
            }
            .frame(width: size, height: size)
            VStack(alignment: .leading, spacing: 2) {
                if mark.first, let agent {
                    Text(agent.name).font(.caption2).foregroundStyle(Theme.text3).padding(.leading, 12)
                        .accessibilityIdentifier("speakerName")
                }
                content
            }
        }
    }
}

/// iOS 18+: content height changes (images decoding, markdown and widgets laying out) re-pin while following.
private struct OnContentHeight: ViewModifier {
    var changed: () -> Void
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollGeometryChange(for: CGFloat.self, of: { $0.contentSize.height }) { old, new in
                if abs(new - old) > 1 { changed() }
            }
        } else { content }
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
                .background(Theme.userBubble.opacity(0.6), in: RoundedRectangle(cornerRadius: Theme.radiusLg)).foregroundStyle(Theme.text3)
            HStack(spacing: 12) {
                Text(item.lastError.map(Visibility.surfaceError) ?? "Not sent yet").font(.caption).foregroundStyle(item.lastError == nil ? Theme.text3 : Theme.bad)
                Button("Retry") { Task { await state.retryOutbox(item.messageId) } }.font(.caption.weight(.semibold))
                Button("Delete", role: .destructive) { Task { await state.deleteOutbox(item.messageId) } }.font(.caption.weight(.semibold))
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// iMessage-style typing indicator: three dots in a small grey bubble. Static dots with Reduce Motion.
struct TypingBubble: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            HStack(spacing: 4) {
                ForEach(0..<3, id: \.self) { i in
                    let wave: Double = sin(t * 2 * Double.pi / 1.2 - Double(i) * 0.7)
                    let phase: Double = reduceMotion ? 0 : max(0, wave)
                    Circle().fill(Theme.text3).frame(width: 7, height: 7)
                        .opacity(0.45 + 0.55 * phase).offset(y: -2 * phase)
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
        .accessibilityElement().accessibilityLabel("Typing").accessibilityIdentifier("typingIndicator")
    }
}

/// Port of the desktop `.activity-line.shimmer` sweep (2.2s, text-3 → text). Static with Reduce Motion.
struct StatusShimmer: View {
    let text: String
    var size: CGFloat = 17
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        Group {
        if reduceMotion {
            Text(text).font(.system(size: size)).foregroundStyle(Theme.text3).lineLimit(1).truncationMode(.tail)
        } else {
            TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in
                let t = ctx.date.timeIntervalSinceReferenceDate
                let phase = (t.truncatingRemainder(dividingBy: 2.2)) / 2.2
                Text(text)
                    .font(.system(size: size))
                    .lineLimit(1).truncationMode(.tail)
                    .foregroundStyle(
                        LinearGradient(
                            stops: [
                                .init(color: Theme.text3, location: max(0, phase - 0.15)),
                                .init(color: Theme.text, location: phase),
                                .init(color: Theme.text3, location: min(1, phase + 0.15)),
                            ],
                            startPoint: .leading, endPoint: .trailing
                        )
                    )
            }
        }
        }
        .accessibilityElement().accessibilityLabel(text).accessibilityIdentifier("statusShimmer")
    }
}

/// "Auto-approving:" chips for this chat's standing approvals; hidden when empty. Tap a chip to revoke.
struct ChatRulesChips: View {
    @Environment(AppState.self) private var state
    let agentId: String
    @State private var rules: [ChatRule] = []

    private var approvedCount: Int {
        (state.entries[agentId] ?? []).filter { if case .approval(let a) = $0.body { return a.status == .approved }; return false }.count
    }

    var body: some View {
        Group {
            if !rules.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        Text("Auto-approving:").font(.caption).foregroundStyle(Theme.text3)
                        ForEach(rules) { r in
                            Button { Task { try? await state.api?.revokeChatRule(agentId: agentId, id: r.id); await refetch() } } label: {
                                Text("\(r.label) \u{2715}").font(.caption).lineLimit(1).padding(.horizontal, 10).padding(.vertical, 4)
                                    .background(Theme.surface2, in: Capsule())
                            }
                            .buttonStyle(.plain).foregroundStyle(Theme.text2)
                            .accessibilityLabel("Stop auto-approving \(r.label)")
                        }
                    }.padding(.horizontal, 16).padding(.vertical, 6)
                }
            }
        }
        .task(id: "\(agentId)-\(approvedCount)") { await refetch() }
    }

    private func refetch() async { rules = (try? await state.api?.chatRules(agentId: agentId)) ?? [] }
}
