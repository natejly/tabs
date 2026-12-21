import BoathouseKit
import SwiftUI

/// Workflows on the phone (automation-10): Needs you first, then every run. Answer a question (with an optional reason), Resume a failed or paused run, Cancel one that is going.
/// Same routes as the desktop page; "All servers" merges the linked computers, each row named with its computer. Needs the Labs switch "Workflows" on the Mac.
struct WorkflowsView: View {
    @Environment(AppState.self) private var state
    @State private var runs: [WorkflowRunInfo]?
    @State private var servers: [WorkflowServerInfo] = []
    @State private var server = "this"
    @State private var note: String?
    @State private var reasons: [String: String] = [:]
    @State private var busy: String?

    var body: some View {
        List {
            if servers.count > 1 {
                Section { Picker("Server", selection: $server) {
                    ForEach(servers) { s in Text(s.`self` == true ? "This server" : s.label + (s.online ? "" : " (offline)")).tag(s.id) }
                    Text("All servers").tag("all")
                } }
            }
            if let note { Section { Text(note).font(.footnote).foregroundStyle(Theme.warn) } }
            if let runs {
                let need = Workflows.needsYou(runs)
                if !need.isEmpty { Section("Needs you") { ForEach(need) { row($0) } } }
                Section("Runs") {
                    ForEach(runs.filter { r in !need.contains(where: { $0.id == r.id && $0.server == r.server }) }) { row($0) }
                    if runs.isEmpty { Text("No workflow runs.").foregroundStyle(Theme.text3) }
                }
            } else if note == nil { Section { ProgressView() } }
        }
        .navigationTitle("Workflows").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task(id: server) { await load() }
    }

    private func key(_ r: WorkflowRunInfo) -> String { "\(r.server?.id ?? "this")/\(r.id)" }

    @ViewBuilder private func row(_ r: WorkflowRunInfo) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(r.heading).font(.body.weight(.medium)).lineLimit(2)
                Spacer()
                Pill(text: r.isQuestion ? "Question" : r.status.capitalized, tone: r.status == "failed" ? .bad : r.isQuestion ? .warn : r.status == "done" ? .ok : .plain)
            }
            Text(r.line).font(.caption).foregroundStyle(Theme.text3).lineLimit(3)
            if let s = r.server, server == "all" { Text(s.label).font(.caption2).foregroundStyle(Theme.text3) }
            if r.isQuestion, let w = r.waiting {
                TextField("Reason (optional)", text: Binding(get: { reasons[key(r)] ?? "" }, set: { reasons[key(r)] = $0 })).textFieldStyle(.roundedBorder).font(.footnote)
                HStack {
                    ForEach(w.options ?? [], id: \.self) { o in Button(o) { act(r) { try await $0.workflowAnswer(r, choice: o, reason: reasons[key(r)]) } }.buttonStyle(.bordered) }
                    Button("Withdraw", role: .cancel) { act(r) { try await $0.workflowAnswer(r, choice: nil, reason: reasons[key(r)]) } }.buttonStyle(.borderless)
                }.disabled(busy == key(r))
            }
            HStack {
                if r.canResume { Button("Resume") { act(r) { try await $0.workflowResume(r) } }.buttonStyle(.borderedProminent) }
                if r.canCancel { Button("Cancel run", role: .destructive) { act(r) { try await $0.workflowCancel(r) } }.buttonStyle(.bordered) }
            }.disabled(busy == key(r))
        }.padding(.vertical, 2)
    }

    private func act(_ r: WorkflowRunInfo, _ f: @escaping (BoathouseAPI) async throws -> Void) {
        guard let api = state.api else { return }
        busy = key(r)
        Task {
            defer { busy = nil }
            do { try await f(api); note = nil; reasons[key(r)] = nil } catch { note = Visibility.errorText(error.localizedDescription) }
            await load()
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        do {
            if servers.isEmpty { servers = (try? await api.workflowServers()) ?? [] }
            runs = try await api.workflowRuns(server: server); note = nil
        } catch { note = Visibility.errorText(error.localizedDescription); if runs == nil { runs = [] } }
    }
}
