import BoathouseKit
import SwiftUI

/// Home ("Bots"): a flat list. Pinned Bots are a row of large avatars, then one section per crew, Unassigned and Hidden.
struct SidebarView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showSettings = false
    @State private var showNewCrew = false
    @State private var showQuick = false
    @State private var showCode = false
    @State private var query = ""
    @State private var collapsed: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "rail-collapsed") ?? [])

    private var rail: RailModel {
        Rail.model(agents: state.agents, crewsState: state.crews, unread: state.unreadAgents.union(state.agents.filter { $0.markedUnread == true }.map(\.id)), nowMs: Date().timeIntervalSince1970 * 1000)
    }

    private func toggle(_ key: String) {
        var next = collapsed
        if next.remove(key) == nil { next.insert(key) }
        Motion.run(Motion.easeOut(Motion.snap), reduce: reduceMotion) { collapsed = next }
        UserDefaults.standard.set(Array(next), forKey: "rail-collapsed")
    }

    /// Main first, then the owner's pins.
    private var pinnedIds: [String] {
        let main = state.agents.first(where: { $0.isMain == true })
        return (main.map { [$0.id] } ?? []) + rail.pinned
    }
    private var pins: [Agent] { pinnedIds.compactMap { state.agent($0) } }

    /// Grouped like the desktop rail: one section per crew (its chat, then its Bots), then Unassigned (everyone else).
    private struct HomeSection: Identifiable { var id: String; var title: String; var crew: Crew?; var bots: [Agent] }
    private var sections: [HomeSection] {
        let r = rail
        var out: [HomeSection] = []
        var inCrew = Set<String>(pinnedIds)
        for t in r.crews {
            let members = t.crew.memberIds.filter { !inCrew.contains($0) }.compactMap { state.agent($0) }.filter { $0.isMain != true && $0.hidden != true && $0.archived != true }
            inCrew.formUnion(members.map(\.id))
            out.append(HomeSection(id: "crew-" + t.crew.id, title: t.crew.name, crew: t.crew, bots: members))
        }
        let rest = r.recent.filter { !inCrew.contains($0) }.compactMap { state.agent($0) }
        if !rest.isEmpty { out.append(HomeSection(id: "recent", title: "Unassigned", crew: nil, bots: rest)) }
        return out
    }

    private var needle: String { query.trimmingCharacters(in: .whitespaces).lowercased() }

    var body: some View {
        @Bindable var s = state
        list
            .navigationTitle("Bots")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { profileButton }
                ToolbarItem(placement: .topBarTrailing) { addMenu }
            }
            .searchable(text: $query, prompt: "Search Bots and crews")
            .refreshable { await state.refresh() }
            .sheet(isPresented: $showSettings) { AppSettingsSheet() }
            .sheet(isPresented: $s.showNewBot) { NewBotSheet() }
            .sheet(isPresented: $showNewCrew) { NewCrewSheet() }
            .sheet(isPresented: $showQuick) { QuickComposeSheet() }
            .sheet(isPresented: $showCode) { NewCodeSessionSheet() }
    }

    private var list: some View {
        List {
            if needle.isEmpty { homeRows } else { searchRows }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder private var searchRows: some View {
        let q = needle
        let agentHits = state.agents.filter { $0.name.lowercased().contains(q) || ($0.role ?? "").lowercased().contains(q) }
        let crewHits = state.crews.crews.filter { $0.name.lowercased().contains(q) }
        ForEach(agentHits) { BotRow(agent: $0).homeRow() }
        ForEach(crewHits) { CrewRow(crew: $0).homeRow() }
        if agentHits.isEmpty && crewHits.isEmpty { ContentUnavailableView.search(text: query).homeRow() }
    }

    @ViewBuilder private var homeRows: some View {
        if state.agents.isEmpty { emptyState.homeRow() }
        pinnedRows
        ForEach(sections) { sec in
            Section {
                if !collapsed.contains(sec.id) {
                    ForEach(sec.bots) { BotRow(agent: $0).homeRow() }
                }
            } header: { sectionHeader(sec.id, sec.title, crew: sec.crew) }
        }
        hiddenSection
    }

    /// Large tiles; at accessibility text sizes names would not fit three across, so they become ordinary rows.
    @ViewBuilder private var pinnedRows: some View {
        let pinned = pins
        if typeSize.isAccessibilitySize {
            ForEach(pinned) { BotRow(agent: $0).homeRow() }
        } else if !pinned.isEmpty {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: Metrics.gap)], spacing: Metrics.gap) {
                ForEach(pinned) { PinnedTile(agent: $0) }
            }
            .homeRow()
        }
    }

    @ViewBuilder private var hiddenSection: some View {
        let un = Rail.unlisted(agents: state.agents)
        if !un.isEmpty {
            Section {
                if !collapsed.contains("hidden") { ForEach(un) { BotRow(agent: $0).homeRow() } }
            } header: { sectionHeader("hidden", "Hidden (\(un.count))") }
        }
    }

    /// No Bots to show: say why (unreachable, still connecting, or truly none) instead of an empty block.
    @ViewBuilder private var emptyState: some View {
        if state.banner.isUnreachable {
            ContentUnavailableView {
                Label("Can't reach \(state.serverName)", systemImage: "wifi.exclamationmark")
            } description: {
                Text("Your Bots will show up when the backend answers.")
            } actions: {
                Button("Retry") { state.retryNow() }.buttonStyle(AccentButtonStyle())
                Button("Backends…") { state.open(.backends) }.buttonStyle(AccentButtonStyle(filled: false))
            }
        } else if state.backendOK == true {
            ContentUnavailableView {
                Label("No Bots yet", systemImage: "bubble.left.and.bubble.right")
            } actions: {
                Button("New Bot") { state.showNewBot = true }.buttonStyle(AccentButtonStyle())
            }
        } else {
            ContentUnavailableView {
                VStack(spacing: Metrics.inner) {
                    ProgressView()
                    Text("Connecting to \(state.serverName)…").font(.subheadline).foregroundStyle(Theme.text3)
                }
            } actions: {
                Button("Backends…") { state.open(.backends) }.buttonStyle(AccentButtonStyle(filled: false))
            }
        }
    }

    /// A section header. A crew's header is the crew: its name opens the crew chat, the chevron collapses, long-press has the crew menu and Move up / Move down.
    private func sectionHeader(_ key: String, _ title: String, crew: Crew? = nil) -> some View {
        Group {
            if let crew { crewHeader(key, title, crew: crew) } else { plainHeader(key, title) }
        }
        .textCase(nil)
        .padding(.horizontal, Metrics.gutter)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.bg)
        .listRowInsets(EdgeInsets())
    }

    private func chevron(_ key: String) -> some View {
        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
            .rotationEffect(.degrees(collapsed.contains(key) ? 0 : 90))
    }

    private func crewHeader(_ key: String, _ title: String, crew: Crew) -> some View {
        let ids = rail.crews.map(\.crew.id), i = ids.firstIndex(of: crew.id) ?? 0
        let unread = state.unreadAgents.contains(crew.id)
        return HStack(spacing: Metrics.tight) {
            HStack(spacing: 6) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text2).lineLimit(1)
                Image(systemName: "bubble.left").font(.caption).foregroundStyle(Theme.text3)
                if unread { Circle().fill(Theme.accent).frame(width: 8, height: 8) }
            }
            .frame(minHeight: Metrics.tap).contentShape(Rectangle())
            .crewActions(crew, moveUp: i > 0 ? { moveCrew(crew.id, by: -1) } : nil, moveDown: i < ids.count - 1 ? { moveCrew(crew.id, by: 1) } : nil,
                         tap: { state.open(.crew(crew.id)) })
            .accessibilityLabel("Open the \(title) crew chat" + (unread ? ", unread" : ""))
            Button { toggle(key) } label: { chevron(key).tapTarget() }
                .buttonStyle(.plain)
                .accessibilityLabel(title + (collapsed.contains(key) ? ", collapsed. Expand" : ", expanded. Collapse"))
            Spacer()
        }
    }

    private func plainHeader(_ key: String, _ title: String) -> some View {
        Button { toggle(key) } label: {
            HStack(spacing: 6) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text3).lineLimit(1)
                chevron(key)
                Spacer()
            }
            .frame(minHeight: Metrics.tap).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title + (collapsed.contains(key) ? ", collapsed" : ", expanded"))
    }

    private func moveCrew(_ id: String, by delta: Int) {
        let layout = state.crews.layout.movingCrew(id, by: delta, crewIds: rail.crews.map(\.crew.id))
        Task { await state.rowAction { _ = try await $0.saveLayout(layout); return nil } }
    }

    private var profileButton: some View {
        Button { showSettings = true } label: {
            Text(state.ownerInitials).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                .frame(width: 32, height: 32).background(Theme.surface2, in: Circle())
                .tapTarget()
                .overlay(alignment: .bottomTrailing) { connectionMark }
                .overlay(alignment: .topTrailing) { waitingCount }
        }
        .accessibilityLabel("Profile and settings, " + (state.banner.message ?? "connected") + (state.approvalBadge > 0 ? ", \(state.approvalBadge) waiting for you" : ""))
    }

    /// Green connected, amber reconnecting; unreachable or unpaired also gets its own symbol, so it does not rest on colour.
    @ViewBuilder private var connectionMark: some View {
        switch state.banner {
        case .none: dot(Theme.ok)
        case .reconnecting: dot(Theme.warn)
        default:
            Image(systemName: "wifi.exclamationmark").font(.caption2.weight(.bold)).foregroundStyle(Theme.bad)
                .padding(2).background(Theme.bg, in: Circle())
        }
    }

    private func dot(_ color: Color) -> some View {
        Circle().fill(color).frame(width: 10, height: 10).overlay(Circle().strokeBorder(Theme.bg, lineWidth: 2)).padding(6)
    }

    @ViewBuilder private var waitingCount: some View {
        if state.approvalBadge > 0 {
            Text("\(state.approvalBadge)").font(.caption2.weight(.bold)).foregroundStyle(Theme.onMate)
                .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16).background(Theme.warn, in: Capsule())
        }
    }

    private var addMenu: some View {
        Menu {
            Button { state.showNewBot = true } label: { Label("New Bot", systemImage: "person.crop.circle.badge.plus") }
            Button { showNewCrew = true } label: { Label("New crew", systemImage: "person.3") }
            Divider()
            Menu {
                Button { showQuick = true } label: { Label("Send a task", systemImage: "paperplane") }
                Button { showCode = true } label: { Label("New coding session", systemImage: "chevron.left.forwardslash.chevron.right") }.disabled(state.limited)
                Button { state.open(.coding(nil)) } label: { Label("Work in progress", systemImage: "list.bullet.rectangle") }
            } label: { Label("Work", systemImage: "hammer") }
        } label: {
            Image(systemName: "plus").tapTarget()
        }
        .accessibilityLabel("New bot, task or session")
    }
}

private extension View {
    /// A flat Home row: no separator, the page shows through.
    func homeRow() -> some View {
        listRowInsets(EdgeInsets(top: 2, leading: Metrics.gutter, bottom: 2, trailing: Metrics.gutter))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

extension AppState {
    /// Opening a hidden or archived Bot puts it back.
    func restoreIfPutAway(_ agent: Agent) {
        guard agent.archived == true || agent.hidden == true else { return }
        Task { await rowAction { if agent.archived == true { try await $0.archiveAgent(agent.id, archived: false) } else { _ = try await $0.updateAgent(agent.id, AgentPatch(hidden: false)) }; return nil } }
    }
}

/// One pinned Bot: a large avatar over its name. A tap opens it, a long press has the Bot menu.
struct PinnedTile: View {
    @Environment(AppState.self) private var state
    let agent: Agent
    @ScaledMetric private var size: CGFloat = 72

    private var unread: Bool { state.unreadAgents.contains(agent.id) || agent.markedUnread == true }
    private var waiting: Bool { agent.status == .waiting || state.pendingList.contains { $0.botId == agent.id } }
    private var selected: Bool { state.split && state.path.first == .chat(agent.id) }

    private var label: String {
        let preview = state.previews[agent.id].map(RowTime.plain) ?? ""
        return "\(agent.name), Pinned, \(preview.isEmpty ? (agent.role ?? "") : preview)" + (waiting ? ", waiting for you" : "") + (unread ? ", unread" : "")
    }

    var body: some View {
        VStack(spacing: Metrics.gap) {
            BotCrewmate(agent: agent, size: size)
                .overlay(alignment: .topTrailing) { mark }
            Text(agent.name).font(.caption).foregroundStyle(Theme.text).lineLimit(1)
        }
        .padding(.vertical, Metrics.gap).padding(.horizontal, Metrics.tight)
        .frame(maxWidth: .infinity)
        .background(selected ? Theme.surface2 : Color.clear, in: RoundedRectangle(cornerRadius: Metrics.cardRadius))
        .contentShape(Rectangle())
        .botActions(agent, tap: {
            state.restoreIfPutAway(agent)
            state.openFromHome(agentId: agent.id)
        })
        .accessibilityLabel(label)
    }

    @ViewBuilder private var mark: some View {
        if waiting {
            Image(systemName: "exclamationmark.circle.fill").font(.body).foregroundStyle(Theme.warn).background(Theme.bg, in: Circle())
        } else if unread {
            Circle().fill(Theme.accent).frame(width: 12, height: 12).overlay(Circle().strokeBorder(Theme.bg, lineWidth: 2))
        }
    }
}

/// A pending approval in the "Needs you" queue: who is asking, the exact command, and Approve / Not now. Approve opens the sheet when lines are hidden or Face ID is needed.
struct NeedsYouCard: View {
    @Environment(AppState.self) private var state
    let pending: PendingApproval
    let answered: (String) -> Void
    @State private var busy = false
    @State private var clipped = true
    @State private var showSheet = false

    var body: some View {
        let agent = state.agent(pending.botId)
        let command = ApprovalDetail.shown(ApprovalBody(pending))?.text
        let sensitive = ApprovalSensitivity.isSensitive(pending)
        let tone = Color(mateOf: agent)
        VStack(alignment: .leading, spacing: 12) {
            Button { state.open(agentId: pending.botId) } label: {
                HStack(spacing: 12) {
                    BotCrewmate(agent: agent, size: 44, fixed: .waiting)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(state.name(of: pending.botId)) · \(AgentStatus.waiting.call)").font(.caption.weight(.semibold)).textCase(.uppercase).foregroundStyle(Theme.text3).lineLimit(1)
                        Text(pending.title).font(.headline).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                        if !pending.summary.isEmpty { Text(pending.summary).font(.subheadline).foregroundStyle(Theme.text3).multilineTextAlignment(.leading) }
                    }
                    Spacer(minLength: 0)
                }
            }.buttonStyle(.plain)
            if let command { ExactCommand(text: command, clipped: $clipped) { showSheet = true } }
            if !pending.canApprove { Text(ApprovalDetail.cutNote).font(.subheadline).foregroundStyle(Theme.text3).multilineTextAlignment(.leading) }
            HStack(spacing: 10) {
                if pending.canApprove {
                    Button {
                        if sensitive || (command != nil && clipped) { showSheet = true } else { answer(.allowOnce, "Approved. \(state.name(of: pending.botId)): \(pending.title)") }
                    } label: { Text("Approve").frame(maxWidth: .infinity, minHeight: Metrics.tap).background(tone, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(Theme.onMate) }
                }
                Button { answer(.deny, "Not now. \(state.name(of: pending.botId)) will not run it.") } label: {
                    Text("Not now").frame(maxWidth: .infinity, minHeight: Metrics.tap).foregroundStyle(Theme.text)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.borderStrong, lineWidth: 1))
                        .contentShape(Rectangle())
                }
            }
            .font(.subheadline.weight(.semibold)).buttonStyle(.plain)
            .disabled(busy || !state.canWrite)
        }
        .padding(14)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Metrics.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Metrics.cardRadius).strokeBorder(tone.opacity(0.53), lineWidth: 1))
        .sheet(isPresented: $showSheet, onDismiss: { Task { await state.refreshApprovals() } }) {
            ApprovalSheet(approvalId: pending.approvalId, agentId: pending.botId, fallback: ApprovalBody(pending), sensitive: sensitive)
        }
    }

    private func answer(_ r: ApprovalResolution, _ line: String) {
        busy = true
        Task {
            if await state.resolvePending(pending, r) { answered(line) }
            busy = false
        }
    }
}

/// Every crew, opening its chat.
struct CrewsListView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if state.crews.crews.isEmpty { Text("No crews yet").font(.subheadline).foregroundStyle(Theme.text3).padding(.top, 40).frame(maxWidth: .infinity) }
                ForEach(state.crews.crews) { CrewRow(crew: $0) }
            }.padding(.horizontal, Metrics.gutter)
        }
        .background(Theme.bg)
        .navigationTitle("Crews").navigationBarTitleDisplayMode(.inline)
    }
}

enum RowTime {
    /// The centered stamp between groups of bubbles: "Today 4:56 PM", "Yesterday 4:56 PM", "Nov 15, 4:56 PM".
    static func stamp(_ ms: Double, now: Date = Date()) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000), cal = Calendar.current
        let t = DateFormatter(); t.timeStyle = .short; t.dateStyle = .none
        if cal.isDateInToday(d) { return "Today " + t.string(from: d) }
        if cal.isDateInYesterday(d) { return "Yesterday " + t.string(from: d) }
        let f = DateFormatter(); f.dateFormat = cal.isDate(d, equalTo: now, toGranularity: .year) ? "MMM d, " : "MMM d yyyy, "
        return f.string(from: d) + t.string(from: d)
    }
    static func label(_ ms: Double?, now: Date = Date()) -> String {
        guard let ms, ms > 0 else { return "" }
        let d = Date(timeIntervalSince1970: ms / 1000), cal = Calendar.current
        let f = DateFormatter()
        if cal.isDateInToday(d) { f.timeStyle = .short; f.dateStyle = .none }
        else if cal.isDateInYesterday(d) { return "Yesterday" }
        else if let days = cal.dateComponents([.day], from: d, to: now).day, days < 7 { f.dateFormat = "EEEE" }
        else { f.dateFormat = "MMM d" }
        return f.string(from: d)
    }
    /// One plain line: markdown stripped, whitespace collapsed (desktop lib/preview.ts).
    static func plain(_ raw: String) -> String {
        raw.replacingOccurrences(of: "```[^\\n]*\\n?", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\[([^\\]]*)\\]\\([^)]*\\)", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "(?m)^\\s{0,3}(#{1,6}|>|[-*+]|\\d+[.)])\\s+", with: "", options: .regularExpression)
            .replacingOccurrences(of: "(\\*\\*|__|\\*|~~|`)", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }
}

/// The home-list row, shared by Bots and Crews: avatar, name and time, then the last message ("Waiting for you: ..." with a hand when it needs the owner). No card, no divider.
struct ChatRow<Avatar: View>: View {
    @Environment(AppState.self) private var state
    @Environment(\.dynamicTypeSize) private var typeSize
    let dest: NavDestination
    let name: String
    let time: Double?
    let subtitle: String
    /// "Waiting for you: <what>" when the owner has to answer.
    var waitingText: String? = nil
    var unread = false
    let open: () -> Void
    @ViewBuilder let avatar: Avatar

    /// Starts "<name>, " always: UI tests find rows that way.
    private var label: String {
        let rest = [RowTime.label(time), waitingText ?? subtitle].filter { !$0.isEmpty }
        return "\(name), " + rest.joined(separator: ", ") + (unread ? ", unread" : "")
    }

    var body: some View {
        Button(action: open) {
            HStack(spacing: Metrics.inner) {
                avatar
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(name).font(.headline).foregroundStyle(Theme.text).lineLimit(1)
                        Spacer(minLength: Metrics.gap)
                        Text(RowTime.label(time)).font(.subheadline).foregroundStyle(Theme.text3).lineLimit(1)
                    }
                    HStack(spacing: Metrics.gap) {
                        preview.font(.subheadline).lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                        Spacer(minLength: 0)
                        if unread { Circle().fill(Theme.accent).frame(width: 10, height: 10) }
                    }
                }
            }
            .padding(.vertical, 6)
            .frame(minHeight: Metrics.tap).contentShape(Rectangle())
            .padding(.horizontal, state.split ? Metrics.gap : 0)
            .background(state.split && state.path.first == dest ? Theme.surface2 : Color.clear, in: RoundedRectangle(cornerRadius: Metrics.cardRadius))
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityLabel(label)
    }

    @ViewBuilder private var preview: some View {
        if let waitingText {
            HStack(spacing: Metrics.tight) {
                Image(systemName: "hand.raised.fill")
                Text(waitingText)
            }.foregroundStyle(Theme.warn)
        } else {
            Text(subtitle).foregroundStyle(Theme.text3)
        }
    }
}

struct BotRow: View {
    @Environment(AppState.self) private var state
    let agent: Agent
    private var pending: PendingApproval? { state.pendingList.first { $0.botId == agent.id } }
    var body: some View {
        ChatRow(dest: .chat(agent.id), name: agent.name, time: agent.lastActiveAt, subtitle: subtitle,
                waitingText: waiting,
                unread: state.unreadAgents.contains(agent.id) || agent.markedUnread == true,
                open: {
                    state.restoreIfPutAway(agent)
                    state.openFromHome(agentId: agent.id)
                }) { BotCrewmate(agent: agent, size: Metrics.rowAvatar) }
            .opacity(agent.hidden == true || agent.archived == true ? 0.6 : 1)
            .botActions(agent)
    }
    private var waiting: String? {
        if let p = pending { return "Waiting for you: " + RowTime.plain(p.title) }
        return agent.status == .waiting ? "Waiting for you" : nil
    }
    private var subtitle: String {
        if let p = state.previews[agent.id], !p.isEmpty { return RowTime.plain(p) }
        return agent.role ?? ""
    }
}

extension View {
    /// The Bot's menu, swipes and the confirmations behind them, shared by the list row and the pinned tile.
    /// A tile passes `tap`: a context menu or swipe on one cell of a list row can take the whole row, a Menu cannot.
    func botActions(_ agent: Agent, tap: (() -> Void)? = nil) -> some View { modifier(BotActions(agent: agent, tap: tap)) }
}

struct BotActions: ViewModifier {
    @Environment(AppState.self) private var state
    let agent: Agent
    var tap: (() -> Void)? = nil

    @ViewBuilder private func held(_ content: Content) -> some View {
        if let tap {
            Menu { menu } label: { content } primaryAction: { tap() }
                .buttonStyle(.plain)
        } else {
            content
                .contextMenu { menu }
                .swipeActions(edge: .leading) { leadingSwipe }
                .swipeActions(edge: .trailing, allowsFullSwipe: false) { trailingSwipe }
        }
    }

    func body(content: Content) -> some View {
        held(content)
            .confirmationDialog("Archive \(agent.name)?", isPresented: Binding(get: { archiveNote != nil }, set: { if !$0 { archiveNote = nil } }), titleVisibility: .visible) {
                Button("Archive") { Task { await state.rowAction { try await $0.archiveAgent(agent.id, archived: true); return "Archived \(agent.name). Bring it back from the Bench." } } }
            } message: { Text("It leaves the rail and the search results. All of its data is kept. \(archiveNote ?? "")") }
            .confirmationDialog("Merge \(agent.name) into…", isPresented: $replacing, titleVisibility: .visible) {
                ForEach(state.agents.filter { $0.id != agent.id && $0.archived != true }) { o in
                    Button(o.name) { Task { await state.rowAction { let r = try await $0.mergeAgent(agent.id, into: o.id); return "Merged \(agent.name) into \(o.name): \(r.files) files, \(r.routines) routines, \(r.memories) memories moved. \(agent.name) is archived." } } }
                }
            } message: { Text("Its files, routines and memories and its crew seats move to the Bot you pick. Then \(agent.name) is archived.") }
            .alert("Delete \(agent.name)?", isPresented: $deleting) {
                Button("Delete", role: .destructive) { Task { await state.rowAction { try await $0.deleteAgent(agent.id); return nil } } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("This can't be undone.") }
    }

    private func toggleUnread() {
        Task { await state.rowAction { _ = try await $0.updateAgent(agent.id, AgentPatch(markedUnread: agent.markedUnread != true)); return nil } }
    }
    private func togglePin() {
        let pinned = state.crews.layout.pins.contains(agent.id)
        Task { await state.rowAction { _ = try await $0.saveLayout(state.crews.layout.pinning(agent.id, !pinned)); return nil } }
    }
    private func toggleHidden() {
        Task { await state.rowAction { _ = try await $0.updateAgent(agent.id, AgentPatch(hidden: agent.hidden != true)); return nil } }
    }
    private func bringBack() {
        Task { await state.rowAction { try await $0.archiveAgent(agent.id, archived: false); return "Brought back \(agent.name)." } }
    }

    @ViewBuilder private var leadingSwipe: some View {
        if agent.isMain != true {
            let pinned = state.crews.layout.pins.contains(agent.id)
            Button { togglePin() } label: { Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") }.tint(Theme.info)
        }
        Button { toggleUnread() } label: { Label(agent.markedUnread == true ? "Read" : "Unread", systemImage: "message.badge") }.tint(Theme.ok)
    }

    @ViewBuilder private var trailingSwipe: some View {
        if agent.isMain != true {
            Button { toggleHidden() } label: { Label(agent.hidden == true ? "Unhide" : "Hide", systemImage: agent.hidden == true ? "eye" : "eye.slash") }
            if agent.archived == true {
                Button { bringBack() } label: { Label("Bring back", systemImage: "arrow.uturn.backward") }.tint(Theme.warn)
            } else {
                Button { Task { await askArchive() } } label: { Label("Archive", systemImage: "archivebox") }.tint(Theme.warn)
            }
        }
    }

    @State private var archiveNote: String?
    @State private var replacing = false
    @State private var deleting = false

    /// Same items and order as the desktop Bot menu (the main Bot only gets Edit and Mark as unread).
    @ViewBuilder private var menu: some View {
        let pinned = state.crews.layout.pins.contains(agent.id)
        Button { state.path.append(.botEditor(agent.id)) } label: { Label("Edit", systemImage: "pencil") }
        Button { toggleUnread() } label: { Label(agent.markedUnread == true ? "Mark as read" : "Mark as unread", systemImage: "circle") }
        if agent.isMain != true {
            Button { togglePin() } label: { Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") }
            Divider()
            Button { toggleHidden() } label: { Label(agent.hidden == true ? "Unhide" : "Hide from sidebar", systemImage: agent.hidden == true ? "eye" : "eye.slash") }
            if agent.archived == true {
                Button { bringBack() } label: { Label("Bring back", systemImage: "arrow.uturn.backward") }
            } else {
                Button { Task { await askArchive() } } label: { Label("Archive…", systemImage: "archivebox") }
            }
            Button { replacing = true } label: { Label("Replace…", systemImage: "sparkles") }
                .disabled(!state.agents.contains { $0.id != agent.id && $0.archived != true })
            Divider()
            Button(role: .destructive) { deleting = true } label: { Label("Delete", systemImage: "trash") }
        }
    }

    private func askArchive() async {
        let names = ((try? await state.api?.routines(agentId: agent.id)) ?? []).filter { $0.paused != true }.map(\.name)
        archiveNote = names.isEmpty ? "No routines will stop." : "These routines will stop: \(names.joined(separator: ", "))."
    }
}

/// A crew as a full row: folder avatar, name, newest crew-thread text, last activity.
struct CrewRow: View {
    @Environment(AppState.self) private var state
    let crew: Crew

    var body: some View {
        let members = crew.memberIds.compactMap { state.agent($0) }
        let p = state.previews[crew.id] ?? ""
        ChatRow(dest: .crew(crew.id), name: crew.name, time: members.compactMap(\.lastActiveAt).max() ?? crew.createdAt,
                subtitle: p.isEmpty ? "\(members.count) \(members.count == 1 ? "Bot" : "Bots")" : RowTime.plain(p),
                unread: state.unreadAgents.contains(crew.id), open: { state.open(.crew(crew.id)) }) { CrewAvatar(members: members, size: Metrics.rowAvatar) }
            .crewActions(crew)
    }
}

extension View {
    /// A crew's context menu and the sheets behind it (Details, Rename, Settings, Ungroup, Delete); `move` adds Move up / Move down.
    /// With `tap` (a section header) it is a Menu that taps through and long-presses to the same items.
    func crewActions(_ crew: Crew, moveUp: (() -> Void)? = nil, moveDown: (() -> Void)? = nil, tap: (() -> Void)? = nil) -> some View {
        modifier(CrewActions(crew: crew, moveUp: moveUp, moveDown: moveDown, tap: tap))
    }
}

struct CrewActions: ViewModifier {
    @Environment(AppState.self) private var state
    let crew: Crew
    var moveUp: (() -> Void)?
    var moveDown: (() -> Void)?
    var tap: (() -> Void)?
    @State private var showSettings = false
    @State private var deleting = false
    @State private var fileCount: Int?

    @ViewBuilder private func held(_ content: Content) -> some View {
        if let tap {
            Menu { menu } label: { content } primaryAction: { tap() }
                .buttonStyle(.plain)
        } else {
            content.contextMenu { menu }
        }
    }

    @ViewBuilder private var menu: some View {
        if let moveUp { Button { moveUp() } label: { Label("Move up", systemImage: "arrow.up") } }
        if let moveDown { Button { moveDown() } label: { Label("Move down", systemImage: "arrow.down") } }
        Button { state.path.append(.crewDetails(crew.id)) } label: {
            Label("Details", systemImage: "info.circle")
        }
        Button { showSettings = true } label: {
            Label("Rename", systemImage: "pencil")
        }
        Button { showSettings = true } label: {
            Label("Crew settings", systemImage: "gearshape")
        }
        Button {
            Task {
                if await state.rowAction({ try await $0.deleteCrew(crew.id); return nil }) {
                    state.path = []
                }
            }
        } label: {
            Label("Ungroup", systemImage: "rectangle.3.group.bubble")
        }
        Button(role: .destructive) { deleting = true } label: { Label(fileCount == nil ? "Loading files…" : "Delete crew", systemImage: "trash") }
            .disabled(fileCount == nil)
    }

    func body(content: Content) -> some View {
        held(content)
            .sheet(isPresented: $showSettings) { CrewSettingsView(id: crew.id) }
            .confirmationDialog("Delete \(crew.name)?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete crew", role: .destructive) {
                    Task {
                        guard fileCount != nil else { return }
                        if await state.rowAction({ try await $0.deleteCrew(crew.id, files: true); return nil }) {
                            state.path = []
                        }
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(fileCount == 0 ? "This can't be undone." : "This deletes \(fileCount ?? 0) \(fileCount == 1 ? "file" : "files"). This can't be undone.")
            }
            .task(id: crew.id) {
                fileCount = (try? await state.api?.fileTree(agentId: crew.id, ownerKind: "crew"))?.files.count
            }
    }
}

/// New Bot, as the desktop form with Dev mode off: name, instructions, color, pattern. Role and badge start on Auto.
struct NewBotSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var instructions = ""
    @State private var color = Bean.colors[0].hex
    @State private var blade = "solid"
    @State private var busy = false
    @State private var error: String?
    private static let patterns = [("solid", "Solid"), ("stripes", "Stripes"), ("hoops", "Hoops"), ("chevron", "Chevron"), ("quarters", "Quarters"), ("spots", "Spots"), ("cross", "Cross"), ("diagonal", "Diagonal"), ("checks", "Checks")]

    var body: some View {
        NavigationStack {
            Form {
                Section("Name") { TextField("Name", text: $name) }
                Section("Instructions") { TextEditor(text: $instructions).frame(minHeight: 120) }
                Section("Color") {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: Metrics.tap), spacing: Metrics.tight)], spacing: Metrics.tight) {
                        ForEach(Bean.colors, id: \.hex) { c in
                            Button { color = c.hex } label: {
                                Circle().fill(Bean.color(c.hex)).frame(width: 30, height: 30)
                                    .overlay(Circle().strokeBorder(Theme.text, lineWidth: color == c.hex ? 2.5 : 0).padding(-3))
                                    .tapTarget()
                            }.buttonStyle(.plain).accessibilityLabel(c.name)
                                .accessibilityAddTraits(color == c.hex ? .isSelected : [])
                        }
                    }.padding(.vertical, 4)
                    Picker("Pattern", selection: $blade) { ForEach(Self.patterns, id: \.0) { Text($0.1).tag($0.0) } }
                }
                if let error { Section { Text(error).foregroundStyle(Theme.warn) } }
            }
            .navigationTitle("New Bot").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        busy = true
                        Task {
                            let hex = String(format: "#%06X", color)
                            error = await state.create(bot: AgentPatch(name: name.trimmingCharacters(in: .whitespaces), color: hex, instructions: instructions, blade: blade))
                            busy = false
                            if error == nil { dismiss() }
                        }
                    }.disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }
}

/// New crew (a group chat): a name, the Bots in it, and an optional purpose.
struct NewCrewSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var purpose = ""
    @State private var members: Set<String> = []
    @State private var busy = false
    @State private var error: String?
    @FocusState private var nameFocused: Bool

    private var bots: [Agent] { state.agents.filter { $0.kind == "bot" && $0.archived != true && $0.hidden != true } }
    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Section("Name") {
                    TextField("Name", text: $name).focused($nameFocused).submitLabel(.done)
                }
                Section {
                    ForEach(bots) { a in
                        let isOn = members.contains(a.id)
                        Button {
                            if isOn { members.remove(a.id) } else { members.insert(a.id) }
                        } label: {
                            HStack(spacing: 12) {
                                BotCrewmate(agent: a, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(a.name).font(.body).foregroundStyle(Theme.text).lineLimit(1)
                                    Text(a.role ?? "").font(.subheadline).foregroundStyle(Theme.text3).lineLimit(1)
                                }
                                Spacer(minLength: 8)
                                Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(isOn ? Theme.accent : Theme.text3)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                    }
                } header: { Text("Bots") } footer: { if bots.isEmpty { Text("No Bots yet") } }
                Section("Purpose") {
                    TextField("Optional", text: $purpose, axis: .vertical).lineLimit(2...5)
                }
                if let error { Section { Text(error).foregroundStyle(Theme.warn) } }
            }
            .navigationTitle("New crew").navigationBarTitleDisplayMode(.inline)
            .onAppear { nameFocused = true }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("Create") {
                            busy = true
                            let p = purpose.trimmingCharacters(in: .whitespacesAndNewlines)
                            Task {
                                error = await state.create(crew: CrewCreate(name: trimmedName, memberIds: Array(members), instructions: p.isEmpty ? nil : p))
                                busy = false
                                if error == nil { dismiss() }
                            }
                        }.disabled(trimmedName.isEmpty)
                    }
                }
            }
        }
    }
}
