import BoathouseKit
import SwiftUI

struct SidebarView: View {
    @Environment(AppState.self) private var state
    @State private var showSettings = false

    private var rail: RailModel {
        Rail.model(agents: state.agents, crewsState: state.crews, unread: state.unreadAgents.union(state.agents.filter { $0.markedUnread == true }.map(\.id)), nowMs: Date().timeIntervalSince1970 * 1000)
    }

    var body: some View {
        let r = rail
        List {
            if let main = state.agents.first(where: { $0.isMain == true }) {
                Section { BotRow(agent: main) }
            }
            if !r.pinned.isEmpty { Section("Pinned") { ForEach(r.pinned, id: \.self) { id in if let a = state.agent(id) { BotRow(agent: a) } } } }
            if !r.crews.isEmpty {
                Section("Crews") {
                    ForEach(r.crews, id: \.crew.id) { t in
                        NavigationLink(value: NavDestination.crew(t.crew.id)) {
                            Label(t.crew.name, systemImage: "person.3").font(.body.weight(.medium))
                        }
                        ForEach(t.homeMembers, id: \.self) { id in if let a = state.agent(id) { BotRow(agent: a).padding(.leading, 18) } }
                    }
                }
            }
            if !r.recent.isEmpty { Section("Recent") { ForEach(r.recent, id: \.self) { id in if let a = state.agent(id) { BotRow(agent: a) } } } }
            if !r.bench.isEmpty { Section("Bench") { ForEach(r.bench, id: \.self) { id in if let a = state.agent(id) { BotRow(agent: a) } } } }
            // EXTENSION POINT: one row per parity screen.
            Section("More") {
                NavigationLink(value: NavDestination.inbox) {
                    HStack { Label("Inbox", systemImage: "tray"); Spacer(); if state.inboxUnread > 0 { Text("\(state.inboxUnread)").font(.caption.weight(.semibold)).foregroundStyle(Theme.accent) } }
                }
                NavigationLink(value: NavDestination.tasks) { Label("Tasks", systemImage: "checklist") }
                NavigationLink(value: NavDestination.routines) { Label("Routines", systemImage: "clock") }
                NavigationLink(value: NavDestination.library) { Label("Library", systemImage: "books.vertical") }
                NavigationLink(value: NavDestination.apps) { Label("Apps", systemImage: "square.grid.2x2") }
                NavigationLink(value: NavDestination.settings) { Label("Settings", systemImage: "slider.horizontal.3") }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .listRowBackground(Theme.surface)
        .navigationTitle("Boathouse")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button { showSettings = true } label: { Image(systemName: "gearshape") } }
        }
        .refreshable { await state.refresh() }
        .sheet(isPresented: $showSettings) { AppSettingsSheet() }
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

struct BotRow: View {
    @Environment(AppState.self) private var state
    let agent: Agent
    var body: some View {
        NavigationLink(value: NavDestination.chat(agent.id)) {
            HStack(spacing: 12) {
                BotAvatar(agent: agent, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(agent.name).font(.body.weight(.medium)).lineLimit(1)
                    Text(subtitle).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                }
                Spacer()
                if state.unreadAgents.contains(agent.id) || agent.markedUnread == true { Circle().fill(Theme.accent).frame(width: 8, height: 8) }
                StatusDot(status: agent.status)
            }
        }
    }
    private var subtitle: String {
        if agent.status != .idle { return state.activity[agent.id] ?? agent.status.call }
        return agent.role ?? ""
    }
}
