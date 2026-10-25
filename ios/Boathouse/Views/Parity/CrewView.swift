import BoathouseKit
import SwiftUI

/// A crew: members and Stop in the header, then the Thread (the shared chat) and Crew settings. Bot-to-Bot Activity is Dev-only.
struct CrewView: View {
    @Environment(AppState.self) private var state
    let id: String
    @State private var showSettings = false
    @State private var confirmStop = false

    private var crew: Crew? { state.crew(id) }
    private var running: Bool { state.crewFloors[id]?.running == true }

    var body: some View {
        VStack(spacing: 0) {
            if let crew { header(crew) }
            ChatView(id: id, isCrew: true)
        }
        .background(Theme.bg)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                HStack {
                    if running { Button("Stop") { confirmStop = true }.tint(Theme.bad).disabled(!state.canWrite) }
                    Button { showSettings = true } label: { BHIcon(name: "settings", size: 20) }.accessibilityLabel("Crew settings")
                }
            }
        }
        .task(id: id) { await state.loadFloor(id) }
        .sheet(isPresented: $showSettings) { CrewSettingsView(id: id) }
        .confirmationDialog("Stop this crew?", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop crew", role: .destructive) { Task { await state.stopCrew(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Every Bot rowing in this crew's thread holds water. You can send the next message afterwards.") }
    }

    private func header(_ crew: Crew) -> some View {
        let members = crew.memberIds.compactMap { state.agent($0) }
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                CrewAvatar(members: members, size: 36)
                Text("Crew · \(members.count) \(members.count == 1 ? "Bot" : "Bots")").font(.caption).foregroundStyle(Theme.text3)
                if running { Pill(text: "Drive", tone: .ok) }
                if let p = state.crewFloors[id]?.paused { Text(p).font(.caption).foregroundStyle(Theme.warn).lineLimit(1) }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(members) { a in
                        NavigationLink(value: NavDestination.chat(a.id)) {
                            VStack(spacing: 2) { BotAvatar(agent: a, size: 36); Text(a.name).font(.caption2).lineLimit(1).frame(maxWidth: 56) }
                        }.buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Crew settings, read-only. Ask in the thread to change them.
struct CrewSettingsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let id: String

    private var crew: Crew? { state.crew(id) }
    private var members: [Agent] { (crew?.memberIds ?? []).compactMap { state.agent($0) } }

    var body: some View {
        NavigationStack {
            List {
                if let crew {
                    LabeledContent("Name", value: crew.name)
                    LabeledContent("Color", value: CrewColors.label(crew.color ?? "gray"))
                    Section("Instructions") { Text((crew.instructions ?? "").isEmpty ? "None" : crew.instructions!).font(.body) }
                    Section("Members") {
                        if members.isEmpty { Text("None").foregroundStyle(Theme.text3) }
                        ForEach(members) { a in HStack { BotAvatar(agent: a, size: 28); Text(a.name) } }
                    }
                    Section { Text("Ask in the thread to change the crew.").font(.footnote).foregroundStyle(Theme.text3) }
                }
            }
            .parityChrome("Crew")
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
    }
}
