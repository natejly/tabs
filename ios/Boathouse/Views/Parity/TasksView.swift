import BoathouseKit
import SwiftUI

struct TasksView: View {
    @Environment(AppState.self) private var state
    @State private var tasks: [TaskItem] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            if tasks.isEmpty { LoadNote(error: error, empty: loaded ? "No tasks" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(tasks.sorted { ($0.startedAt ?? 0) > ($1.startedAt ?? 0) }) { t in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(t.title).font(.subheadline.weight(.medium)).lineLimit(2)
                        Spacer()
                        Pill(text: t.status, tone: t.status == "running" ? .info : t.status == "done" ? .ok : t.status == "failed" ? .bad : .plain)
                    }
                    Text("\(t.kind == "shell" ? "Shell" : "Subagent") · \(state.name(of: t.agentId))\(t.startedAt.map { " · started " + Fmt.relative(ms: $0) } ?? "")")
                        .font(.caption).foregroundStyle(Theme.text3)
                    if let r = t.result, !r.isEmpty {
                        Text(r).font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.text2).lineLimit(6).textSelection(.enabled)
                    }
                    if t.status == "running" {
                        Button("Cancel") { Task { if await state.attempt({ try await state.api?.cancelTask(t.id) }) { await load() } } }
                            .buttonStyle(AccentButtonStyle(tone: Theme.bad, filled: false)).disabled(!state.canWrite)
                    }
                }
            }
        }
        .parityChrome("Tasks")
        .refreshable { await load() }
        .task {
            // Poll while the screen is up, so a running task finishes on screen.
            while !Task.isCancelled { await load(); try? await Task.sleep(nanoseconds: 6_000_000_000) }
        }
    }

    private func load() async {
        do { tasks = try await state.api?.tasks() ?? []; error = nil } catch { if tasks.isEmpty { self.error = error.localizedDescription } }
        loaded = true
    }
}
