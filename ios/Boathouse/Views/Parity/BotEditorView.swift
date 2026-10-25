import BoathouseKit
import SwiftUI

/// Read-only Bot card. Changes go through chat with the Bot.
struct BotEditorView: View {
    @Environment(AppState.self) private var state
    let id: String
    @State private var workerTasks: [TaskItem] = []

    private var agent: Agent? { state.agent(id) }
    private var otherTasks: [TaskItem] { PlanOrder.visibleTasks(workerTasks).filter { !runningWorkers.contains($0) } }
    private var runningWorkers: [TaskItem] { workerTasks.filter { $0.status == "running" && $0.kind != "subagent" } }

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
                    if !runningWorkers.isEmpty {
                        Section("Background workers") {
                            ForEach(runningWorkers) { task in
                                WorkerCardRow(task: task, agentId: id)
                            }
                        }
                    }
                    if !otherTasks.isEmpty {
                        Section("Tasks") {
                            ForEach(otherTasks) { t in
                                HStack { Text(t.title).lineLimit(1); Spacer(); Pill(text: t.status.replacingOccurrences(of: "_", with: " ")) }
                            }
                        }
                    }
                    Section { Text("Ask this Bot in chat to change these.").font(.footnote).foregroundStyle(Theme.text3) }
                }
            } else {
                LoadNote(error: nil, empty: "This Bot is not on the boathouse any more.")
            }
        }
        .parityChrome(agent?.name ?? "Bot")
        .task(id: id) {
            workerTasks = (try? await state.api?.tasks(agentId: id)) ?? []
        }
    }
}

private struct WorkerCardRow: View {
    @Environment(AppState.self) private var state
    let task: TaskItem
    let agentId: String

    private static let kindLabel: [String: String] = ["cli": "Coding", "shell": "Shell", "build": "Build"]
    private var kindText: String { Self.kindLabel[task.kind ?? ""] ?? (task.kind ?? "") }

    private var elapsed: String {
        guard let started = task.startedAt else { return "" }
        let s = max(0, Int(Date().timeIntervalSince1970 * 1000 - started) / 1000)
        let m = s / 60; let h = m / 60
        if h > 0 { return "\(h)h \(m % 60)m" }
        if m > 0 { return "\(m)m \(s % 60)s" }
        return "\(s)s"
    }

    var body: some View {
        Button {
            if task.kind == "cli" { state.terminals = ScreenRoute(id: agentId) }
            else if task.kind == "shell" || task.kind == "build" { state.screen = ScreenRoute(id: agentId) }
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(task.title).font(.body).foregroundStyle(Theme.text).lineLimit(1)
                    Spacer()
                    Pill(text: kindText)
                }
                HStack(spacing: 6) {
                    ProgressView().scaleEffect(0.6).frame(width: 14, height: 14)
                    Text(elapsed).font(.caption).foregroundStyle(Theme.text3)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
