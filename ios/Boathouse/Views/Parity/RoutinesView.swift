import BoathouseKit
import SwiftUI

/// Routines with pause and resume for one routine. This is not the kill switch; resuming everything stays on the Mac.
struct RoutinesView: View {
    @Environment(AppState.self) private var state
    @State private var routines: [Routine] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            if routines.isEmpty { LoadNote(error: error, empty: loaded ? "No routines" : nil, retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(routines) { r in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(r.name).font(.subheadline.weight(.medium)).lineLimit(2)
                        Spacer()
                        if r.until == true { Pill(text: "Watch", tone: .info) }
                        Pill(text: RoutineText.stateLabel(r), tone: RoutineText.isActive(r) ? .ok : .plain)
                    }
                    Text("\(RoutineText.trigger(r)) · \(state.name(of: r.agentId))").font(.caption).foregroundStyle(Theme.text3)
                    Text(status(r)).font(.caption).foregroundStyle(Theme.text3)
                    if let t = r.reminder ?? r.prompt, !t.isEmpty { Text(t).font(.footnote).foregroundStyle(Theme.text2).lineLimit(3) }
                    HStack {
                        Button("Run") {
                            Task { if await state.attempt({ try await state.api?.runRoutine(r.id) }) { state.show("Running.") } }
                        }.buttonStyle(AccentButtonStyle(filled: false)).disabled(!state.canWrite).accessibilityLabel("Run \(r.name)")
                        if RoutineText.canTogglePause(r) {
                            Button(RoutineText.isActive(r) ? "Pause" : "Resume") {
                                Task { if await state.attempt({ _ = try await state.api?.setRoutinePaused(r.id, paused: RoutineText.isActive(r)) }) { await load() } }
                            }.buttonStyle(AccentButtonStyle(filled: false)).disabled(!state.canWrite).accessibilityLabel(RoutineText.isActive(r) ? "Pause \(r.name)" : "Resume \(r.name)")
                        }
                    }
                }
            }
        }
        .parityChrome("Routines")
        .refreshable { await load() }
        .task { await load() }
    }

    private func status(_ r: Routine) -> String {
        var parts: [String] = []
        if let n = r.needs { parts.append(n) }
        else if r.state == "active", let next = r.nextRunAt { parts.append("Next " + Fmt.relative(ms: next)) }
        else if r.state == "done" { parts.append("Done") } else if r.state != "active" { parts.append("Paused") }
        if let l = r.lastResult {
            let what = l.outcome == "reported" ? "Reported" : l.outcome == "quiet" ? "Nothing to report" : l.outcome == "error" ? "Error" : l.outcome.capitalized
            parts.append("Last \(Fmt.relative(ms: l.at)) · \(what)")
        } else if let at = r.lastRunAt { parts.append("Ran " + Fmt.relative(ms: at)) } else { parts.append("Never run") }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        do { routines = try await state.api?.routines() ?? []; error = nil } catch { if routines.isEmpty { self.error = error.localizedDescription } }
        loaded = true
    }
}
