import BoathouseKit
import SwiftUI

/// Desktop PlanCard: one row per todo, status icon, one-line detail, "after:" chip, done rows folded behind "N done".
struct PlanCardView: View {
    let todos: [PlanItem]
    @State private var showDone = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let (open, done) = PlanOrder.order(todos)
        let names: [String: String] = Dictionary(todos.enumerated().map { ($1.id ?? String($0 + 1), $1.content) }, uniquingKeysWith: { a, _ in a })
        let cancelled = Set(todos.enumerated().filter { $1.status == "cancelled" }.map { $1.id ?? String($0 + 1) })
        VStack(alignment: .leading, spacing: 8) {
            ForEach(open, id: \.id) { row($0, names, cancelled) }
            if !done.isEmpty {
                // Desktop .plan-card > .collapse: height and opacity over --dur-snap on --ease-out.
                Button { Motion.run(Motion.easeOut(Motion.snap), reduce: reduceMotion) { showDone.toggle() } } label: {
                    Text("\(done.count) done").font(.caption).foregroundStyle(Theme.text3).tapTarget()
                }.buttonStyle(.plain)
                if showDone {
                    VStack(alignment: .leading, spacing: 8) { ForEach(done, id: \.id) { row($0, names, cancelled) } }
                        .transition(.opacity)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .card()
    }

    private func row(_ r: PlanRow, _ names: [String: String], _ cancelled: Set<String>) -> some View {
        let bad = r.state == "blocked" || r.state == "failed"
        let after = (r.item.dependsOn ?? []).filter { !cancelled.contains($0) }.map { names[$0] ?? $0 }
        let detail = [r.item.reason, r.item.result].compactMap { $0 }.first { !$0.isEmpty }
        return HStack(alignment: .top, spacing: 8) {
            Group {
                if r.state == "in_progress" { ProgressView().scaleEffect(0.6) }
                else if r.state == "completed" { Image(systemName: "checkmark").foregroundStyle(Theme.ok) }
                else if bad { Image(systemName: "xmark").foregroundStyle(Theme.bad) }
                else { Image(systemName: "circle").foregroundStyle(Theme.text3) }
            }.font(.caption.weight(.semibold)).frame(width: 16, height: 18)
            .accessibilityLabel(r.state == "in_progress" ? "In progress" : r.state == "completed" ? "Done" : bad ? "Blocked" : "Pending")
            VStack(alignment: .leading, spacing: 2) {
                Text(r.item.content).font(.subheadline).foregroundStyle(r.state == "completed" ? Theme.text3 : Theme.text)
                if let detail, r.state != "completed", r.state != "in_progress" {
                    Text(detail).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                }
                if !after.isEmpty, r.state != "completed" {
                    Text("after: " + after.joined(separator: ", ")).font(.caption2).foregroundStyle(Theme.text3)
                }
            }
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(r.state == "in_progress" ? Theme.accentSoft : Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).stroke(r.state == "in_progress" ? Theme.accent : .clear, lineWidth: 1))
    }
}
