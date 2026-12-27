import BoathouseKit
import SwiftUI

/// Delegate and watch work: coding sessions (on a chosen machine), crew missions, crews and background workers, with status and Stop.
/// Routes that refuse a limited phone token (403) say so in plain words; pair with an owner code for full control.
struct WorkView: View {
    @Environment(AppState.self) private var state
    /// The Bots whose coding terminals are listed on top (nil = every Bot).
    var terminalAgents: [String]?
    @State private var terminals: [(agent: String, t: CodingTerminal)] = []
    @State private var sessions: [CodeSessionRow] = []
    @State private var missions: [MissionRow] = []
    @State private var tasks: [TaskItem] = []
    @State private var codeNote: String?
    @State private var missionNote: String?
    @State private var newSession = false
    @State private var newMission = false
    @State private var quick = false
    @State private var query = ""
    @State private var renaming: CodeSessionRow?
    @State private var newTitle = ""
    @State private var snoozing: CodeSessionRow?

    private var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var running: [TaskItem] { tasks.filter { $0.status == "running" } }

    var body: some View {
        List {
            // A search shows only what it searches.
            if !searching {
                terminalsSection
                toolsSection
            }
            codingSection
            if !searching {
                missionsSection
                crewsSection
                workersSection
            }
        }
        .searchable(text: $query, prompt: "Search coding sessions")
        .alert("Rename session", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }), presenting: renaming) { s in
            TextField("Name", text: $newTitle)
            Button("Rename") { rename(s) }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Snooze until", isPresented: Binding(get: { snoozing != nil }, set: { if !$0 { snoozing = nil } }), titleVisibility: .visible, presenting: snoozing) { s in
            snoozeButtons(s)
        }
        .parityChrome("Coding")
        .navigationDestination(for: CodingTerminal.self) { TerminalScreen(terminal: $0, source: state.api ?? PreviewTerminalSource(), limited: state.limited) }
        .refreshable { await load() }
        .task { while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(5)) } }
        .sheet(isPresented: $newSession) { NewCodeSessionSheet { Task { await load() } } }
        .sheet(isPresented: $newMission) { NewMissionSheet { Task { await load() } } }
        .sheet(isPresented: $quick) { QuickComposeSheet() }
    }

    @ViewBuilder private var terminalsSection: some View {
        if !terminals.isEmpty {
            Section("Terminals") {
                ForEach(terminals, id: \.t.id) { row in
                    NavigationLink(value: row.t) {
                        HStack(spacing: 10) {
                            Circle().fill(row.t.live ? Theme.ok : Theme.text3).frame(width: 8, height: 8)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.t.cli).font(.body.weight(.medium))
                                Text([terminalAgents == nil || terminalAgents!.count > 1 ? state.name(of: row.agent) : nil, row.t.title].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private var toolsSection: some View {
        Section {
            Button { quick = true } label: { Label("Send a task to a Bot", systemImage: "paperplane") }
            NavigationLink { PullRequestsView() } label: { Label("Pull requests", systemImage: "arrow.triangle.pull") }
            NavigationLink { WorkflowsView() } label: { Label("Workflows", systemImage: "list.bullet.rectangle") }
            NavigationLink { BrowserWatchListView() } label: { Label("Bot browsers", systemImage: "safari") }
        }
    }

    @ViewBuilder private var codingSection: some View {
        let sections = SessionOrder.sections(sessions, query: query, nowMs: Date().timeIntervalSince1970 * 1000)
        Section {
            if !searching {
                if state.limited { LimitedNote(what: "start, stop or sort coding sessions") }
                else { Button { newSession = true } label: { Label("New coding session", systemImage: "chevron.left.forwardslash.chevron.right") } }
            }
            if let codeNote { Text(codeNote).font(.footnote).foregroundStyle(Theme.warn) }
            if searching && sections.isEmpty { Text("No sessions match.").font(.footnote).foregroundStyle(Theme.text3) }
        } header: { Text("Coding sessions") }
        ForEach(sections) { section in
            Section(section.group.title) {
                ForEach(section.rows) { sessionLink($0) }
            }
        }
    }

    private func sessionLink(_ s: CodeSessionRow) -> some View {
        NavigationLink { CodeSessionView(id: s.id, onChange: { Task { await load() } }) } label: { SessionRow(s: s) }
            .swipeActions(edge: .leading) {
                if sortable(s) {
                    if s.settledAt == nil { pinButton(s).tint(Theme.info) }
                    unreadButton(s)
                }
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if sortable(s) {
                    if s.isActive { Button("Stop", role: .destructive) { stop(s) } }
                    if !s.live { settleButton(s) }
                    if s.settledAt == nil {
                        Button { snoozing = s } label: { Label("Snooze", systemImage: "moon.zzz") }.tint(Theme.warn)
                    }
                }
            }
            .contextMenu {
                if sortable(s) { sessionMenu(s) }
            }
    }

    /// Stop, pin, snooze, rename and settle: not on a linked server's session (none of them go through this server), nor from a phone with limited access.
    private func sortable(_ s: CodeSessionRow) -> Bool { s.peer == nil && !state.limited }

    @ViewBuilder private func sessionMenu(_ s: CodeSessionRow) -> some View {
        if s.settledAt == nil {
            pinButton(s)
            Menu { snoozeButtons(s) } label: { Label("Snooze", systemImage: "moon.zzz") }
        }
        Button { newTitle = s.title; renaming = s } label: { Label("Rename", systemImage: "pencil") }
        unreadButton(s)
        if !s.live { settleButton(s) }
        if s.isActive { Button(role: .destructive) { stop(s) } label: { Label("Stop", systemImage: "stop.circle") } }
    }

    private func pinButton(_ s: CodeSessionRow) -> some View {
        let on = s.pinnedAt != nil
        return Button { act("pin sessions") { try await $0.codeSetPinned(s.id, !on) } } label: { Label(on ? "Unpin" : "Pin", systemImage: on ? "pin.slash" : "pin") }
    }

    private func unreadButton(_ s: CodeSessionRow) -> some View {
        let on = s.isUnread
        return Button { act("mark sessions") { try await $0.codeSetUnread(s.id, !on) } } label: { Label(on ? "Mark read" : "Mark unread", systemImage: on ? "envelope.open" : "envelope.badge") }
    }

    private func settleButton(_ s: CodeSessionRow) -> some View {
        let on = s.settledAt != nil
        return Button { act("settle sessions") { try await $0.codeSetSettled(s.id, !on) } } label: { Label(on ? "Bring back" : "Settle", systemImage: on ? "tray.and.arrow.up" : "checkmark.circle") }
    }

    @ViewBuilder private func snoozeButtons(_ s: CodeSessionRow) -> some View {
        if let until = s.snoozedUntil, until > Date().timeIntervalSince1970 * 1000 {
            Button("Wake now") { act("snooze sessions") { try await $0.codeSnooze(s.id, until: nil) } }
        }
        ForEach(SnoozePreset.allCases) { p in
            if p.until(now: Date()) != nil {
                Button(p.label) {
                    // Worked out again at the tap: the menu may have been open a while.
                    if let until = p.until(now: Date()) { act("snooze sessions") { try await $0.codeSnooze(s.id, until: until) } }
                }
            }
        }
    }

    private func rename(_ s: CodeSessionRow) {
        let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty { act("rename sessions") { try await $0.codeRename(s.id, title: title) } }
    }

    private func act(_ what: String, _ f: @escaping (BoathouseAPI) async throws -> Void) {
        guard state.canWrite else { state.show("You are offline. Try again when you are back at the dock."); return }
        Task {
            guard let api = state.api else { return }
            do { try await f(api); await load() } catch { state.fail(error, doing: what) }
        }
    }

    @ViewBuilder private var missionsSection: some View {
        Section {
            Button { newMission = true } label: { Label("New mission", systemImage: "flag") }.disabled(state.crews.crews.isEmpty).opacity(state.crews.crews.isEmpty ? 0.4 : 1)
            if let missionNote { Text(missionNote).font(.footnote).foregroundStyle(Theme.text3) }
            ForEach(missions.filter(\.isOpen)) { m in MissionRowView(m: m, crew: state.crew(m.crewId)?.name) { await load() } }
        } header: { Text("Missions") } footer: { Text("A crew goal that runs over days. The lead drafts a plan; plan and review cards come to Needs you." + (state.crews.crews.isEmpty ? " Make a crew first." : "")) }
    }

    @ViewBuilder private var crewsSection: some View {
        if !state.crews.crews.isEmpty {
            Section("Crews") {
                ForEach(state.crews.crews) { c in
                    HStack {
                        Button { state.open(.crew(c.id)) } label: { Text(c.name).foregroundStyle(Theme.text) }
                        Spacer()
                        Button(role: .destructive) { Task { await state.stopCrew(c.id) } } label: { Text("Stop").tapTarget() }.buttonStyle(.borderless).disabled(!state.canWrite)
                    }
                }
            }
        }
    }

    @ViewBuilder private var workersSection: some View {
        Section("Background workers") {
            if running.isEmpty { Text("Nothing running.").font(.footnote).foregroundStyle(Theme.text3) }
            ForEach(running) { t in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.title).lineLimit(1)
                        Text(state.name(of: t.agentId)).font(.caption).foregroundStyle(Theme.text3)
                    }
                    Spacer()
                    Pill(text: t.kind == "cli" ? "Coding" : (t.kind ?? "Task").capitalized, tone: .info)
                    Button(role: .destructive) { Task { await state.attempt { _ = try await state.api?.cancelTask(t.id) }; await load() } } label: { Text("Stop").tapTarget() }.buttonStyle(.borderless)
                }
            }
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        do { sessions = try await api.codeSessions(); codeNote = nil } catch { codeNote = error is APIError && (error as? APIError) == .notFound(nil) ? nil : Visibility.errorText(error.localizedDescription) }
        do { missions = try await api.missions(); missionNote = nil }
        catch { missionNote = OwnerOnly.message(error, doing: "see missions") ?? ((error as? APIError).map { if case .notFound = $0 { return "Missions are not turned on for this server." }; return Visibility.errorText($0.localizedDescription) } ?? nil) }
        tasks = (try? await api.tasks()) ?? tasks
        let ids = terminalAgents ?? state.agents.filter { $0.kind == "bot" && $0.archived != true }.map(\.id)
        var rows: [(agent: String, t: CodingTerminal)] = []
        for id in ids { for t in (try? await api.terminals(agentId: id)) ?? [] { rows.append((id, t)) } }
        terminals = rows
    }

    private func stop(_ s: CodeSessionRow) {
        Task {
            do { try await state.api?.codeStop(s.id); await load() } catch { state.fail(error, doing: "stop coding sessions") }
        }
    }
}

private struct SessionRow: View {
    @Environment(AppState.self) private var state
    let s: CodeSessionRow
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                if s.pinnedAt != nil { Image(systemName: "pin.fill").font(.caption).foregroundStyle(Theme.text3).accessibilityLabel("Pinned") }
                Text(s.title).lineLimit(1).foregroundStyle(Theme.text)
                Spacer()
                Pill(text: s.stateLabel, tone: s.state == "failed" ? .bad : s.needsYou ? .warn : s.isActive ? .ok : .plain)
            }
            let where_ = nameOr(s.machineLabel, state.machineName(s.machineId))
            Text([where_.isEmpty ? nil : "on " + where_, s.step].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
        }
    }
}

private struct MissionRowView: View {
    @Environment(AppState.self) private var state
    let m: MissionRow
    let crew: String?
    let reload: () async -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(m.title).lineLimit(1)
                Spacer()
                Pill(text: m.statusLabel, tone: m.status == "needs_you" || m.status == "review_plan" ? .warn : m.status == "running" ? .ok : .plain)
            }
            Text([crew, m.progress, m.spentUsd.map { String(format: "$%.2f", $0) }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.text3)
            if let n = m.need { Text(n.text).font(.footnote).foregroundStyle(Theme.text2) }
            HStack {
                if m.status == "planning" && (m.plan ?? []).isEmpty == false { act("Start", "start") }
                if m.canPause { act("Pause", "pause") }
                if m.canResume { act("Resume", "resume") }
                if m.status == "review_plan" || m.status == "needs_you" { Button { state.open(.crew(m.crewId)) } label: { Text("Open crew").tapTarget() }.buttonStyle(.borderless) }
                Spacer()
                act("Stop", "stop", destructive: true)
            }.font(.footnote)
        }
    }
    private func act(_ title: String, _ action: String, destructive: Bool = false) -> some View {
        Button(role: destructive ? .destructive : nil) {
            Task {
                do { try await state.api?.missionAction(m.id, action) } catch { state.fail(error, doing: "control missions") }
                await reload()
            }
        } label: { Text(title).tapTarget() }.buttonStyle(.borderless).disabled(!state.canWrite)
    }
}

/// Watch one session: transcript with tool rows, the per-call approval card, and a composer (P05a).
/// Live over the events stream (`events/stream`, reconnecting); the session row and the waiting card are polled. The Mac stays the owner of the session.
struct CodeSessionView: View {
    @Environment(AppState.self) private var state
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let id: String
    var onChange: () -> Void = {}
    @State private var row: CodeSessionRow?
    @State private var events: [CodeEvent] = []
    @State private var approval: ApprovalBody?
    @State private var text = ""
    @State private var busy = false
    @State private var queuedNote = false
    @State private var partial: String?
    @State private var models: [CodeEngineModels] = []
    @State private var stream: EventStream?
    @State private var live = false
    @State private var seqBox = SeqBox()
    /// The unread mark already cleared, so a refused or slow call is not repeated every poll.
    @State private var readMark: Double?

    var body: some View {
        VStack(spacing: 0) {
            if let s = row { header(s) }
            transcript
            composer
        }
        .background(Theme.bg).navigationTitle(row?.title ?? "Session").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let s = row {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        if s.peer == nil { // a linked server's files, diffs and terminal are its own computer's: the phone does not reach them through this server
                            NavigationLink { CodeReviewView(id: id, canSend: s.canSend) } label: { Label("Review changes", systemImage: "plus.forwardslash.minus") }
                            NavigationLink { CodeFilesView(id: id) } label: { Label("Files", systemImage: "folder") }
                            Button { state.terminals = ScreenRoute(id: s.agentId) } label: { Label("Open terminal", systemImage: "terminal") }
                        }
                        if s.isActive {
                            Button("Interrupt (keep session)") { run { try await $0.codeInterrupt(id) } }
                            if s.peer == nil, !state.limited { Button("Stop session", role: .destructive) { run { try await $0.codeStop(id) } } }
                        }
                    } label: { Image(systemName: "ellipsis.circle") }
                }
            }
        }
        .task { startStream(); while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(live ? 4 : 2)) } }
        .onDisappear { stream?.stop(); stream = nil; live = false }
    }

    private var rows: [CodeRow] { CodeTranscript.rows(events) }

    private func header(_ s: CodeSessionRow) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(s.stateLabel).font(.footnote.weight(.semibold)).foregroundStyle(s.needsYou ? Theme.warn : s.state == "failed" ? Theme.bad : Theme.text2)
                let w = nameOr(s.peer?.label ?? s.machineLabel, state.machineName(s.machineId))
                if !w.isEmpty { Text(w).font(.footnote).foregroundStyle(Theme.text3) }
                if let b = s.branch { Text(b).font(.footnote.monospaced()).foregroundStyle(Theme.text3).lineLimit(1) }
                Spacer()
                modelChip(s)
            }
            if let step = s.step, s.state == "running" { Text(step).font(.footnote).foregroundStyle(Theme.text2).lineLimit(1) }
            let waiting = rows.filter(\.queued).count
            if waiting > 0 {
                HStack(spacing: 8) {
                    Text("\(waiting) queued").font(.footnote).foregroundStyle(Theme.text3)
                    Button { run { try await $0.codeSendHeld(id) } } label: { Text("Send now").tapTarget() }.font(.footnote.weight(.semibold))
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The model chip is a switcher for Claude Code and Codex sessions (the server refuses the others with its own words); the effort rides along.
    @ViewBuilder private func modelChip(_ s: CodeSessionRow) -> some View {
        let label = Text(s.model ?? "Model").font(.caption2.weight(.medium)).padding(.horizontal, 8).padding(.vertical, 3).background(Theme.surface2, in: Capsule()).foregroundStyle(Theme.text2)
        let engine = s.engine ?? "claude-code"
        let list = models.first { $0.id == engine }?.models ?? []
        if s.isActive && s.state != "queued" && (engine == "claude-code" || engine == "codex") && !list.isEmpty {
            Menu {
                Section("Model") {
                    Button("Default") { switchModel(model: "default", effort: nil) }
                    ForEach(list) { m in Button { switchModel(model: m.id, effort: nil) } label: { if s.model == m.id { Label(m.label, systemImage: "checkmark") } else { Text(m.label) } } }
                }
                Section("Effort") { ForEach(codeEfforts, id: \.self) { e in Button(e.capitalized) { switchModel(model: nil, effort: e) } } }
            } label: { label.tapTarget() }
        } else if s.model != nil { label }
    }

    private var transcript: some View {
        let rows = self.rows
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if rows.isEmpty && partial == nil { Text(row == nil ? "" : "Nothing yet.").font(.footnote).foregroundStyle(Theme.text3).frame(maxWidth: .infinity).padding(.top, 40) }
                    ForEach(rows) { r in
                        CodeRowView(row: r, sessionId: id, onEdit: { edit($0) }, onRemove: { remove($0) }).id(r.id)
                    }
                    if let p = partial, !p.isEmpty { Text(p).font(.body).foregroundStyle(Theme.text2).frame(maxWidth: .infinity, alignment: .leading).id("partial") }
                    // Claude Code's cards are `folded` (the chat draws none): this view is where they are answered.
                    if let a = approval, a.status == .pending, let s = row {
                        VStack(spacing: 0) { pendingApproval(a, s) }.id("approval")
                    }
                }.padding(.horizontal, 16).padding(.vertical, 8)
            }
            // While one waits, new rows must not push the command off screen.
            .onChange(of: rows.last?.id) { _, last in if let last, approval == nil { proxy.scrollTo(last, anchor: .bottom) } }
            .onChange(of: partial) { _, p in if p != nil, approval == nil { proxy.scrollTo("partial", anchor: .bottom) } }
            .onChange(of: approval?.approvalId) { _, a in if a != nil { Motion.run(Motion.easeOut(Motion.snap), reduce: reduceMotion) { proxy.scrollTo("approval", anchor: .top) } } }
        }
    }

    /// The card draws the exact command and holds Approve back while any of it is out of sight.
    @ViewBuilder private func pendingApproval(_ a: ApprovalBody, _ s: CodeSessionRow) -> some View {
        if let peer = s.peer?.id {
            PeerApprovalCard(approval: a, peer: peer, answered: { Task { await load() } }).id(a.approvalId)
        } else {
            ApprovalCardView(approval: a, agentId: s.agentId).id(a.approvalId) // fresh @State per approval
        }
    }

    private var composer: some View {
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let off = busy || row?.canSend != true || empty || !state.canWrite
        return VStack(alignment: .leading, spacing: 4) {
            if queuedNote { Text("Queued: it goes in when the current step ends.").font(.caption).foregroundStyle(Theme.text3) }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(row?.canSend == true ? "Tell it what to do next" : "Session is not running", text: $text, axis: .vertical).lineLimit(1...5)
                    .padding(.horizontal, 12).padding(.vertical, 8).frame(minHeight: Metrics.tap).background(Theme.surface, in: RoundedRectangle(cornerRadius: 22))
                if row?.state == "running" {
                    // Tap queues behind the turn; the menu steers: "now" cuts the step in flight, "next" goes in when the turn ends.
                    Menu {
                        Button { steer(now: true) } label: { Label("Steer now (cut the step)", systemImage: "arrow.turn.up.right") }
                        Button { steer(now: false) } label: { Label("Steer next (after this turn)", systemImage: "arrow.right.to.line") }
                    } label: { Image(systemName: "arrow.up.circle.fill").font(.title).tapTarget() } primaryAction: { send() }
                    .disabled(off).accessibilityLabel("Send")
                } else {
                    Button { send() } label: { Image(systemName: "arrow.up.circle.fill").font(.title).tapTarget() }.disabled(off).accessibilityLabel("Send")
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    private func startStream() {
        guard stream == nil, let api = state.api else { return }
        let s = api.codeEventStream(id, since: { [box = seqBox] in box.seq }, onFrame: { f in
            Task { @MainActor in apply(f) }
        }, onState: { st in Task { @MainActor in live = st == .connected } })
        stream = s; s.start()
    }

    @MainActor private func apply(_ f: CodeStreamFrame) {
        switch f {
        case .event(let e):
            events = CodeTranscript.merge(events, [e]); seqBox.seq = events.last?.seq ?? 0
            if e.kind == "text" || e.kind == "result" { partial = nil }
        case .partial(let t): partial = t
        case .snapshot: Task { await load(force: true) }
        }
    }

    private func load(force: Bool = false) async {
        guard let api = state.api else { return }
        if let l = try? await api.codeSessions() { row = l.first { $0.id == id } }
        if models.isEmpty, let m = try? await api.codeEngineModels() { models = m }
        if force || !live, let page = try? await api.codeEvents(id, after: events.last?.seq ?? 0), !page.isEmpty { events = CodeTranscript.merge(events, page); seqBox.seq = events.last?.seq ?? 0 }
        approval = row?.state == "waiting" ? ((try? await api.codeApproval(id)) ?? nil) : nil
        // Opening it is reading it, as on desktop. The server takes this from an owner code only.
        if !state.limited, let r = row, r.peer == nil, r.isUnread, r.unreadAt != readMark { readMark = r.unreadAt; try? await api.codeSetUnread(id, false) }
    }

    private func send() {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true
        Task {
            defer { busy = false }
            do { queuedNote = try await state.api?.codeSendQueued(id, text: t) ?? false; text = ""; Haptics.nudge(); await load() } catch { state.fail(error, doing: "message coding sessions") }
        }
    }

    private func steer(now: Bool) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true
        Task {
            defer { busy = false }
            do { try await state.api?.codeSteer(id, text: t, now: now); text = ""; Haptics.nudge(); await load() } catch { state.fail(error, doing: "steer coding sessions") }
        }
    }

    private func switchModel(model: String?, effort: String?) {
        Task {
            do {
                let r = try await state.api?.codeSetModel(id, model: model, effort: effort)
                state.show(r?.applied == "next-turn" ? "Applies from the next turn." : "Switched.")
                await load()
            } catch { state.fail(error, doing: "switch models") }
        }
    }

    /// Take a waiting message back into the composer. 409 = the session read it meanwhile: nothing changes.
    private func edit(_ r: CodeRow) {
        Task {
            do { let back = try await state.api?.codeWithdraw(id, seq: r.id) ?? ""; text = text.isEmpty ? back : text + "\n" + back; await load(force: true) }
            catch { state.show("Already sent: the session read that message.") }
        }
    }

    private func remove(_ r: CodeRow) {
        Task {
            do { _ = try await state.api?.codeWithdraw(id, seq: r.id); await load(force: true) }
            catch { state.show("Already sent: the session read that message.") }
        }
    }

    private func run(_ f: @escaping (BoathouseAPI) async throws -> Void) {
        Task {
            do { if let api = state.api { try await f(api) }; await load(); onChange() } catch { state.fail(error, doing: "control coding sessions") }
        }
    }
}

/// The last seq held, read from the stream's thread-safe `since` closure.
final class SeqBox: @unchecked Sendable {
    private let lock = NSLock()
    private var v = 0
    var seq: Int { get { lock.lock(); defer { lock.unlock() }; return v } set { lock.lock(); v = newValue; lock.unlock() } }
}

/// A linked server's pending approval: answered through this server's relay to the server that owns the session.
struct PeerApprovalCard: View {
    @Environment(AppState.self) private var state
    let approval: ApprovalBody
    let peer: String
    var answered: () -> Void = {}
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(approval.title).font(.subheadline.weight(.semibold))
            let shown = ApprovalDetail.shown(approval)
            let d = shown?.text ?? approval.summary
            if !d.isEmpty { Text(d).font(.footnote.monospaced()).foregroundStyle(Theme.text2) }
            if !ApprovalDetail.canApprove(approval) { Text(ApprovalDetail.cutNote).font(.footnote).foregroundStyle(Theme.warn) }
            HStack {
                Button("Deny", role: .destructive) { answer(.deny) }
                Spacer()
                Button("Approve") { answer(.allowOnce) }.buttonStyle(.borderedProminent).disabled(!ApprovalDetail.canApprove(approval))
            }.controlSize(.large).disabled(busy || approval.actionHash == nil || !state.canWrite)
        }
        .padding(12).background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
    }

    private func answer(_ r: ApprovalResolution) {
        guard let h = approval.actionHash, r == .deny || ApprovalDetail.canApprove(approval) else { return }
        busy = true
        Task {
            defer { busy = false }
            if r != .deny, ApprovalSensitivity.isSensitive(approval), !(await Lock.authenticate(reason: "Approve: \(approval.title)")) { return }
            do { try await state.api?.resolveApproval(approval.approvalId, r, actionHash: h, peer: peer); Haptics.nudge(); answered() }
            catch APIError.notFound { state.show("Already answered."); answered() }
            catch { state.fail(error, doing: "answer this") }
        }
    }
}

/// Start a Claude Code session: Run on (machines by name, offline disabled), folder, prompt.
struct NewCodeSessionSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    var started: () -> Void = {}
    @State private var machines: [CodeMachine] = []
    @State private var machineId: String?
    @State private var repos: [CodeRepoRow] = []
    @State private var repoId: String?
    @State private var engines: [CodeEngineRow] = []
    @State private var engine = "claude-code"
    @State private var prompt = ""
    @State private var note: String?
    @State private var busy = false
    @State private var browsing = false

    private var machine: CodeMachine? { machines.first { $0.id == machineId } }
    private var mine: [CodeRepoRow] {
        guard let m = machine else { return [] }
        return repos.filter { $0.machineId == m.id || (m.server == true && ($0.machineId == nil || $0.machineId == "local")) }
    }
    private var ready: [CodeEngineRow] { engines.filter(\.ready) }

    var body: some View {
        NavigationStack {
            Form {
                if let note { Section { Text(note).foregroundStyle(Theme.warn) } }
                Section("Run on") {
                    ForEach(machines) { m in
                        Button { machineId = m.id; repoId = nil; Task { await loadEngines() } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.label).foregroundStyle(m.selectable ? Theme.text : Theme.text3)
                                    Text(m.subtitle).font(.caption).foregroundStyle(m.selectable ? Theme.ok : Theme.text3)
                                }
                                Spacer()
                                if machineId == m.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                            }
                        }.disabled(!m.selectable)
                    }
                }
                Section("Folder") {
                    ForEach(mine) { r in
                        Button { repoId = r.id } label: {
                            HStack { VStack(alignment: .leading) { Text(r.label).foregroundStyle(Theme.text); Text(r.path).font(.caption).foregroundStyle(Theme.text3).lineLimit(1) }; Spacer(); if repoId == r.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) } }
                        }
                    }
                    Button { browsing = true } label: { Label("Browse folders on \(machine?.label ?? "machine")…", systemImage: "folder") }.disabled(machine == nil)
                }
                if ready.count > 1 {
                    Section("Agent") { Picker("Agent", selection: $engine) { ForEach(ready) { Text($0.label).tag($0.id) } } }
                } else if let e = engines.first(where: { !$0.ready }), ready.isEmpty { Section { Text(e.hint ?? "\(e.label) is not ready on this machine.").foregroundStyle(Theme.warn) } }
                Section("Task") { TextEditor(text: $prompt).frame(minHeight: 120) }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("New coding session").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Start") { start() }.disabled(busy || repoId == nil || machineId == nil || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !state.canWrite)
                }
            }
            .sheet(isPresented: $browsing) { FolderBrowser(machineId: machineId) { path in Task { await add(path) } } }
            .task { await load() }
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        do {
            let r = try await api.codeMachines()
            machines = r.machines; machineId = r.initialChoice
            repos = (try? await api.codeRepos()) ?? []
            await loadEngines()
        } catch { note = OwnerOnly.text(error, doing: "start coding sessions") }
    }

    private func loadEngines() async {
        engines = (try? await state.api?.codeEngines(machineId: machineId)) ?? []
        if !ready.contains(where: { $0.id == engine }), let f = ready.first { engine = f.id }
    }

    private func add(_ path: String) async {
        do { let id = try await state.api?.codeAddRepo(path: path, machineId: machine?.server == true ? nil : machineId); repos = (try? await state.api?.codeRepos()) ?? repos; repoId = id }
        catch { note = OwnerOnly.text(error, doing: "add folders") }
    }

    private func start() {
        guard let repoId, let machineId else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                _ = try await state.api?.codeStart(CodeStartReq(repoId: repoId, machineId: machineId, engine: engine, prompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines)))
                started(); state.show("Session started on \(machine?.label ?? "the machine")."); dismiss()
            } catch { note = OwnerOnly.text(error, doing: "start coding sessions") }
        }
    }
}

/// One folder of a machine at a time; "Use this folder" approves it as a repo.
struct FolderBrowser: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let machineId: String?
    let pick: (String) -> Void
    @State private var res: CodeBrowseRes?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let error { Text(error).foregroundStyle(Theme.warn) }
                if let r = res {
                    Section { Text(r.path).font(.footnote).foregroundStyle(Theme.text3) }
                    if let p = r.parent { Button { Task { await open(p) } } label: { Label("Up", systemImage: "arrow.up") } }
                    ForEach(r.dirs) { d in
                        Button { Task { await open(r.path.hasSuffix("/") ? r.path + d.name : r.path + "/" + d.name) } } label: {
                            Label(d.name, systemImage: d.repo ? "externaldrive.badge.checkmark" : "folder").foregroundStyle(Theme.text)
                        }
                    }
                } else if error == nil { ProgressView() }
            }
            .navigationTitle("Choose a folder").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Use this folder") { if let r = res { pick(r.path); dismiss() } }.disabled(res == nil) }
            }
            .safeAreaInset(edge: .bottom) { if let r = res, !r.repo { Text("Not a git folder: works in place, no branches or pull requests").font(.caption).foregroundStyle(Theme.text3).padding(8) } }
            .task { await open(nil) }
        }
    }

    private func open(_ path: String?) async {
        do { res = try await state.api?.codeBrowse(machineId: machineId, path: path); error = nil }
        catch { self.error = OwnerOnly.text(error, doing: "browse folders") }
    }
}

struct NewMissionSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    var created: () -> Void = {}
    @State private var crewId = ""
    @State private var goal = ""
    @State private var doneWhen = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Crew") { Picker("Crew", selection: $crewId) { ForEach(state.crews.crews) { Text($0.name).tag($0.id) } } }
                Section("Goal") { TextEditor(text: $goal).frame(minHeight: 90) }
                Section("Done when") { TextField("The evidence that ends it", text: $doneWhen, axis: .vertical).lineLimit(1...4) }
                if let error { Section { Text(error).foregroundStyle(Theme.warn) } }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("New mission").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        busy = true
                        Task {
                            defer { busy = false }
                            do { _ = try await state.api?.createMission(MissionCreate(crewId: crewId, goal: goal.trimmingCharacters(in: .whitespacesAndNewlines), doneWhen: doneWhen.trimmingCharacters(in: .whitespacesAndNewlines))); created(); dismiss() }
                            catch { self.error = OwnerOnly.text(error, doing: "create missions") }
                        }
                    }.disabled(busy || crewId.isEmpty || goal.trimmingCharacters(in: .whitespaces).isEmpty || doneWhen.trimmingCharacters(in: .whitespaces).isEmpty || !state.canWrite)
                }
            }
            .onAppear { if crewId.isEmpty { crewId = state.crews.crews.first?.id ?? "" } }
        }
    }
}
