import BoathouseKit
import SwiftUI

extension AppState {
    /// Writes are disabled unless the app is fully connected (same rule as approvals and sends).
    var canWrite: Bool { banner.canWrite }

    /// Runs a write; a failure shows as a toast. Returns whether it worked.
    @discardableResult
    func attempt(_ f: () async throws -> Void) async -> Bool {
        guard canWrite else { show("You are offline. Try again when you are back at the dock."); return false }
        do { try await f(); return true } catch { show(error.localizedDescription); return false }
    }
}

struct Pill: View {
    enum Tone { case ok, warn, bad, info, plain }
    let text: String
    var tone: Tone = .plain
    var body: some View {
        Text(text).font(.caption2.weight(.semibold)).padding(.horizontal, 7).padding(.vertical, 2)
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
    var body: some View {
        if let error {
            VStack(spacing: 6) {
                Text(Visibility.surfaceError(error)).font(.footnote).foregroundStyle(Theme.bad).multilineTextAlignment(.center)
                if let retry { Button("Try again", action: retry).font(.footnote.weight(.semibold)) }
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

/// One routine row: name, trigger+next, last run, toggle.
struct RoutineRowView: View {
    @Environment(AppState.self) private var state
    let routine: Routine
    var body: some View {
        let now = Date().timeIntervalSince1970
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(routine.name).font(.body)
                Text(RoutineText.trigger(routine)).font(.caption).foregroundStyle(Theme.text2)
                Text("\(RoutineText.nextText(routine, now: now)) · \(RoutineText.lastText(routine, now: now))")
                    .font(.caption).foregroundStyle(Theme.text3)
            }
            Spacer()
            if RoutineText.canTogglePause(routine) {
                Toggle("", isOn: Binding(
                    get: { RoutineText.isActive(routine) },
                    set: { _ in Task { await state.attempt { _ = try await state.api!.setRoutinePaused(routine.id, paused: RoutineText.isActive(routine)) } } }
                )).labelsHidden().toggleStyle(.switch)
            }
        }
    }
}
