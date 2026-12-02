import BoathouseKit
import SwiftUI

/// Library and Files in one place: the library items, or the Bot's files. The Bot is the one chosen in the Library's chips (or the main Bot).
struct LibraryHubView: View {
    @Environment(AppState.self) private var state
    @AppStorage("library.agentId") private var agentId = ""
    @State private var tab = 0

    private var fileAgent: String? { state.agent(agentId)?.id ?? state.agents.first { $0.isMain == true }?.id ?? state.agents.first?.id }

    var body: some View {
        VStack(spacing: 0) {
            Picker("", selection: $tab) { Text("Library").tag(0); Text("Files").tag(1) }
                .pickerStyle(.segmented).padding(.horizontal, 16).padding(.vertical, 8)
            if tab == 0 { LibraryView() } else if let id = fileAgent { FilesView(agentId: id) } else { Spacer() }
        }
        .background(Theme.page)
        .navigationTitle("Library").navigationBarTitleDisplayMode(.inline)
    }
}
