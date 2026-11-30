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

    var body: some View {
        @Bindable var s = state
        let r = rail
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        List {
            if !q.isEmpty {
                LazyVStack(alignment: .leading, spacing: 0) {
                    let agentHits = state.agents.filter { $0.name.lowercased().contains(q) || ($0.role ?? "").lowercased().contains(q) }
                    let crewHits = state.crews.crews.filter { $0.name.lowercased().contains(q) }
                    ForEach(agentHits) { BotRow(agent: $0) }
                    ForEach(crewHits) { CrewRow(crew: $0) }
                    if agentHits.isEmpty && crewHits.isEmpty { Text("No matches").font(.subheadline).foregroundStyle(Theme.text3).padding(.top, 40).frame(maxWidth: .infinity) }
                }
                .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
            } else {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if state.agents.isEmpty { emptyState }
                    needsYou
                    if let main = state.agents.first(where: { $0.isMain == true }) {
                        sectionLabel("BOTS")
                        LazyVGrid(columns: columns, spacing: 10) { HomeBotCard(agent: main) }
                    }
                    group("pinned", "PINNED", ids: r.pinned)
                }
                .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
                ForEach(r.crews, id: \.crew.id) { t in
                    group("crew-" + t.crew.id, t.crew.name.uppercased(), ids: [], crew: t.crew.id)
                }
                .onMove(perform: moveCrews)
                .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
                LazyVStack(alignment: .leading, spacing: 0) {
                    group("recent", "RECENT", ids: r.recent) // the Bench is Dev-only
                    let un = Rail.unlisted(agents: state.agents)
                    if !un.isEmpty {
                        Button { withAnimation(.easeInOut(duration: 0.2)) { showHidden.toggle() } } label: {
                            HStack(spacing: 8) {
                                Text("HIDDEN (\(un.count))").font(.system(size: 11, weight: .semibold)).tracking(1.3).foregroundStyle(Theme.text3)
                                BHIcon(name: "chevron", size: 12).foregroundStyle(Theme.text3).rotationEffect(.degrees(showHidden ? 90 : 0))
                            }
                        }.buttonStyle(.plain).padding(.top, 22).padding(.bottom, 8)
                        if showHidden { LazyVGrid(columns: columns, spacing: 10) { ForEach(un) { HomeBotCard(agent: $0) } } }
                    }
                }
                .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
            }
        }
        .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 24)
        .listStyle(.plain)
        .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
        .scrollContentBackground(.hidden)
        .environment(\.editMode, $editMode)
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.page)
        .safeAreaInset(edge: .top, spacing: 0) { top }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
        .toolbar(.hidden, for: .navigationBar)
        .refreshable { await state.refresh() }
        .sheet(isPresented: $showSettings) { AppSettingsSheet() }
        .sheet(isPresented: $s.showNewBot) { NewBotSheet() }
        .sheet(isPresented: $showNewCrew) { NewCrewSheet() }
        .sheet(isPresented: $showQuick) { QuickComposeSheet() }
        .sheet(isPresented: $showCode) { NewCodeSessionSheet() }
        .sheet(isPresented: $showApps) { AppsGridSheet().presentationDetents([.medium]) }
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

    private func sectionLabel(_ t: String) -> some View {
        Text(t).font(.system(size: 11, weight: .semibold)).tracking(1.3).foregroundStyle(Theme.text3).padding(.bottom, 8)
    }

    private func moveCrews(from offsets: IndexSet, to destination: Int) {
        let crewIds = rail.crews.map(\.crew.id)
        let layout = state.crews.layout.movingCrew(from: offsets, to: destination, crewIds: crewIds)
        Task { await state.rowAction { _ = try await $0.saveLayout(layout); return nil } }
    }

    /// Pending approvals, one card each (the newest three); answering one swaps in a one-line result.
    @ViewBuilder private var needsYou: some View {
        let list = Array(state.pendingList.prefix(3))
        if !list.isEmpty || answered != nil {
            VStack(alignment: .leading, spacing: 0) {
                sectionLabel("NEEDS YOU")
                VStack(spacing: 10) {
                    if let answered {
                        HStack(spacing: 12) {
                            Circle().fill(Theme.ok).frame(width: 8, height: 8)
                            Text(answered).font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.text).lineLimit(2)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14).frame(minHeight: 64).card(Theme.card, radius: 18)
                    }
                    ForEach(list) { p in NeedsYouCard(pending: p) { answered = $0; Task { try? await Task.sleep(for: .seconds(5)); answered = nil } } }
                    if state.pendingList.count > list.count {
                        Text("+\(state.pendingList.count - list.count) more waiting").font(.system(size: 13)).foregroundStyle(Theme.text3)
                    }
                }
            }
            .padding(.bottom, 16)
        }
    }

    @ViewBuilder private func group(_ key: String, _ title: String, ids: [String], crew: String? = nil) -> some View {
        let bots = ids.compactMap { state.agent($0) }
        if !bots.isEmpty || crew != nil {
            Button { toggle(key) } label: {
                HStack(spacing: 8) {
                    Text(title).font(.system(size: 11, weight: .semibold)).tracking(1.3).foregroundStyle(Theme.text3).lineLimit(1)
                    BHIcon(name: "chevron", size: 12).foregroundStyle(Theme.text3).rotationEffect(.degrees(collapsed.contains(key) ? 0 : 90))
                    Spacer()
                }
            }.buttonStyle(.plain).padding(.top, 18).padding(.bottom, 8)
            if !collapsed.contains(key) {
                if let c = crew.flatMap({ state.crew($0) }) { CrewRow(crew: c).padding(.horizontal, 12).card(Theme.card, radius: 18).padding(.bottom, 10) }
                LazyVGrid(columns: columns, spacing: 10) { ForEach(bots) { HomeBotCard(agent: $0) } }
            }
        }
    }

    private func circleButton<L: View>(_ label: String, action: @escaping () -> Void, @ViewBuilder _ icon: () -> L) -> some View {
        Button(action: action) { icon().frame(width: 44, height: 44).background(Theme.card, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1)) }
            .accessibilityLabel(label)
    }

    private var top: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your Bots").font(.system(size: 28, weight: .semibold)).foregroundStyle(Theme.text)
                    Text(subtitle).font(.system(size: 14)).foregroundStyle(Theme.text3).lineLimit(1)
                }
                Spacer(minLength: 8)
                circleButton("Search", action: { showSearch.toggle(); if showSearch { searching = true } else { query = ""; searching = false } }) { BHIcon(name: "search", size: 20).foregroundStyle(Theme.text2) }
                Menu {
                    Button { showQuick = true } label: { Label("Send a task", systemImage: "paperplane") }
                    Button { showCode = true } label: { Label("New coding session", systemImage: "chevron.left.forwardslash.chevron.right") }
                    Button { state.open(.work) } label: { Label("Work in progress", systemImage: "list.bullet.rectangle") }
                    Divider()
                    Button { state.showNewBot = true } label: { Label("New bot", systemImage: "person.crop.circle.badge.plus") }
                    Button { showNewCrew = true } label: { Label("New crew", systemImage: "person.3") }
                    Button { editMode = editMode == .active ? .inactive : .active } label: { Label(editMode == .active ? "Done reordering" : "Reorder crews", systemImage: "arrow.up.arrow.down") }
                } label: {
                    Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(Theme.text2).frame(width: 44, height: 44)
                        .background(Theme.card, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
                }.accessibilityLabel("New bot or crew")
                Button { showSettings = true } label: {
                    ZStack(alignment: .bottomTrailing) {
                        BHIcon(name: "user", size: 20).foregroundStyle(Theme.text2).frame(width: 44, height: 44)
                            .background(Theme.card, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
                        Circle().fill(state.banner.message == nil ? Theme.ok : Theme.warn).frame(width: 11, height: 11)
                            .overlay(Circle().strokeBorder(Theme.page, lineWidth: 2))
                    }
                }.accessibilityLabel("Settings")
            }
            if showSearch {
                HStack(spacing: 8) {
                    BHIcon(name: "search", size: 18).foregroundStyle(Theme.text3)
                    TextField("Search", text: $query).focused($searching).font(.system(size: 17)).submitLabel(.search)
                    if !query.isEmpty { Button { query = "" } label: { BHIcon(name: "x", size: 16).foregroundStyle(Theme.text3) }.accessibilityLabel("Clear search") }
                }
                .padding(.horizontal, 16).frame(height: 44).card(Theme.card, radius: 22)
            }
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 4)
        .background(Theme.page)
    }

    private var bottom: some View {
        let main = state.agents.first(where: { $0.isMain == true }) ?? state.agents.first
        return HStack(spacing: 10) {
            circleButton("Apps", action: { showApps = true }) { BHIcon(name: "apps", size: 22).foregroundStyle(Theme.text) }
                .frame(width: 52, height: 52)
            Button {
                if let main { state.open(.chat(main.id)); NotificationCenter.default.post(name: .focusComposer, object: nil) }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "square.and.pencil").font(.system(size: 18, weight: .medium))
                    Text("New message").font(.system(size: 16, weight: .semibold))
                }
                .foregroundStyle(Theme.onMate).frame(maxWidth: .infinity).frame(height: 52)
                .background(Color(mateOf: main), in: Capsule())
            }.accessibilityLabel("New message")
        }
        .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 8)
        .background(Theme.page).overlay(alignment: .top) { Rectangle().fill(Theme.border).frame(height: 1) }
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

/// The apps grid behind the bottom-left button: every parity screen, with desktop icons.
struct AppsGridSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    private struct Tile: Identifiable { let id: String; let title: String; let icon: String; let dest: NavDestination }
    private let tiles = [
        Tile(id: "library", title: "Library", icon: "library", dest: .library),
        Tile(id: "work", title: "Work", icon: "code", dest: .work),
        Tile(id: "apps", title: "Apps", icon: "apps", dest: .apps),
        Tile(id: "settings", title: "Settings", icon: "settings", dest: .settings),
    ]
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Apps").font(.system(size: 22, weight: .semibold))
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 3), spacing: 12) {
                ForEach(tiles) { t in
                    Button { dismiss(); state.path.append(t.dest) } label: {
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

/// The home-list row layout, shared by Bots and Crews.
struct ChatRow<Avatar: View>: View {
    @Environment(AppState.self) private var state
    let dest: NavDestination
    let name: String
    let time: Double?
    let subtitle: String
    var waiting: AgentStatus? = nil
    var unread = false
    var needsOK = false
    @ViewBuilder let avatar: Avatar
    var body: some View {
        rowLink {
            HStack(spacing: 16) {
                avatar
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(name).font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.text).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(RowTime.label(time)).font(.system(size: 14)).foregroundStyle(Theme.text3).lineLimit(1)
                    }
                    HStack(spacing: 8) {
                        if let waiting { StatusDot(status: waiting) } // other states are Dev-only; the chat shows the working mark
                        Text(needsOK ? "Needs you" : subtitle).font(.system(size: 15, weight: needsOK ? .medium : .regular)).foregroundStyle(needsOK ? Theme.accent : Theme.text3).lineLimit(1)
                        Spacer(minLength: 0)
                        if unread { Circle().fill(Theme.accent).frame(width: 9, height: 9) }
                    }
                }
            }
            .padding(.vertical, 8).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
    }

    /// Split view selects into the detail pane (highlighted); the phone pushes.
    @ViewBuilder private func rowLink<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        if state.split {
            Button { state.open(dest) } label: {
                content().padding(.horizontal, 8).background(state.path.first == dest ? Theme.surface2 : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
            }
        } else { NavigationLink(value: dest, label: content) }
    }
}

struct BotRow: View {
    @Environment(AppState.self) private var state
    let agent: Agent
    var body: some View {
        ChatRow(dest: .chat(agent.id), name: agent.name, time: agent.lastActiveAt, subtitle: subtitle,
                waiting: agent.status == .waiting ? agent.status : nil,
                unread: state.unreadAgents.contains(agent.id) || agent.markedUnread == true, needsOK: state.approvalBotIds.contains(agent.id)) { BotCrewmate(agent: agent, size: 54) }
            .opacity(agent.hidden == true || agent.archived == true ? 0.6 : 1)
            .botActions(agent)
    }
    private var subtitle: String {
        if agent.status == .waiting { return "Needs you" }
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
    @State private var showSettings = false
    @State private var deleting = false
    @State private var fileCount: Int?

    var body: some View {
        let members = crew.memberIds.compactMap { state.agent($0) }
        let p = state.previews[crew.id] ?? ""
        ChatRow(dest: .crew(crew.id), name: crew.name, time: members.compactMap(\.lastActiveAt).max() ?? crew.createdAt,
                subtitle: p.isEmpty ? "\(members.count) \(members.count == 1 ? "Bot" : "Bots")" : RowTime.plain(p),
                unread: state.unreadAgents.contains(crew.id)) { CrewAvatar(members: members, size: 54) }
            .contextMenu {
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
