import BoathouseKit
import SwiftUI

struct CrewDetailsView: View {
    @Environment(AppState.self) private var state
    let id: String
    @State private var crewRoutines: [Routine] = []
    @State private var crewFiles: [FileNode] = []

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
                                        BotCrewmate(agent: a, size: 36)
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
                    if !crewFiles.isEmpty {
                        Section("Files") {
                            ForEach(crewFiles) { f in
                                Button {
                                    state.path.append(.viewer(ViewerItem(kind: .file(f.id), title: f.label, agentId: crew.id, returnToFiles: false)))
                                } label: {
                                    HStack {
                                        Image(systemName: AttachmentKind(kind: f.kind, name: f.label).symbol).foregroundStyle(Theme.text2)
                                        Text(f.label)
                                        Spacer()
                                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.text3).accessibilityHidden(true)
                                    }
                                }
                            }
                        }
                    }
                    if !crewRoutines.isEmpty {
                        Section("Routines") {
                            ForEach(crewRoutines) { r in RoutineCard(routine: r, changed: { await loadRoutines() }) }
                        }
                    }
                }
            } else {
                LoadNote(error: nil, empty: "This crew is not on the boathouse any more.")
            }
        }
        .parityChrome(crew?.name ?? "Crew")
        .reloadsRoutines(crewRoutines) { await loadRoutines() }
        .task(id: id) {
            guard let c = crew else { return }
            async let routines = state.api?.routines(agentId: c.id)
            async let files = state.api?.fileTree(agentId: c.id, ownerKind: "crew")
            crewRoutines = (try? await routines) ?? []
            crewFiles = (try? await files)?.files ?? []
        }
    }

    private func loadRoutines() async { crewRoutines = (try? await state.api?.routines(agentId: id)) ?? crewRoutines }
}
