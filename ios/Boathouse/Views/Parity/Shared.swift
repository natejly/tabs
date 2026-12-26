import BoathouseKit
import SwiftUI

extension AppState {
    /// Writes are disabled unless the app is fully connected (same rule as approvals and sends).
    var canWrite: Bool { banner.canWrite }

    /// Runs a write; a failure shows as a toast. Returns whether it worked.
    @discardableResult
    func attempt(_ f: () async throws -> Void) async -> Bool {
        guard canWrite else { show("You are offline. Try again when you are back at the dock."); return false }
        do { try await f(); return true } catch { show(OwnerOnly.text(error)); return false }
    }
}

extension View {
    /// Off and dimmed on a phone the server would refuse. Rows here set their own text color, so `disabled` alone would leave them looking live.
    func needsFullControl(_ limited: Bool) -> some View { disabled(limited).opacity(limited ? 0.4 : 1) }
}

/// Says why controls on this screen are off, on a phone paired without full control. Nothing otherwise.
struct LimitedNote: View {
    @Environment(AppState.self) private var state
    var body: some View {
        if state.limited {
            Section { Label { Text(.init(OwnerOnly.note)) } icon: { Image(systemName: "lock") }.font(.footnote).foregroundStyle(Theme.text2) }
        }
    }
}

/// One-tap Retry for a failed, retryable job; a failure shows as a toast, then `done` refreshes.
struct RetryButton: View {
    @Environment(AppState.self) private var state
    let id: String
    var done: () async -> Void = {}
    var body: some View {
        Button("Retry") { Task { _ = await state.attempt { try await state.api?.retryTask(id) }; await done() } }
            .buttonStyle(AccentButtonStyle(filled: false)).disabled(!state.canWrite)
    }
}

/// Chat card for a failed job: always shown; Retry only while the task is still retryable (desktop `RetryTask`).
struct FailedTaskCard: View {
    @Environment(AppState.self) private var state
    let event: TaskEventBody
    let agentId: String
    @State private var task: TaskItem?
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("Job failed").font(.caption.weight(.semibold)).foregroundStyle(Theme.text3)
                Text(event.title).font(.subheadline).foregroundStyle(Theme.text).lineLimit(2)
            }
            Spacer()
            if let t = task, t.canRetry { RetryButton(id: t.id) { await load() } }
        }.padding(10).card()
        .task(id: event.taskId) { await load() }
    }
    private func load() async { task = try? await state.api?.tasks(agentId: agentId).first { $0.id == event.taskId } }
}

struct Pill: View {
    enum Tone { case ok, warn, bad, info, plain }
    let text: String
    var tone: Tone = .plain
    var body: some View {
        Text(text).font(.caption2.weight(.semibold)).padding(.horizontal, 8).padding(.vertical, 2)
            .foregroundStyle(color).background(color.opacity(0.14), in: Capsule())
    }
    private var color: Color {
        switch tone { case .ok: return Theme.ok; case .warn: return Theme.warn; case .bad: return Theme.bad; case .info: return Theme.info; case .plain: return Theme.text3 }
    }
}

/// Inline load error with a retry, and an empty message.
struct LoadNote: View {
    let error: String?
    let empty: String?
    var retry: (() -> Void)?
    var loading = false
    var body: some View {
        if error == nil, empty == nil, loading {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
        } else if let error {
            VStack(spacing: 8) {
                Text(Visibility.surfaceError(error)).font(.footnote).foregroundStyle(Theme.bad).multilineTextAlignment(.center)
                if let retry { Button(action: retry) { Text("Try again").tapTarget() }.font(.footnote.weight(.semibold)).buttonStyle(.borderless) }
            }.frame(maxWidth: .infinity).padding(.vertical, 12)
        } else if let empty {
            Text(empty).font(.footnote).foregroundStyle(Theme.text3).frame(maxWidth: .infinity).padding(.vertical, 24)
        }
    }
}

extension View {
    /// Themed list/form chrome shared by the parity screens.
    func parityChrome(_ title: String) -> some View {
        scrollContentBackground(.hidden).background(Theme.bg).navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    }
}

enum HHMM {
    static func date(_ s: String) -> Date {
        let p = s.split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: p.first ?? 9, minute: p.count > 1 ? p[1] : 0, second: 0, of: Date()) ?? Date()
    }
    static func string(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: d)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }
}

/// One routine as a plain list row (mirrors desktop RoutineCard): title + toggle, schedule, next/last, 2-line prompt preview that expands on tap.
struct RoutineCard: View {
    @Environment(AppState.self) private var state
    let routine: Routine
    var agentName: String? = nil
    /// Reload after the toggle: the row draws the routine it was given.
    var changed: () async -> Void = {}
    @State private var expanded = false
    @State private var running = false
    var body: some View {
        let now = Date().timeIntervalSince1970 * 1000
        let sub = RoutineText.trigger(routine) + (agentName.map { " · \($0)" } ?? "")
        let preview = routine.reminder ?? routine.prompt ?? ""
        VStack(alignment: .leading, spacing: Metrics.tight) {
            HStack(alignment: .center, spacing: Metrics.inner) {
                Text(routine.name).font(.body).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 0)
                if RoutineText.canTogglePause(routine) {
                    Toggle(routine.name, isOn: Binding(
                        get: { RoutineText.isActive(routine) },
                        set: { _ in toggle() }
                    )).labelsHidden().toggleStyle(.switch)
                }
            }
            Text(sub).font(.caption).foregroundStyle(Theme.text2).lineLimit(1)
            Text("\(RoutineText.nextText(routine, now: now)) · \(RoutineText.lastText(routine, now: now))")
                .font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
            if let why = RoutineText.failure(routine) { Text(why).font(.caption).foregroundStyle(Theme.bad) }
            if !preview.isEmpty {
                Button { expanded.toggle() } label: {
                    Text(preview).font(.caption).foregroundStyle(Theme.text3).multilineTextAlignment(.leading)
                        .lineLimit(expanded ? nil : 2)
                        .frame(maxWidth: .infinity, minHeight: Metrics.tap, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(expanded ? "expanded" : "collapsed")
            }
            Button { run() } label: { Label("Run now", systemImage: "play").tapTarget() }
                .font(.footnote.weight(.semibold)).buttonStyle(.borderless).disabled(running || !state.canWrite)
                .accessibilityLabel("Run \(routine.name) now")
        }
        .opacity(RoutineText.isActive(routine) ? 1 : 0.6)
    }

    private func run() {
        running = true
        Task {
            if await state.attempt({ try await state.api?.runRoutine(routine.id) }) { state.show("\(routine.name) started.") }
            await changed()
            running = false
        }
    }

    private func toggle() {
        Task {
            await state.attempt { _ = try await state.api?.setRoutinePaused(routine.id, paused: RoutineText.isActive(routine)) }
            await changed()
        }
    }
}
