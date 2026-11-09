import BoathouseKit
import SwiftUI

/// Home: desktop sidebar sections (Pinned, crews, Recent, Bench) as a phone list of bots.
struct SidebarView: View {
    @Environment(AppState.self) private var state
    @State private var showSettings = false
    @State private var showApps = false
    @State private var showNewCrew = false
    @State private var query = ""
    @FocusState private var searching: Bool
    @State private var showHidden = false
    @State private var collapsed: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "rail-collapsed") ?? [])

    private var rail: RailModel {
        Rail.model(agents: state.agents, crewsState: state.crews, unread: state.unreadAgents.union(state.agents.filter { $0.markedUnread == true }.map(\.id)), nowMs: Date().timeIntervalSince1970 * 1000)
    }

    private func toggle(_ key: String) {
        withAnimation(.easeInOut(duration: 0.2)) { if collapsed.contains(key) { collapsed.remove(key) } else { collapsed.insert(key) } }
        UserDefaults.standard.set(Array(collapsed), forKey: "rail-collapsed")
    }

    var body: some View {
        @Bindable var s = state
        let r = rail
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
                    if let main = state.agents.first(where: { $0.isMain == true }) { BotRow(agent: main) }
                    group("pinned", "Pinned", ids: r.pinned)
                    ForEach(r.crews, id: \.crew.id) { t in
                        group("crew-" + t.crew.id, t.crew.name, ids: t.homeMembers, crew: t.crew.id)
                    }
                    group("recent", "Recent", ids: r.recent) // the Bench is Dev-only
                    let un = Rail.unlisted(agents: state.agents)
                    if !un.isEmpty {
                        Button { withAnimation(.easeInOut(duration: 0.2)) { showHidden.toggle() } } label: {
                            HStack(spacing: 8) {
                                Text("Hidden (\(un.count))").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.text3)
                                BHIcon(name: "chevron", size: 14).foregroundStyle(Theme.text3).rotationEffect(.degrees(showHidden ? 90 : 0))
                            }
                        }.buttonStyle(.plain).padding(.top, 22).padding(.bottom, 8)
                        if showHidden { ForEach(un) { BotRow(agent: $0) } }
                    }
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
        .sheet(isPresented: $s.showNewBot) { NewBotSheet() }
        .sheet(isPresented: $showNewCrew) { NewCrewSheet() }
        .sheet(isPresented: $showApps) { AppsGridSheet().presentationDetents([.medium]) }
    }

    @ViewBuilder private func group(_ key: String, _ title: String, ids: [String], crew: String? = nil) -> some View {
        let bots = ids.compactMap { state.agent($0) }
        if !bots.isEmpty || crew != nil {
            HStack(spacing: 8) {
                Button { toggle(key) } label: {
                    HStack(spacing: 8) {
                        Text(title).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.text3).lineLimit(1)
                        BHIcon(name: "chevron", size: 14).foregroundStyle(Theme.text3).rotationEffect(.degrees(collapsed.contains(key) ? 0 : 90))
                    }
                }.buttonStyle(.plain)
                Spacer()
            }
            .padding(.top, 22).padding(.bottom, 8)
            if !collapsed.contains(key) {
                if let c = crew.flatMap({ state.crew($0) }) { CrewRow(crew: c) }
                ForEach(bots) { BotRow(agent: $0) }
            }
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
            // One tap from the Bot list to the waiting approvals.
            if !state.pendingList.isEmpty {
                Button { state.path.append(.inbox) } label: {
                    HStack(spacing: 6) { BHIcon(name: "bell", size: 18); Text("\(state.pendingList.count) need\(state.pendingList.count == 1 ? "s" : "") your OK").font(.system(size: 15, weight: .medium)) }
                        .foregroundStyle(Theme.text).padding(.horizontal, 14).frame(height: 44)
                        .background(Theme.surface2, in: Capsule()).overlay(Capsule().strokeBorder(Theme.accent, lineWidth: 1))
                }
            }
            Menu {
                Button { state.showNewBot = true } label: { Label("New bot", systemImage: "person.crop.circle.badge.plus") }
                Button {
                    if let main = state.agents.first(where: { $0.isMain == true }) ?? state.agents.first { state.open(.chat(main.id)) }
                } label: { Label("New chat", systemImage: "square.and.pencil") }
                Button { showNewCrew = true } label: { Label("New crew", systemImage: "person.3") }
            } label: {
                Image(systemName: "plus").font(.system(size: 20, weight: .medium)).foregroundStyle(Theme.text).frame(width: 44, height: 44)
                    .background(Theme.surface2, in: Circle()).overlay(Circle().strokeBorder(Theme.borderStrong, lineWidth: 1))
            }.accessibilityLabel("New bot, chat or crew")
        }
        .padding(.horizontal, 20).padding(.vertical, 8).background(Theme.bg)
    }

    private var bottom: some View {
        HStack(spacing: 8) {
            Button { showApps = true } label: {
                BHIcon(name: "apps", size: 22).foregroundStyle(Theme.text).frame(width: 48, height: 48)
                    .background(Theme.surface, in: Circle()).overlay(Circle().strokeBorder(Theme.border, lineWidth: 1))
                    .overlay(alignment: .topTrailing) { if state.inboxBadge > 0 { CountDot(n: state.inboxBadge).offset(x: 4, y: -2) } }
            }.accessibilityLabel("Apps")
            HStack(spacing: 8) {
                BHIcon(name: "search", size: 20).foregroundStyle(Theme.text3)
                TextField("Search", text: $query).focused($searching).font(.system(size: 17)).submitLabel(.search)
                if !query.isEmpty { Button { query = "" } label: { BHIcon(name: "x", size: 16).foregroundStyle(Theme.text3) }.accessibilityLabel("Clear search") }
            }
            .padding(.horizontal, 16).frame(height: 48)
            .background(Theme.surface, in: Capsule()).overlay(Capsule().strokeBorder(Theme.border, lineWidth: 1))
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 8)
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
                                    if t.id == "inbox", state.inboxBadge > 0 { CountDot(n: state.inboxBadge).offset(x: 10, y: -6) }
                                }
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
                        Text(needsOK ? "Needs your OK" : subtitle).font(.system(size: 15, weight: needsOK ? .medium : .regular)).foregroundStyle(needsOK ? Theme.accent : Theme.text3).lineLimit(1)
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
                unread: state.unreadAgents.contains(agent.id) || agent.markedUnread == true, needsOK: state.approvalBotIds.contains(agent.id)) { BotAvatar(agent: agent, size: 54) }
            .opacity(agent.hidden == true || agent.archived == true ? 0.6 : 1)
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
    private var subtitle: String {
        if agent.status == .waiting { return "Needs your OK" }
        if let p = state.previews[agent.id], !p.isEmpty { return RowTime.plain(p) }
        return agent.role ?? ""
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
                unread: state.unreadAgents.contains(crew.id)) { CrewAvatar(members: members, size: 54) }
            .contextMenu {
                Button { state.path.append(.crewDetails(crew.id)) } label: {
                    Label("Details", systemImage: "info.circle")
                }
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
                                BotAvatar(agent: a, size: 36)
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
