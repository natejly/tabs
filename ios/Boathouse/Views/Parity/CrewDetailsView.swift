import BoathouseKit
import SwiftUI

struct CrewDetailsView: View {
    @Environment(AppState.self) private var state
    let id: String
    @State private var crewRoutines: [Routine] = []

    private var crew: Crew? { state.crews.crews.first { $0.id == id } }

    var body: some View {
        Group {
            if let crew {
                let members = crew.memberIds.compactMap { state.agent($0) }
                List {
                    if !members.isEmpty {
                        Section("Members") {
                            ForEach(members) { a in
                                Button {
                                    state.path.append(.chat(a.id))
                                } label: {
                                    HStack {
                                        BotAvatar(agent: a, size: 36)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(a.name).font(.body).foregroundStyle(Theme.text)
                                            if let role = a.role, !role.isEmpty { Text(role).font(.caption).foregroundStyle(Theme.text3) }
                                        }
                                        Spacer()
                                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.text3).accessibilityHidden(true)
                                    }
                                }
                            }
                        }
                    }
                    Section("Purpose") {
                        Text((crew.instructions ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                             ? "No purpose set."
                             : crew.instructions ?? "")
                            .font(.body).textSelection(.enabled)
                    }
                    Section("Routines") {
                        if crewRoutines.isEmpty {
                            Text("No routines yet").font(.footnote).foregroundStyle(Theme.text3)
                        } else {
                            ForEach(crewRoutines) { r in RoutineCard(routine: r) }
                        }
                    }
                }
            } else {
                LoadNote(error: nil, empty: "This crew is not on the boathouse any more.")
            }
        }
        .parityChrome(crew?.name ?? "Crew")
        .task(id: id) {
            guard let c = crew else { return }
            let ids = c.memberIds
            var all: [Routine] = []
            for aid in ids {
                if let r = try? await state.api?.routines(agentId: aid) { all.append(contentsOf: r) }
            }
            crewRoutines = all
        }
    }
}
