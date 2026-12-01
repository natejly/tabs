import BoathouseKit
import SwiftUI

/// Home ("Your Bots"): a NEEDS YOU strip for pending approvals above a 2-column grid of Bot cards, grouped as the desktop rail is
/// (Pinned, each crew, Recent, Hidden), with a New message bar. Search and the list rows still work (search results are the old list rows).
struct SidebarView: View {
    @Environment(AppState.self) private var state
    @State private var showSettings = false
    @State private var showApps = false
    @State private var showNewCrew = false
    @State private var showQuick = false
    @State private var showCode = false
    @State private var query = ""
    @State private var showSearch = false
    @FocusState private var searching: Bool
    @State private var showHidden = false
    @State private var editMode: EditMode = .inactive
    @State private var collapsed: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "rail-collapsed") ?? [])
    /// What the owner just answered on a NEEDS YOU card (shown for a few seconds in its place).
    @State private var answered: String?

    private var rail: RailModel {
        Rail.model(agents: state.agents, crewsState: state.crews, unread: state.unreadAgents.union(state.agents.filter { $0.markedUnread == true }.map(\.id)), nowMs: Date().timeIntervalSince1970 * 1000)
    }

    private func toggle(_ key: String) {
        withAnimation(.easeInOut(duration: 0.2)) { if collapsed.contains(key) { collapsed.remove(key) } else { collapsed.insert(key) } }
        UserDefaults.standard.set(Array(collapsed), forKey: "rail-collapsed")
    }

    private var columns: [GridItem] { [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)] }
    private var bots: [Agent] { state.agents.filter { $0.kind == "bot" && $0.archived != true && $0.hidden != true } }

    private var subtitle: String {
        let n = state.pendingList.count
        return "\(bots.count) \(bots.count == 1 ? "Bot" : "Bots"), " + (n == 0 ? "all clear" : "\(n) \(n == 1 ? "needs" : "need") you")
    }

    /// Home rows are grouped like the desktop rail: Pinned (main first), one section per crew (its chat, then its Bots), Unassigned (everyone else), then Hidden.
    private struct HomeSection: Identifiable { var id: String; var title: String; var crew: Crew?; var bots: [Agent] }
    private var sections: [HomeSection] {
        let r = rail
        let main = state.agents.first(where: { $0.isMain == true })
        let pinned = (main.map { [$0.id] } ?? []) + r.pinned
        var out: [HomeSection] = []
        let pins = pinned.compactMap { state.agent($0) }
        if !pins.isEmpty { out.append(HomeSection(id: "pinned", title: "Pinned", crew: nil, bots: pins)) }
        var inCrew = Set<String>(pinned)
        for t in r.crews {
            let members = t.crew.memberIds.filter { !inCrew.contains($0) }.compactMap { state.agent($0) }.filter { $0.isMain != true && $0.hidden != true && $0.archived != true }
            inCrew.formUnion(members.map(\.id))
            out.append(HomeSection(id: "crew-" + t.crew.id, title: t.crew.name, crew: t.crew, bots: members))
        }
        let rest = r.recent.filter { !inCrew.contains($0) }.compactMap { state.agent($0) }
        if !rest.isEmpty { out.append(HomeSection(id: "recent", title: "Unassigned", crew: nil, bots: rest)) }
        return out
    }

    var body: some View {
        @Bindable var s = state
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !q.isEmpty {
                    let agentHits = state.agents.filter { $0.name.lowercased().contains(q) || ($0.role ?? "").lowercased().contains(q) }
                    let crewHits = state.crews.crews.filter { $0.name.lowercased().contains(q) }
                    ForEach(agentHits) { BotRow(agent: $0) }
                    ForEach(crewHits) { CrewRow(crew: $0) }
                    if agentHits.isEmpty && crewHits.isEmpty { Text("No matches").font(.subheadline).foregroundStyle(Theme.text3).padding(.top, 40).frame(maxWidth: .infinity) }
                } else {
                    if state.agents.isEmpty { emptyState }
                    ForEach(sections) { sec in
                        sectionHeader(sec.id, sec.title, crew: sec.crew)
                        if !collapsed.contains(sec.id) {
                            ForEach(sec.bots) { BotRow(agent: $0) }
                        }
                    }
                    let un = Rail.unlisted(agents: state.agents)
                    if !un.isEmpty {
                        sectionHeader("hidden", "Hidden (\(un.count))")
                        if !collapsed.contains("hidden") { ForEach(un) { BotRow(agent: $0) } }
                    }
                }
            }
            .padding(.horizontal, 20).padding(.bottom, 24)
        }
        .background(Theme.page)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .top, spacing: 0) { top }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
        .toolbar(.hidden, for: .navigationBar)
        .refreshable { await state.refresh() }
        .sheet(isPresented: $showSettings) { AppSettingsSheet() }
        .sheet(isPresented: $s.showNewBot) { NewBotSheet() }
        .sheet(isPresented: $showNewCrew) { NewCrewSheet() }
        .sheet(isPresented: $showQuick) { QuickComposeSheet() }
        .sheet(isPresented: $showCode) { NewCodeSessionSheet() }
        .sheet(isPresented: $showApps) { AppsGridSheet().presentationDetents([.height(260), .medium]) }
    }

    /// No Bots to show: say why (unreachable, still connecting, or truly none) instead of an empty block.
    @ViewBuilder private var emptyState: some View {
        VStack(spacing: 14) {
            if state.banner.isUnreachable {
                Text("Can't reach \(state.serverName)").font(.system(size: 20, weight: .semibold)).foregroundStyle(Theme.text).multilineTextAlignment(.center)
                Text("Your Bots will show up when the backend answers.").font(.system(size: 14)).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
                HStack(spacing: 10) {
                    Button("Retry") { state.retryNow() }.buttonStyle(AccentButtonStyle())
                    Button("Backends…") { state.open(.backends) }.buttonStyle(.bordered)
                }
            } else if state.backendOK == true {
                Text("No Bots yet").font(.system(size: 20, weight: .semibold)).foregroundStyle(Theme.text)
                Button("New Bot") { state.showNewBot = true }.buttonStyle(AccentButtonStyle())
            } else {
                ProgressView()
                Text("Connecting to \(state.serverName)…").font(.system(size: 14)).foregroundStyle(Theme.text3)
                Button("Backends…") { state.open(.backends) }.buttonStyle(.bordered)
            }
        }
        .frame(maxWidth: .infinity).padding(.vertical, 56)
    }

    /// A section header. A crew's header is the crew: its name opens the crew chat, the chevron collapses, long-press has the crew menu and Move up / Move down.
    @ViewBuilder private func sectionHeader(_ key: String, _ title: String, crew: Crew? = nil) -> some View {
        let chevron = Button { toggle(key) } label: {
            BHIcon(name: "chevron", size: 11).foregroundStyle(Theme.text3).rotationEffect(.degrees(collapsed.contains(key) ? 0 : 90))
                .frame(width: 28, height: 28).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(title + (collapsed.contains(key) ? ", collapsed. Expand" : ", expanded. Collapse"))
        if let crew {
            let ids = rail.crews.map(\.crew.id), i = ids.firstIndex(of: crew.id) ?? 0
            HStack(spacing: 2) {
                Button { state.open(.crew(crew.id)) } label: {
                    HStack(spacing: 6) {
                        Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.text2).lineLimit(1)
                        Image(systemName: "bubble.left").font(.system(size: 11)).foregroundStyle(Theme.text3)
                        if state.unreadAgents.contains(crew.id) { Circle().fill(Theme.accent).frame(width: 7, height: 7) }
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel("Open the \(title) crew chat")
                chevron
                Spacer()
            }
            .padding(.top, 18).padding(.bottom, 2)
            .crewActions(crew, moveUp: i > 0 ? { moveCrew(crew.id, by: -1) } : nil, moveDown: i < ids.count - 1 ? { moveCrew(crew.id, by: 1) } : nil)
        } else {
            Button { toggle(key) } label: {
                HStack(spacing: 6) {
                    Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.text3).lineLimit(1)
                    BHIcon(name: "chevron", size: 11).foregroundStyle(Theme.text3).rotationEffect(.degrees(collapsed.contains(key) ? 0 : 90))
                    Spacer()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).padding(.top, 18).padding(.bottom, 4)
            .accessibilityLabel(title + (collapsed.contains(key) ? ", collapsed" : ", expanded"))
        }
    }

    private func moveCrew(_ id: String, by delta: Int) {
        let layout = state.crews.layout.movingCrew(id, by: delta, crewIds: rail.crews.map(\.crew.id))
        Task { await state.rowAction { _ = try await $0.saveLayout(layout); return nil } }
    }

    /// Connection state on the avatar's dot: green connected, amber reconnecting, red unreachable or unpaired.
    private var dotColor: Color {
        switch state.banner {
        case .none: return Theme.ok
        case .reconnecting: return Theme.warn
        default: return Theme.bad
        }
    }

    private var top: some View {
        VStack(spacing: 8) {
            if showSearch {
                HStack(spacing: 8) {
                    HStack(spacing: 8) {
                        BHIcon(name: "search", size: 18).foregroundStyle(Theme.text3)
                        TextField("Search", text: $query).focused($searching).font(.system(size: 17)).submitLabel(.search)
                        if !query.isEmpty { Button { query = "" } label: { BHIcon(name: "x", size: 16).foregroundStyle(Theme.text3) }.accessibilityLabel("Clear search") }
                    }
                    .padding(.horizontal, 16).frame(height: 44).card(Theme.card, radius: 22)
                    Button("Cancel") { showSearch = false; query = ""; searching = false }
                }
            } else {
                HStack {
                    Button { showSettings = true } label: {
                        ZStack(alignment: .bottomTrailing) {
                            Text(state.ownerInitials).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.text)
                                .frame(width: 44, height: 44).background(Theme.card, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
                            Circle().fill(dotColor).frame(width: 12, height: 12).overlay(Circle().strokeBorder(Theme.page, lineWidth: 2)).offset(x: 1, y: 1)
                        }
                        .overlay(alignment: .topTrailing) {
                            if state.approvalBadge > 0 { Text("\(state.approvalBadge)").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.onMate).padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Theme.warn, in: Capsule()).offset(x: 6, y: -4) }
                        }
                    }
                    .accessibilityLabel("Profile and settings, " + (state.banner.message ?? "connected") + (state.approvalBadge > 0 ? ", \(state.approvalBadge) waiting for you" : ""))
                    Spacer()
                    Menu {
                        Button { showQuick = true } label: { Label("Send a task", systemImage: "paperplane") }
                        Button { showCode = true } label: { Label("New coding session", systemImage: "chevron.left.forwardslash.chevron.right") }
                        Button { state.open(.work) } label: { Label("Work in progress", systemImage: "list.bullet.rectangle") }
                        Divider()
                        Button { state.showNewBot = true } label: { Label("New bot", systemImage: "person.crop.circle.badge.plus") }
                        Button { showNewCrew = true } label: { Label("New crew", systemImage: "person.3") }
                    } label: {
                        Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(Theme.text2).frame(width: 44, height: 44)
                            .background(Theme.card, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
                    }.accessibilityLabel("New bot, task or session")
                }
            }
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 4)
        .background(Theme.page)
    }

    private var bottom: some View {
        HStack(spacing: 10) {
            Button { showApps = true } label: {
                ZStack(alignment: .topTrailing) {
                    BHIcon(name: "apps", size: 22).foregroundStyle(Theme.text).frame(width: 52, height: 52)
                        .background(Theme.card, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
                    Image(systemName: "plus").font(.system(size: 9, weight: .heavy)).foregroundStyle(Theme.text2).offset(x: -9, y: 10)
                }
            }.accessibilityLabel("Apps")
            Button { showSearch = true; searching = true } label: {
                HStack(spacing: 8) {
                    BHIcon(name: "search", size: 18)
                    Text("Search").font(.system(size: 17))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Theme.text3).padding(.horizontal, 18).frame(maxWidth: .infinity).frame(height: 52)
                .background(Theme.card, in: Capsule()).overlay(Capsule().strokeBorder(Theme.border, lineWidth: 1))
            }.accessibilityLabel("Search")
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 8)
        .background(Theme.page)
    }
}

/// A pending approval on Home: who is asking, what, and Approve / Not now answered in place.
struct NeedsYouCard: View {
    @Environment(AppState.self) private var state
    let pending: PendingApproval
    let answered: (String) -> Void
    @State private var busy = false

    var body: some View {
        let agent = state.agent(pending.botId)
        let tone = Color(mateOf: agent)
        VStack(alignment: .leading, spacing: 12) {
            Button { state.open(agentId: pending.botId) } label: {
                HStack(spacing: 12) {
                    BotCrewmate(agent: agent, size: 44, fixed: .waiting)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(state.name(of: pending.botId)) · \(AgentStatus.waiting.call)").font(.system(size: 12, weight: .semibold)).tracking(1.2).textCase(.uppercase).foregroundStyle(Theme.text3).lineLimit(1)
                        Text(pending.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.text).multilineTextAlignment(.leading).lineLimit(3)
                        if !pending.summary.isEmpty { Text(pending.summary).font(.system(size: 13)).foregroundStyle(Theme.text3).multilineTextAlignment(.leading).lineLimit(3) }
                    }
                    Spacer(minLength: 0)
                }
            }.buttonStyle(.plain)
            HStack(spacing: 10) {
                Button { answer(.allowOnce, "Approved. \(state.name(of: pending.botId)): \(pending.title)") } label: { Text("Approve").frame(maxWidth: .infinity).frame(minHeight: 44).background(tone, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(Theme.onMate) }
                Button { answer(.deny, "Not now. \(state.name(of: pending.botId)) will not run it.") } label: {
                    Text("Not now").frame(maxWidth: .infinity).frame(minHeight: 44).foregroundStyle(Theme.text)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.borderStrong, lineWidth: 1))
                }
            }
            .font(.system(size: 15, weight: .semibold)).buttonStyle(.plain)
            .disabled(busy || !state.canWrite)
        }
        .padding(14)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(tone.opacity(0.53), lineWidth: 1))
    }

    private func answer(_ r: ApprovalResolution, _ line: String) {
        busy = true
        Task {
            if await state.resolvePending(pending, r) { answered(line) }
            busy = false
        }
    }
}

/// One Bot on the Home grid: its Crewmate, name and role, its status word and a one-line status.
struct HomeBotCard: View {
    @Environment(AppState.self) private var state
    let agent: Agent

    var body: some View {
        PresenceMood(agent: agent) { mood in
            let (call, line) = status(mood)
            let dest = NavDestination.chat(agent.id)
            let unread = state.unreadAgents.contains(agent.id) || agent.markedUnread == true
            let label: some View = VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    BotCrewmate(agent: agent, size: 40, fixed: mood)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(agent.name).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                        Text(agent.role ?? "").font(.system(size: 12)).foregroundStyle(Theme.text3).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    if unread { Circle().fill(Color(mateOf: agent)).frame(width: 9, height: 9).accessibilityLabel("Unread") }
                }
                (Text(call).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.text) + Text(line.isEmpty ? "" : " · \(line)").font(.system(size: 13)).foregroundStyle(Theme.text3))
                    .lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(12).frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.border, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 18))
            Group {
                if state.split { Button { state.open(dest) } label: { label } } else { NavigationLink(value: dest) { label } }
            }
            .buttonStyle(.plain)
            .opacity(agent.hidden == true || agent.archived == true ? 0.6 : 1)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("\(agent.name), \(call)" + (line.isEmpty ? "" : ", \(line)"))
            .botActions(agent)
        }
    }

    /// The status word for the mood and what the Bot is doing.
    private func status(_ mood: MateMood) -> (String, String) {
        let live = Visibility.presenceLine(state.activity[agent.id])
        let preview = state.previews[agent.id].map(RowTime.plain) ?? ""
        switch mood {
        case .working: return ("Working", live ?? "")
        case .thinking: return ("Thinking", live ?? "")
        case .waiting: return ("Needs you", "")
        case .error: return ("Something broke", "Tap to see what happened")
        case .done: return ("Finished", preview)
        case .idle, .sleepy, .happy: return ("Ready", preview.isEmpty ? (agent.role ?? "") : preview)
        }
    }
}

/// The grid behind the bottom-left button: the app-wide places. Computer and Terminals belong to a Bot, so they ask which one first.
struct AppsGridSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    private enum Tile: String, CaseIterable, Identifiable {
        case library, computer, coding, terminals, crews, apps
        var id: String { rawValue }
        var title: String { self == .coding ? "Coding" : rawValue.capitalized }
        var icon: String { switch self { case .library: "library"; case .computer: "computer"; case .coding: "code"; case .terminals: "terminal"; case .crews: "usersGroup"; case .apps: "apps" } }
    }
    @State private var picking: Tile?

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 3), spacing: 12) {
                    ForEach(Tile.allCases) { t in
                        Button { tap(t) } label: {
                            VStack(spacing: 8) {
                                BHIcon(name: t.icon, size: 26).foregroundStyle(Theme.text2)
                                Text(t.title).font(.system(size: 14)).foregroundStyle(Theme.text)
                            }
                            .frame(maxWidth: .infinity).frame(height: 88)
                            .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
                        }.buttonStyle(.plain)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(20).background(Theme.bg)
            .navigationTitle("Apps").navigationBarTitleDisplayMode(.inline)
            .navigationDestination(item: $picking) { t in
                BotPickList(title: t.title) { id in
                    dismiss()
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { if t == .computer { state.screen = ScreenRoute(id: id) } else { state.terminals = ScreenRoute(id: id) } }
                }
            }
        }
    }

    private func tap(_ t: Tile) {
        switch t {
        case .library: go(.library)
        case .coding: go(.work)
        case .crews: go(.crews)
        case .apps: go(.apps)
        case .computer, .terminals: picking = t
        }
    }
    private func go(_ d: NavDestination) { dismiss(); state.path.append(d) }
}

/// Which Bot? For the app-wide Computer and Terminals tiles.
struct BotPickList: View {
    @Environment(AppState.self) private var state
    let title: String
    let pick: (String) -> Void
    var body: some View {
        List(state.agents.filter { $0.kind == "bot" && $0.archived != true }) { a in
            Button { pick(a.id) } label: {
                HStack(spacing: 12) { BotCrewmate(agent: a, size: 32); Text(a.name).foregroundStyle(Theme.text) }
            }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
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
            }.padding(.horizontal, 20)
        }
        .background(Theme.page)
        .navigationTitle("Crews").navigationBarTitleDisplayMode(.inline)
    }
}

struct StatusDot: View {
    let status: AgentStatus
    @ScaledMetric(relativeTo: .caption) private var dot = 8.0
    @State private var nudge = false
    var body: some View {
        Circle().fill(color).frame(width: dot, height: dot)
            .offset(x: status == .working && nudge ? 3 : 0)
            .opacity(status == .thinking && nudge ? 0.4 : 1)
            .onChange(of: status) { _, _ in
                nudge = false
                withAnimation(.easeInOut(duration: 0.28)) { nudge = true }
                Task {
                    try? await Task.sleep(nanoseconds: 320_000_000)
                    withAnimation(.easeInOut(duration: 0.22)) { nudge = false }
                }
            }
            .accessibilityLabel(status.call)
    }
    private var color: Color {
        switch status { case .idle: return Theme.borderStrong; case .thinking: return Theme.info; case .working: return Theme.ok; case .waiting: return Theme.warn }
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

/// The home-list row, shared by Bots and Crews: big avatar, name and time, then the last message (orange "Waiting for you: ..." with a dot when it needs the owner). No card, no divider.
struct ChatRow<Avatar: View>: View {
    @Environment(AppState.self) private var state
    let dest: NavDestination
    let name: String
    let time: Double?
    let subtitle: String
    /// "Waiting for you: <what>" when the owner has to answer.
    var waitingText: String? = nil
    var badge: String? = nil
    var unread = false
    let open: () -> Void
    @ViewBuilder let avatar: Avatar
    var body: some View {
        Button(action: open) {
            HStack(spacing: 14) {
                avatar
                    .overlay(alignment: .bottomTrailing) {
                        if let badge {
                            Image(systemName: badge).font(.system(size: 10, weight: .bold)).foregroundStyle(.white).padding(4)
                                .background(Theme.warn, in: Circle()).overlay(Circle().strokeBorder(Theme.page, lineWidth: 2)).offset(x: 4, y: 4)
                        }
                    }
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(name).font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.text).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(RowTime.label(time)).font(.system(size: 14)).foregroundStyle(Theme.text3).lineLimit(1)
                    }
                    HStack(spacing: 8) {
                        if let waitingText { Text(waitingText).font(.system(size: 15)).foregroundStyle(Theme.warn).lineLimit(1) }
                        else { Text(subtitle).font(.system(size: 15)).foregroundStyle(Theme.text3).lineLimit(1) }
                        Spacer(minLength: 0)
                        if waitingText != nil { Circle().fill(Theme.warn).frame(width: 10, height: 10) }
                        else if unread { Circle().fill(Theme.accent).frame(width: 9, height: 9) }
                    }
                }
            }
            .frame(minHeight: 95).contentShape(Rectangle())
            .padding(.horizontal, state.split ? 8 : 0)
            .background(state.split && state.path.first == dest ? Theme.surface2 : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
    }
}

struct BotRow: View {
    @Environment(AppState.self) private var state
    let agent: Agent
    private var pending: PendingApproval? { state.pendingList.first { $0.botId == agent.id } }
    var body: some View {
        ChatRow(dest: .chat(agent.id), name: agent.name, time: agent.lastActiveAt, subtitle: subtitle,
                waitingText: waiting, badge: agent.isMain == true || state.crews.layout.pins.contains(agent.id) ? "star.fill" : nil,
                unread: state.unreadAgents.contains(agent.id) || agent.markedUnread == true,
                open: { state.openFromHome(agentId: agent.id) }) { BotCrewmate(agent: agent, size: 60, filled: true) }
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
    /// The Bot's context menu and the confirmations behind it, shared by the list row and the Home card.
    func botActions(_ agent: Agent) -> some View { modifier(BotActions(agent: agent)) }
}

struct BotActions: ViewModifier {
    @Environment(AppState.self) private var state
    let agent: Agent
    func body(content: Content) -> some View {
        content
            // Tapping a hidden/archived Bot opens it and puts it back.
            .simultaneousGesture(TapGesture().onEnded { if agent.archived == true { restore(archived: true) } else if agent.hidden == true { restore(archived: false) } })
            .contextMenu { menu }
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

    private func restore(archived: Bool) {
        Task { await state.rowAction { if archived { try await $0.archiveAgent(agent.id, archived: false) } else { _ = try await $0.updateAgent(agent.id, AgentPatch(hidden: false)) }; return nil } }
    }

    @State private var archiveNote: String?
    @State private var replacing = false
    @State private var deleting = false

    /// Same items and order as the desktop Bot menu (the main Bot only gets Edit and Mark as unread).
    @ViewBuilder private var menu: some View {
        let pinned = state.crews.layout.pins.contains(agent.id)
        Button { state.path.append(.botEditor(agent.id)) } label: { Label("Edit", systemImage: "pencil") }
        Button { Task { await state.rowAction { _ = try await $0.updateAgent(agent.id, AgentPatch(markedUnread: agent.markedUnread != true)); return nil } } } label: {
            Label(agent.markedUnread == true ? "Mark as read" : "Mark as unread", systemImage: "circle") }
        if agent.isMain != true {
            Button { Task { await state.rowAction { _ = try await $0.saveLayout(state.crews.layout.pinning(agent.id, !pinned)); return nil } } } label: {
                Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") }
            Divider()
            Button { Task { await state.rowAction { _ = try await $0.updateAgent(agent.id, AgentPatch(hidden: agent.hidden != true)); return nil } } } label: {
                Label(agent.hidden == true ? "Unhide" : "Hide from sidebar", systemImage: agent.hidden == true ? "eye" : "eye.slash") }
            if agent.archived == true {
                Button { Task { await state.rowAction { try await $0.archiveAgent(agent.id, archived: false); return "Brought back \(agent.name)." } } } label: { Label("Bring back", systemImage: "arrow.uturn.backward") }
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
                unread: state.unreadAgents.contains(crew.id), open: { state.open(.crew(crew.id)) }) { CrewAvatar(members: members, size: 60) }
            .crewActions(crew)
    }
}

extension View {
    /// A crew's context menu and the sheets behind it (Details, Rename, Settings, Ungroup, Delete); `move` adds Move up / Move down.
    func crewActions(_ crew: Crew, moveUp: (() -> Void)? = nil, moveDown: (() -> Void)? = nil) -> some View { modifier(CrewActions(crew: crew, moveUp: moveUp, moveDown: moveDown)) }
}

struct CrewActions: ViewModifier {
    @Environment(AppState.self) private var state
    let crew: Crew
    var moveUp: (() -> Void)?
    var moveDown: (() -> Void)?
    @State private var showSettings = false
    @State private var deleting = false
    @State private var fileCount: Int?

    func body(content: Content) -> some View {
        content
            .contextMenu {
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
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 8), spacing: 8) {
                        ForEach(Bean.colors, id: \.hex) { c in
                            Button { color = c.hex } label: {
                                Circle().fill(Bean.color(c.hex)).frame(width: 30, height: 30)
                                    .overlay(Circle().strokeBorder(Theme.text, lineWidth: color == c.hex ? 2.5 : 0).padding(-3))
                            }.buttonStyle(.plain).accessibilityLabel(c.name)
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


/// Small count pill for badges.
struct CountDot: View {
    let n: Int
    var body: some View {
        Text(n > 99 ? "99+" : "\(n)").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Theme.accent, in: Capsule())
            .accessibilityLabel("\(n) waiting")
    }
}
