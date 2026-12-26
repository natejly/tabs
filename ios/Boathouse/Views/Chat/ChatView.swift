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
    @State private var atBottom = true
    /// Follow the newest message until the owner drags the list; reaching the bottom again re-pins.
    @State private var pinned = true
    @State private var revealed = false
    @State private var settle: Task<Void, Never>?
    @State private var settling = false
    /// Owner messages created before this (less desktop's replay slack) are history, never a send.
    @State private var openedAt = Date().timeIntervalSince1970 * 1000
    /// While a send's scroll glides to the bottom, re-aims animate with it.
    @State private var jumpEnds = Date.distantPast
    @State private var showCrewSettings = false
    @State private var approvalRoute: ApprovalSheetRoute?
    @State private var dismissedApprovals: Set<String> = []
    @AppStorage("ipad-inspector") private var inspector = false
    @State private var confirmStop = false
    @State private var showDetails = false
    @State private var showModel = false
    @State private var showPerms = false
    @State private var controls = BotControls()
    @State private var showThreads = false
    @State private var confirmFresh = false
    /// This Bot's tasks, polled: children still running after the main turn ended keep the shimmer up.
    @State private var childTasks: [TaskItem] = []
    @State private var arrivals = ArrivalBox()
    /// The message a link or quote jumped to, tinted while desktop's .entry-flash holds.
    @State private var flash: String?
    @State private var flashFade: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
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
        let blank = queued.isEmpty && state.freshBlank(id)
        let visible: [Entry] = list.filter { !Typing.hidden($0) }
        let marks: [String: SpeakerRuns.Mark] = isCrew ? SpeakerRuns.marks(visible) : [:]
        let runs: [String: Bubbles.Mark] = state.bubbles ? Bubbles.runs(visible) : [:]
        let breaks: [String: Double] = state.bubbles ? Bubbles.timestampBreaks(visible) : [:]
        let typers: [String] = typing(list)
        let statusers: [String] = statusing(list)
        // A Bot's chat: its crewmate shows only while it works (desktop `Presence`), never on finished replies.
        let working: AgentStatus = isCrew ? .idle : WorkingPresence.status(agent?.status ?? .idle, list: list)
        let busy = WorkingPresence.shows(working)
        let childLine: String? = (isCrew || busy) ? nil : Typing.childStatus(childTasks, agentId: id)
        let entering = arrivals.note(id, list, load: state.transcriptLoads[id])
        let ownerSend = ScrollFollow.ownerSend(list, openedAtMs: openedAt)
        // Named steps, not one long chain: the compiler gives up on expressions that grow too large.
        let thread = VStack(spacing: 0) {
            ScrollViewReader { proxy in
                let feed = ScrollView {
                    LazyVStack(spacing: Metrics.gap) {
                        // Just cleared (`blank`): no reveal row or empty-state copy until the new topic has a message.
                        if blank {
                            EmptyView()
                        } else if state.earlierHidden(id) {
                            earlierButton("Show earlier messages") { pinned = false; state.revealEarlier(id) }
                        } else if !raw.isEmpty {
                            earlierButton("Load earlier messages") { pinned = false; Task { await state.loadOlder(id) } }
                        }
                        if let err = state.transcriptErrors[id] {
                            LoadNote(error: err, empty: nil, retry: { Task { await state.loadTranscript(id) } })
                        } else if !blank, visible.isEmpty, queued.isEmpty {
                            emptyNote
                        }
                        ForEach(visible) { e in
                            entryRow(e, raw: raw, marks: marks, run: runs[e.entryId], stamp: breaks[e.entryId], rise: entering.contains(e.entryId), proxy: proxy).id(e.entryId)
                        }
                        ForEach(Array(queued.enumerated()), id: \.element.messageId) { i, item in
                            OutboxBubble(item: item, sending: state.outboxSending.contains(item.messageId)).padding(.top, i > 0 ? -6 : 0) // 2pt apart, like a run of bubbles
                        }
                        ForEach(typers, id: \.self) { who in typingRow(who) }
                        ForEach(statusers, id: \.self) { who in statusRow(who) }
                        // Desktop drops in the row at once and fades it out when the turn ends.
                        if busy { presenceRow(working).transition(.asymmetric(insertion: .identity, removal: .opacity)) }
                        if let childLine { StatusShimmer(text: childLine).frame(maxWidth: .infinity, alignment: .leading) }
                        Color.clear.frame(height: 1).id("bottom")
                            .onAppear { atBottom = true; pinned = true }.onDisappear { atBottom = false }
                    }
                    .padding(.horizontal, Metrics.gutter).padding(.vertical, 8)
                    // Desktop .presence: opacity over --dur-hover on --ease-out; none with Reduce Motion.
                    .animation(reduceMotion ? nil : Motion.easeOut(Motion.hover), value: busy)
                }
                .scrollDismissesKeyboard(.interactively)
                // Open at the newest message, and stay pinned there as late messages and images grow the content.
                .defaultScrollAnchor(.bottom)
                .modifier(PinBottomOnResize())
                .opacity(revealed || list.isEmpty ? 1 : 0)
                .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { _ in pin(false) })
                feed
                // Any row edited (a streamed or grown reply) can push the bottom down.
                .onChange(of: stamp) { _, _ in follow(proxy) }
                .modifier(OnContentHeight { follow(proxy) })
                // The keyboard opening or closing resizes the visible area; keep the newest in view while following.
                // Height and bottom inset: keyboard avoidance can move either.
                .onGeometryChange(for: CGSize.self, of: { CGSize(width: $0.size.height, height: $0.safeAreaInsets.bottom) }) { _ in follow(proxy) }
                // Desktop: sending jumps back to the newest, even when scrolled up. The tick fires at once (before
                // the upload or the server echo); the echo covers a send from another device.
                .onChange(of: state.sends[id] ?? 0) { _, _ in jumpToNewest(proxy) }
                .onChange(of: ownerSend) { _, new in if new != nil { jumpToNewest(proxy) } }
                .onChange(of: queued.count) { _, _ in pinned = true; follow(proxy) }
                .onChange(of: list.count) { _, _ in focusIfNeeded(proxy, list); follow(proxy) }
                .onChange(of: state.transcriptLoads[id]) { _, _ in follow(proxy) }
                .onAppear { focusIfNeeded(proxy, list); follow(proxy) }
                .onDisappear { stopSettle() }
                // Desktop .chat-jump: shows and hides without motion, and jumps straight to the newest (no smooth scroll).
                .overlay(alignment: .bottom) {
                    if !atBottom { jumpButton(proxy) }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    // The composer grows with its text, a reply quote or attachments, and shrinks when a send clears it.
                    ComposerView(agentId: id, isCrew: isCrew, reply: $reply)
                        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { _ in follow(proxy) }
                }
            }
        }
        .background(Theme.bg)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarRole(.editor) // the system back button, with no back text
        .toolbar { chatToolbar }
        .modifier(ChatHaptics(sends: state.sends[id] ?? 0, card: sheetCandidate))
        thread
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
        .sheet(isPresented: $showDetails) { BotDetailsView(agentId: id, controls: controls) }
        .sheet(isPresented: $showModel, onDismiss: { Task { await controls.load(state, agentId: id) } }) { ModelPickerSheet(agentId: id, controls: controls) }
        .sheet(isPresented: $showPerms) { PermissionsSheet(agentId: id) }
        .task(id: id) {
            guard !isCrew else { return }
            await controls.load(state, agentId: id)
            #if DEBUG
            let a = ProcessInfo.processInfo.arguments
            if a.contains("-uiPreviewModels") { try? await Task.sleep(for: .milliseconds(600)); showModel = true }
            if a.contains("-uiPreviewPerms") { try? await Task.sleep(for: .milliseconds(600)); showPerms = true }
            if a.contains("-uiPreviewDetails") { try? await Task.sleep(for: .milliseconds(600)); showDetails = true }
            #endif
        }
        .sheet(isPresented: $showThreads) { PastThreadsView(agentId: id) }
        .confirmationDialog("Start fresh?", isPresented: $confirmFresh, titleVisibility: .visible) {
            Button("Start fresh") { Task { await state.startFresh(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The Bot starts a new conversation. The old one stays under Past threads.") }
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
    private func entryRow(_ e: Entry, raw: [Entry], marks: [String: SpeakerRuns.Mark], run: Bubbles.Mark?, stamp: Double?, rise: Bool, proxy: ScrollViewProxy) -> some View {
        let (quote, tag) = extras(e, raw)
        let row = EntryRow(entry: e, agentId: id, quote: quote, tag: tag, run: run, rise: rise, reply: $reply, viewing: $viewing) { entryId in
            jump(to: entryId, proxy)
        }.equatable()
        let body = Group { if let m = marks[e.entryId] { SpeakerRow(mark: m, agent: state.agent(m.speaker)) { row } } else { row } }
            .entryFlash(flash == e.entryId)
        // A run of bubbles sits 2pt apart (the stack gap is 8); a stamp above a group opens a new one.
        VStack(spacing: Metrics.gap) {
            if let stamp { Text(RowTime.stamp(stamp)).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity).padding(.top, 4) }
            body
        }
        .padding(.top, run?.joinsPrevious == true && stamp == nil ? -6 : 0)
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

    /// Crew chats: the speaker's name and avatar over its dots (one row per Bot typing).
    private func typingRow(_ who: String) -> some View {
        SpeakerRow(mark: SpeakerRuns.Mark(speaker: who, first: true, last: true), agent: state.agent(who)) { TypingBubble() }
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Crew chats: the speaker's name and avatar over its status word.
    private func statusRow(_ who: String) -> some View {
        let text = Visibility.presenceLine(state.activity[who]) ?? ((state.agent(who)?.status ?? .idle) == .idle ? "Thinking" : state.agent(who)!.status.call)
        return SpeakerRow(mark: SpeakerRuns.Mark(speaker: who, first: true, last: true), agent: state.agent(who)) { StatusShimmer(text: text) }
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// A Bot's chat (desktop `Presence`): its crewmate and what it is doing, after the transcript, only while it works.
    /// The status is the raised one, so a Bot still streaming while the server says idle looks busy, not asleep.
    private func presenceRow(_ status: AgentStatus) -> some View {
        let a = agent.map { x -> Agent in var c = x; c.status = status; return c }
        return HStack(spacing: 8) {
            BotCrewmate(agent: a, size: 64)
            if let line = WorkingPresence.line(status, activity: state.activity[id]) { StatusShimmer(text: line, font: .subheadline) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("workingPresence")
    }

    /// Crew dots: bots actively outputting tokens. A Bot's chat uses `presenceRow` instead.
    private func typing(_ list: [Entry]) -> [String] {
        guard isCrew, let f = state.crewFloors[id], f.running else { return [] }
        return Typing.crew(thinking: f.thinking, list: list)
    }

    /// Crew shimmer: bots active but not yet outputting tokens.
    private func statusing(_ list: [Entry]) -> [String] {
        guard isCrew, let f = state.crewFloors[id], f.running else { return [] }
        return Typing.statusCrew(thinking: f.thinking, list: list)
    }

    private static let signposter = OSSignposter(subsystem: "app.boathouse", category: "perf")

    private func stopSettle() { settle?.cancel(); settling = false }

    private func pin(_ on: Bool) { pinned = on; if !on { stopSettle(); revealed = true } }

    /// Jump to the bottom while pinned, then again after LazyVStack measures real row heights and images or
    /// markdown finish laying out: one `scrollTo` lands short on estimated heights. Reveal after the last jump.
    private func follow(_ proxy: ScrollViewProxy) {
        guard ScrollFollow.action(pinned: pinned, sent: false, focusing: state.focusEntry != nil) == .follow,
              !(state.entries[id] ?? []).isEmpty || state.outbox.contains(where: { $0.agentId == id }) else { return }
        toBottom(proxy)
    }

    /// The owner sent: re-pin and bring the newest into view from wherever they were, keyboard open or not.
    /// Glides on --ease-out over --dur-spring (the message's own rise); jumps with Reduce Motion.
    private func jumpToNewest(_ proxy: ScrollViewProxy) {
        pinned = true; atBottom = true; revealed = true
        stopSettle()
        if !reduceMotion { jumpEnds = Date().addingTimeInterval(Motion.spring) }
        toBottom(proxy)
    }

    /// Scroll to the bottom now, then again after LazyVStack measures real heights (see `follow`). During a send's glide
    /// every re-aim rides the same animation, so a composer or keyboard resize retargets it instead of cutting it short.
    private func toBottom(_ proxy: ScrollViewProxy) {
        let gliding = { !reduceMotion && Date() < jumpEnds }
        if gliding() { withAnimation(Motion.easeOut(Motion.spring)) { proxy.scrollTo("bottom", anchor: .bottom) } }
        else { proxy.scrollTo("bottom", anchor: .bottom) }
        guard !settling else { return } // a settle run is already going; while streaming the single scrollTo above is enough
        settling = true
        settle = Task { @MainActor in
            for ms in [16, 60, 150, 300, 600, 1000] {
                try? await Task.sleep(for: .milliseconds(ms))
                guard !Task.isCancelled, pinned else { settling = false; return }
                if gliding() { continue } // the glide is landing there already; a hard jump would cut it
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
            jump(to: f, proxy)
            state.focusEntry = nil
            didInitialScroll = true; revealed = true
        } else if !didInitialScroll, !list.isEmpty, state.focusEntry == nil {
            proxy.scrollTo("bottom", anchor: .bottom)
            didInitialScroll = true
        }
    }

    /// Desktop scrollToEntry: centre the message at once (no smooth scroll), then .entry-flash: the tint holds 60% of 2.2s and fades on --ease-out.
    /// Reduce Motion: the jump only, as desktop drops the animation.
    private func jump(to entryId: String, _ proxy: ScrollViewProxy) {
        proxy.scrollTo(entryId, anchor: .center)
        guard !reduceMotion else { return }
        flashFade?.cancel()
        flash = entryId
        flashFade = Task { @MainActor in
            try? await Task.sleep(for: .seconds(Motion.entryFlash * 0.6))
            guard !Task.isCancelled else { return }
            withAnimation(Motion.easeOut(Motion.entryFlash * 0.4)) { flash = nil }
        }
    }

    /// Not drawn (the Bot or crew sits in the middle of the bar); it names the screen for the system and VoiceOver.
    private var title: String { isCrew ? (state.crew(id)?.name ?? "Crew") : state.name(of: id) }

    private func earlierButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).tapTarget() }
            .font(.footnote).foregroundStyle(Theme.text3)
    }

    /// Nothing to show yet: a spinner until the first page arrives, then the empty state.
    @ViewBuilder private var emptyNote: some View {
        if state.transcriptLoads[id] == nil {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 48)
        } else if agent != nil {
            ContentUnavailableView("No messages yet", systemImage: "bubble.left", description: Text("Say something below to start the conversation."))
                .padding(.vertical, 48)
        }
    }

    private func jumpButton(_ proxy: ScrollViewProxy) -> some View {
        Button { proxy.scrollTo("bottom", anchor: .bottom) } label: {
            Image(systemName: "arrow.down").font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                .glassCircle().contentShape(Circle())
        }
        .padding(.bottom, 8)
        .accessibilityLabel("Scroll to latest")
    }

    /// The system bar: back, the Bot (or crew) in the middle, More on the right. The iPad split adds Computer and files.
    @ToolbarContentBuilder private var chatToolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) { header }
        if state.split && !isCrew {
            ToolbarItem(placement: .topBarTrailing) {
                Button { state.screen = ScreenRoute(id: id) } label: { Label("Computer", systemImage: "display") }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { inspector.toggle() } label: { Label("Toggle files", systemImage: "folder") }
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu { moreMenu } label: { Label("More", systemImage: "ellipsis") }
                .accessibilityLabel("More").accessibilityIdentifier("chatMore")
        }
    }

    /// The ⋯ menu: the gateway to everything else for this Bot (a crew gets its own short list).
    @ViewBuilder private var moreMenu: some View {
        if !isCrew {
            Button { showModel = true } label: { Label("Model", systemImage: "cpu"); Text(controls.modelLine(agent)) }
            Button { showPerms = true } label: { Label("Permissions", systemImage: "lock.shield"); Text(controls.permissionsLine(agent, global: state.autonomy)) }
            Divider()
            Button { openLibrary() } label: { Label("Library", systemImage: "books.vertical") }
            Button { state.open(.coding(id)) } label: { Label("Coding", systemImage: "chevron.left.forwardslash.chevron.right") }
            Button { state.screen = ScreenRoute(id: id) } label: { Label("Computer", systemImage: "display") }
            Divider()
            Button { showThreads = true } label: { Label("Past threads", systemImage: "clock.arrow.circlepath") }
            Button { state.open(.botEditor(id)) } label: { Label("Bot settings", systemImage: "gearshape") }
            Button { confirmFresh = true } label: { Label("Start fresh", systemImage: "square.and.pencil") }.disabled(!state.canWrite)
        } else {
            Button { showCrewSettings = true } label: { Label("Crew settings", systemImage: "gearshape") }
            if state.crewFloors[id]?.running == true {
                Button(role: .destructive) { confirmStop = true } label: { Label("Stop crew", systemImage: "stop.circle") }.disabled(!state.canWrite)
            }
            ForEach(crewMembers) { a in Button { state.open(.chat(a.id)) } label: { Label(a.name, systemImage: "person") } }
        }
    }

    /// The Library opens on this Bot's chip.
    private func openLibrary() {
        UserDefaults.standard.set(id, forKey: "library.agentId")
        state.open(.library)
    }

    @ViewBuilder private var header: some View {
        if isCrew {
            crewHeader
        } else {
            Button { showDetails = true } label: { botHeader }
                .buttonStyle(.plain).accessibilityHint("Opens the Bot's details").accessibilityIdentifier("botPill")
        }
    }

    /// Crew title: an overlapping avatar stack (up to 4, then "+N"), the crew's name over "N Bots". Tapping lists the members to open. It is one compact row inside the header, so it never covers the transcript.
    private var crewHeader: some View {
        let shown = Array(crewMembers.prefix(4)), more = crewMembers.count - shown.count
        let sub = "\(crewMembers.count) \(crewMembers.count == 1 ? "Bot" : "Bots")" + (state.crewFloors[id]?.running == true ? " · working" : "")
        return Menu {
            ForEach(crewMembers) { a in Button { state.open(.chat(a.id)) } label: { Label(a.name, systemImage: "person") } }
        } label: {
            HStack(spacing: 10) {
                HStack(spacing: -8) {
                    ForEach(shown) { a in BotCrewmate(agent: a, size: 26, still: true).padding(1).background(Theme.bg, in: Circle()) }
                    if more > 0 { Text("+\(more)").font(.caption2.weight(.semibold)).foregroundStyle(Theme.text2).frame(width: 28, height: 28).background(Theme.surface2, in: Circle()).overlay(Circle().strokeBorder(Theme.bg, lineWidth: 1)) }
                }
                VStack(alignment: .leading, spacing: 0) {
                    Text(state.crew(id)?.name ?? "Crew").font(.headline).foregroundStyle(Theme.text).lineLimit(1)
                    Text(sub).font(.caption2).foregroundStyle(Theme.text3).lineLimit(1)
                }
            }
            .frame(minHeight: 44)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(state.crew(id)?.name ?? "Crew"), " + crewMembers.map(\.name).joined(separator: ", "))
        .accessibilityHint("Lists the crew's members")
        .accessibilityIdentifier("crewMemberStack")
    }

    private var botHeader: some View {
        let status = agent?.status ?? .idle
        let line = status == .idle ? nil : Visibility.presenceLine(state.activity[id])
        return HStack(spacing: 8) {
            BotCrewmate(agent: agent, size: Metrics.headerAvatar)
            VStack(alignment: .leading, spacing: 0) {
                Text(state.name(of: id)).font(.headline).foregroundStyle(Theme.text).lineLimit(1)
                // Only while it works: an idle Bot gets a plain one-line title.
                if status != .idle { Text(status.call + (line.map { " · \($0.prefix(1).lowercased() + $0.dropFirst())" } ?? "")).font(.caption2).foregroundStyle(Theme.text3).lineLimit(1) }
            }
        }
        .frame(minHeight: 44)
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

/// A light tap when the owner sends, a warning when a card needs an answer.
private struct ChatHaptics: ViewModifier {
    let sends: Int
    let card: String?
    func body(content: Content) -> some View {
        content
            .sensoryFeedback(.impact(weight: .light), trigger: sends)
            .sensoryFeedback(trigger: card) { _, new in new == nil ? nil : SensoryFeedback.warning }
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
    let sending: Bool
    var body: some View {
        let bubble = OutboxReconcile.state(item, sending: sending, canWrite: state.banner.canWrite)
        VStack(alignment: .trailing, spacing: 4) {
            HStack(spacing: 6) {
                if case .failed = bubble { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.bad) }
                BubbleText(text: item.text.isEmpty ? "(attachment)" : item.text, mine: true)
                    .opacity(0.75)
            }
            .bubbleWidth(.trailing)
            switch bubble {
            case .sending:
                Text("Sending…").font(.caption).foregroundStyle(Theme.text3)
            case .waiting(let msg):
                Text(msg).font(.caption).foregroundStyle(Theme.text3)
            case .failed(let reason):
                HStack(spacing: 6) {
                    Text("Not delivered").font(.caption).foregroundStyle(Theme.bad)
                    Text("·").font(.caption).foregroundStyle(Theme.text3)
                    Button { Task { await state.retryOutbox(item.messageId) } } label: { Text("Retry").tapTarget() }.font(.caption.weight(.semibold))
                    Text("·").font(.caption).foregroundStyle(Theme.text3)
                    Button(role: .destructive) { Task { await state.deleteOutbox(item.messageId) } } label: { Text("Delete").tapTarget() }.font(.caption.weight(.semibold))
                }
                if let reason {
                    Text(Visibility.surfaceError(reason)).font(.caption2).foregroundStyle(Theme.text3).lineLimit(2).multilineTextAlignment(.trailing)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// Holds `Arrivals` across renders. Noted during body, like desktop's render-time noteArrive, so a reply's first frame already knows it enters.
private final class ArrivalBox {
    private var agentId: String?
    private var arrivals = Arrivals()
    func note(_ agentId: String, _ entries: [Entry], load: Int?) -> Set<String> {
        if agentId != self.agentId { self.agentId = agentId; arrivals = Arrivals() }
        arrivals.note(entries, load: load)
        return arrivals.entering
    }
}

/// iMessage-style typing indicator: three dots in a small grey bubble. Static dots with Reduce Motion.
/// Desktop .typing-bubble i: a 1.2s ease-in-out loop (opacity .35 -> 1 and up 2pt at 30%, back by 60%), each dot .15s behind the last.
/// The loop lives only while the row is on screen, as desktop's does.
struct TypingBubble: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<3, id: \.self) { i in
                let dot = Circle().fill(Theme.text3).frame(width: 7, height: 7)
                // One period: rest, rise (30% of it), fall (30%), rest. The lead and tail rests shift each dot by its delay; no segment is zero-length.
                let p = Motion.typingPeriod, lead = 0.06 + Double(i) * Motion.typingStagger
                if reduceMotion {
                    dot.opacity(0.6)
                } else {
                    dot.keyframeAnimator(initialValue: 0.0) { content, v in
                        content.opacity(0.35 + 0.65 * v).offset(y: -2 * v)
                    } keyframes: { _ in
                        KeyframeTrack {
                            LinearKeyframe(0, duration: lead)
                            LinearKeyframe(1, duration: p * 0.3, timingCurve: .easeInOut)
                            LinearKeyframe(0, duration: p * 0.3, timingCurve: .easeInOut)
                            LinearKeyframe(0, duration: p * 0.4 - lead)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Theme.agentBubble, in: RoundedRectangle(cornerRadius: Metrics.bubbleRadius))
        .accessibilityElement().accessibilityLabel("Typing").accessibilityIdentifier("typingIndicator")
    }
}

/// Port of the desktop `.activity-line.shimmer` and `.status-flip`. Static text-2 with Reduce Motion.
struct StatusShimmer: View {
    let text: String
    var font: Font = .body
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        label
            .id(text) // a new word remounts, so the flip replays and the sweep restarts, like desktop's keyed .status-flip
            .accessibilityElement().accessibilityLabel(text).accessibilityIdentifier("statusShimmer")
    }

    @ViewBuilder private var label: some View {
        let t = Text(text).font(font).lineLimit(1).truncationMode(.tail)
        if reduceMotion {
            t.foregroundStyle(Theme.text2)
        } else {
            t.keyframeAnimator(initialValue: 0.0) { content, p in
                content.foregroundStyle(Self.sweep(p))
            } keyframes: { _ in
                KeyframeTrack {
                    MoveKeyframe(0)
                    LinearKeyframe(1, duration: Motion.shimmerPeriod)
                }
            }
            .modifier(StatusFlip())
        }
    }

    /// Desktop's band: a gradient 2.5x the text's width (text-2, text at its middle, text-2 again 10% either side) sliding from
    /// background-position 100% to 0, so the bright line crosses from a quarter-width before the text to a quarter-width past it.
    private static func sweep(_ p: Double) -> LinearGradient {
        let start = -1.5 * (1 - p)
        return LinearGradient(
            stops: [.init(color: Theme.text2, location: 0.4), .init(color: Theme.text, location: 0.5), .init(color: Theme.text2, location: 0.6)],
            startPoint: UnitPoint(x: start, y: 0.5), endPoint: UnitPoint(x: start + 2.5, y: 0.5)
        )
    }
}

/// Desktop .status-flip: the word swings up from 60 degrees behind its baseline and fades in, 120ms CSS ease-out, once per mount.
private struct StatusFlip: ViewModifier {
    @State private var flat = false
    func body(content: Content) -> some View {
        content
            .rotation3DEffect(.degrees(flat ? 0 : -60), axis: (x: 1, y: 0, z: 0), anchor: .bottom, perspective: 0.5)
            .opacity(flat ? 1 : 0)
            .onAppear { withAnimation(Motion.cssEaseOut(Motion.statusFlip)) { flat = true } }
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
                                    .background(Theme.surface2, in: Capsule()).tapTarget()
                            }
                            .buttonStyle(.plain).foregroundStyle(Theme.text2)
                            .accessibilityLabel("Stop auto-approving \(r.label)")
                        }
                    }.padding(.horizontal, Metrics.gutter)
                }
            }
        }
        .task(id: "\(agentId)-\(approvedCount)") { await refetch() }
    }

    private func refetch() async { rules = (try? await state.api?.chatRules(agentId: agentId)) ?? [] }
}
