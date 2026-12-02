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

/// Crew settings: the shared brief and member list live with the crew.
struct CrewSettingsView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let id: String

    private var crew: Crew? { state.crew(id) }
    private var bots: [Agent] { state.agents.filter { $0.kind == "bot" && $0.archived != true } }
    @State private var name = ""
    @State private var instructions = ""
    @State private var memberIds: Set<String> = []
    @State private var fileCount: Int?
    @State private var busy = false
    @State private var deleting = false

    var body: some View {
        NavigationStack {
            Form {
                if let crew {
                    Section("Name") {
                        TextField("Name", text: $name)
                            .onChange(of: name) { if $0.count > 60 { name = String($0.prefix(60)) } }
                    }
                    Section("Brief") {
                        TextEditor(text: $instructions).frame(minHeight: 120)
                            .onChange(of: instructions) { if $0.count > CrewColors.maxInstructions { instructions = String($0.prefix(CrewColors.maxInstructions)) } }
                    }
                    Section("Members") {
                        if bots.isEmpty { Text("No Bots yet").foregroundStyle(Theme.text3) }
                        ForEach(bots) { a in
                            let selected = memberIds.contains(a.id)
                            Button {
                                if selected { memberIds.remove(a.id) } else { memberIds.insert(a.id) }
                            } label: {
                                HStack {
                                    BotCrewmate(agent: a, size: 32)
                                    Text(a.name).foregroundStyle(Theme.text)
                                    Spacer()
                                    if selected { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                                }
                            }.buttonStyle(.plain)
                        }
                    }
                    Section {
                        Button("Ungroup") {
                            Task {
                                if await state.rowAction({ try await $0.deleteCrew(id); return nil }) {
                                    dismiss()
                                    state.path = []
                                }
                            }
                        }
                        Button(fileCount == nil ? "Loading files…" : "Delete crew", role: .destructive) { deleting = true }
                            .disabled(fileCount == nil)
                    }
                    .disabled(busy)
                    .confirmationDialog("Delete \(crew.name)?", isPresented: $deleting, titleVisibility: .visible) {
                        Button("Delete crew", role: .destructive) {
                            Task {
                                guard fileCount != nil else { return }
                                if await state.rowAction({ try await $0.deleteCrew(id, files: true); return nil }) {
                                    dismiss()
                                    state.path = []
                                }
                            }
                        }
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text(fileCount == 0 ? "This can't be undone." : "This deletes \(fileCount ?? 0) \(fileCount == 1 ? "file" : "files"). This can't be undone.")
                    }
                }
            }
            .parityChrome(crew?.name ?? "Crew")
            .task(id: id) {
                guard let crew else { return }
                name = crew.name
                instructions = crew.instructions ?? ""
                memberIds = Set(crew.memberIds)
                fileCount = (try? await state.api?.fileTree(agentId: id, ownerKind: "crew"))?.files.count
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        guard let crew else { return }
                        busy = true
                        Task {
                            let saved = await state.rowAction { try await $0.updateCrew(id, CrewPatch(name: name.trimmingCharacters(in: .whitespacesAndNewlines), instructions: instructions, memberIds: crew.orderedMembers(selected: memberIds))); return nil }
                            busy = false
                            if saved { dismiss() }
                        }
                    }.disabled(busy || crew == nil || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
