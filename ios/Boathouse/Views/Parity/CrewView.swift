import BoathouseKit
import SwiftUI

/// A crew: members and Stop in the header, then the Thread (the shared chat) and Crew settings. Bot-to-Bot Activity is Dev-only.
struct CrewView: View {
    @Environment(AppState.self) private var state
    let id: String

    var body: some View {
        // The crew header (avatar, name, members, ⋯ menu) lives in ChatView's top bar.
        ChatView(id: id, isCrew: true)
            .background(Theme.bg)
            .task(id: id) { await state.loadFloor(id) }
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
                        ForEach(members) { a in HStack { BotCrewmate(agent: a, size: 28); Text(a.name) } }
                    }
                    Section { Text("Ask in the thread to change the crew.").font(.footnote).foregroundStyle(Theme.text3) }
                }
            }
            .parityChrome("Crew")
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
    }
}
