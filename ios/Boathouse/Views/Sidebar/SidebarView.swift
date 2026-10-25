import BoathouseKit
import SwiftUI

/// Home: desktop sidebar sections (Pinned, crews, Recent, Bench) as a phone list of bots.
struct SidebarView: View {
    @Environment(AppState.self) private var state
    @State private var showSettings = false
    @State private var showApps = false
    @State private var query = ""
    @FocusState private var searching: Bool
    @State private var collapsed: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "rail-collapsed") ?? [])

    private var rail: RailModel {
        Rail.model(agents: state.agents, crewsState: state.crews, unread: state.unreadAgents.union(state.agents.filter { $0.markedUnread == true }.map(\.id)), nowMs: Date().timeIntervalSince1970 * 1000)
    }

    private func toggle(_ key: String) {
        withAnimation(.easeInOut(duration: 0.2)) { if collapsed.contains(key) { collapsed.remove(key) } else { collapsed.insert(key) } }
        UserDefaults.standard.set(Array(collapsed), forKey: "rail-collapsed")
    }

    var body: some View {
        let r = rail
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !q.isEmpty {
                    let hits = state.agents.filter { $0.name.lowercased().contains(q) || ($0.role ?? "").lowercased().contains(q) }
                    ForEach(hits) { BotRow(agent: $0) }
                    if hits.isEmpty { Text("No matches").font(.subheadline).foregroundStyle(Theme.text3).padding(.top, 40).frame(maxWidth: .infinity) }
                } else {
                    if let main = state.agents.first(where: { $0.isMain == true }) { BotRow(agent: main) }
                    group("pinned", "Pinned", ids: r.pinned)
                    ForEach(r.crews, id: \.crew.id) { t in
                        group("crew-" + t.crew.id, t.crew.name, ids: t.homeMembers, crew: t.crew.id)
                    }
                    group("recent", "Recent", ids: r.recent)
                    group("bench", "Bench", ids: r.bench)
                }
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.bg)
        .safeAreaInset(edge: .top, spacing: 0) { top }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
        .toolbar(.hidden, for: .navigationBar)
        .refreshable { await state.refresh() }
        .sheet(isPresented: $showSettings) { AppSettingsSheet() }
        .sheet(isPresented: $showApps) { AppsGridSheet().presentationDetents([.medium]) }
    }

    @ViewBuilder private func group(_ key: String, _ title: String, ids: [String], crew: String? = nil) -> some View {
        let bots = ids.compactMap { state.agent($0) }
        if !bots.isEmpty || crew != nil {
            HStack(spacing: 6) {
                Button { toggle(key) } label: {
                    HStack(spacing: 6) {
                        Text(title).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.text3).lineLimit(1)
                        BHIcon(name: "chevron", size: 14).foregroundStyle(Theme.text3).rotationEffect(.degrees(collapsed.contains(key) ? 0 : 90))
                    }
                }.buttonStyle(.plain)
                Spacer()
                if let crew {
                    NavigationLink(value: NavDestination.crew(crew)) { BHIcon(name: "usersGroup", size: 18).foregroundStyle(Theme.text3) }
                        .accessibilityLabel("Open \(title)")
                }
            }
            .padding(.top, 22).padding(.bottom, 6)
            if !collapsed.contains(key) { ForEach(bots) { BotRow(agent: $0) } }
        }
    }

    private var top: some View {
        HStack {
            Button { showSettings = true } label: {
                ZStack(alignment: .bottomTrailing) {
                    BHIcon(name: "user", size: 22).foregroundStyle(Theme.text2).frame(width: 44, height: 44)
                        .background(Theme.surface2, in: Circle()).overlay(Circle().strokeBorder(Theme.borderStrong, lineWidth: 1))
                    Circle().fill(state.banner.message == nil ? Theme.ok : Theme.warn).frame(width: 11, height: 11)
                        .overlay(Circle().strokeBorder(Theme.bg, lineWidth: 2))
                }
            }.accessibilityLabel("Settings")
            Spacer()
            Button {
                if let main = state.agents.first(where: { $0.isMain == true }) ?? state.agents.first { state.path.append(.chat(main.id)) }
            } label: {
                BHIcon(name: "newchat", size: 22).foregroundStyle(Theme.text).frame(width: 44, height: 44)
                    .background(Theme.surface2, in: Circle()).overlay(Circle().strokeBorder(Theme.borderStrong, lineWidth: 1))
            }.accessibilityLabel("New chat")
        }
        .padding(.horizontal, 20).padding(.vertical, 8).background(Theme.bg)
    }

    private var bottom: some View {
        HStack(spacing: 10) {
            Button { showApps = true } label: {
                BHIcon(name: "apps", size: 22).foregroundStyle(Theme.text).frame(width: 48, height: 48)
                    .background(Theme.surface, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
            }.accessibilityLabel("Apps")
            HStack(spacing: 10) {
                BHIcon(name: "search", size: 20).foregroundStyle(Theme.text3)
                TextField("Search", text: $query).focused($searching).font(.system(size: 17)).submitLabel(.search)
                if !query.isEmpty { Button { query = "" } label: { BHIcon(name: "x", size: 16).foregroundStyle(Theme.text3) }.accessibilityLabel("Clear search") }
            }
            .padding(.horizontal, 16).frame(height: 48)
            .background(Theme.surface, in: Capsule()).overlay(Capsule().strokeBorder(Theme.border, lineWidth: 1))
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 6)
        .background(Theme.bg.opacity(0.94))
    }
}

/// The apps grid behind the bottom-left button: every parity screen, with desktop icons.
struct AppsGridSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    private struct Tile: Identifiable { let id: String; let title: String; let icon: String; let dest: NavDestination }
    private let tiles = [
        Tile(id: "inbox", title: "Inbox", icon: "bell", dest: .inbox),
        Tile(id: "tasks", title: "Tasks", icon: "tasks", dest: .tasks),
        Tile(id: "routines", title: "Routines", icon: "routines", dest: .routines),
        Tile(id: "library", title: "Library", icon: "library", dest: .library),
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
                                .overlay(alignment: .topTrailing) {
                                    if t.id == "inbox", state.inboxUnread > 0 { Circle().fill(Theme.accent).frame(width: 9, height: 9).offset(x: 6, y: -4) }
                                }
                            Text(t.title).font(.system(size: 14)).foregroundStyle(Theme.text)
                        }
                        .frame(maxWidth: .infinity).frame(height: 88)
                        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12))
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

struct BotRow: View {
    @Environment(AppState.self) private var state
    let agent: Agent
    var body: some View {
        NavigationLink(value: NavDestination.chat(agent.id)) {
            HStack(spacing: 14) {
                BotAvatar(agent: agent, size: 54)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(agent.name).font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.text).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(RowTime.label(agent.lastActiveAt)).font(.system(size: 14)).foregroundStyle(Theme.text3).lineLimit(1)
                    }
                    HStack(spacing: 8) {
                        if agent.status != .idle { StatusDot(status: agent.status) }
                        Text(subtitle).font(.system(size: 15)).foregroundStyle(Theme.text3).lineLimit(1)
                        Spacer(minLength: 0)
                        if state.unreadAgents.contains(agent.id) || agent.markedUnread == true { Circle().fill(Theme.accent).frame(width: 9, height: 9) }
                    }
                }
            }
            .padding(.vertical, 10).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
    private var subtitle: String {
        if agent.status != .idle { return state.activity[agent.id] ?? agent.status.call }
        if let p = state.previews[agent.id], !p.isEmpty { return RowTime.plain(p) }
        return agent.role ?? ""
    }
}
