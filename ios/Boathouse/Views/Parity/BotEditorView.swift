import BoathouseKit
import SwiftUI

/// Read-only Bot card. Changes go through chat with the Bot.
struct BotEditorView: View {
    @Environment(AppState.self) private var state
    let id: String

    private var agent: Agent? { state.agent(id) }

    var body: some View {
        Group {
            if let agent {
                let profile = BotProfile(agent: agent, crews: state.crews)
                List {
                    Section {
                        LabeledContent("Name", value: profile.name)
                        LabeledContent("Avatar", value: profile.avatar)
                        LabeledContent("Model", value: profile.model)
                        LabeledContent("Pinned", value: profile.pinned ? "Yes" : "No")
                        LabeledContent("Crews", value: profile.crews.isEmpty ? "None" : profile.crews.joined(separator: ", "))
                    }
                    Section("Instructions") {
                        Text(profile.instructions.isEmpty ? "None" : profile.instructions).font(.body).textSelection(.enabled)
                    }
                    Section("Proactivity") { Text(profile.proactivity).font(.body) }
                    Section { Text("Ask this Bot in chat to change these.").font(.footnote).foregroundStyle(Theme.text3) }
                }
            } else {
                LoadNote(error: nil, empty: "This Bot is not on the boathouse any more.")
            }
        }
        .parityChrome(agent?.name ?? "Bot")
    }
}
