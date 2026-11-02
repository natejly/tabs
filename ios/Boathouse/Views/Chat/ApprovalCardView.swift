import BoathouseKit
import SwiftUI

struct ApprovalCardView: View {
    @Environment(AppState.self) private var state
    let approval: ApprovalBody
    let agentId: String
    @State private var busy = false
    @State private var confirmAlways = false
    @State private var open = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let nowMs = ctx.date.timeIntervalSince1970 * 1000
            let ui = ApprovalRules.ui(approval, nowMs: nowMs)
            let resolved = ui.status != .pending && ui.status != .expired
            if resolved && !open {
                Button { open = true } label: { Text(ApprovalRules.resolvedLine(approval, status: ui.status)).font(.footnote).foregroundStyle(Theme.text3).multilineTextAlignment(.leading) }
                    .buttonStyle(.plain).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
            } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    Text(approval.presentation?.title ?? approval.title).font(.subheadline.weight(.semibold))
                    Spacer()
                    Text(ApprovalRules.badge(approval, status: ui.status)).font(.caption.weight(.medium)).foregroundStyle(tone(ui.status))
                }
                if let i = approval.intent, !i.isEmpty { Text(i).font(.subheadline) }
                Text(approval.presentation?.summary ?? approval.summary).font(.footnote).foregroundStyle(Theme.text2)
                if let m = approval.model { Text("\(state.name(of: agentId)) suggests: \(m.decision == "allow" ? "Approve" : "Ask you") — \(m.reason)").font(.caption).foregroundStyle(Theme.text3) }
                if let w = approval.presentation?.warning { Text(w).font(.footnote).foregroundStyle(Theme.warn) }
                if ui.status == .pending, let exp = approval.expiresAt {
                    Text("Expires in \(ApprovalRules.countdown(ms: exp - nowMs))").font(.caption.monospacedDigit()).foregroundStyle(Theme.text3)
                }
                if let r = approval.reason, ui.status != .pending { Text(r).font(.caption).foregroundStyle(Theme.text3) }
                if ui.status == .pending, let r = approval.autoReason, !r.isEmpty { Text("Auto: \(r)").font(.caption).foregroundStyle(Theme.text3) }
                if let n = approval.note, !n.isEmpty { Text(n).font(.caption).foregroundStyle(Theme.text3) }
                if let n = ui.note { Text(n).font(.footnote).foregroundStyle(Theme.text3) }
                if !ui.buttons.isEmpty { buttons(ui.buttons) }
            }
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .card()
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(ui.status == .pending ? Theme.warn.opacity(0.6) : Color.clear, lineWidth: 1))
            .onTapGesture { if resolved { open = false } }
            }
        }
        .confirmationDialog("Always allow?", isPresented: $confirmAlways, titleVisibility: .visible) {
            Button("Always allow") { run { await state.resolve(approval, agentId: agentId, .always) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Every future \(ApprovalRules.surfaceTitle(approval.surface)) for \(state.name(of: agentId)) runs without asking. Change it in Settings > Permissions.")
        }
    }

    @ViewBuilder private func buttons(_ list: [ApprovalButton]) -> some View {
        let online = state.banner.canWrite
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                ForEach(list, id: \.self) { b in
                    switch b {
                    case .approve: Button("Approve") { run { await state.resolve(approval, agentId: agentId, .allowOnce) } }.buttonStyle(AccentButtonStyle()).accessibilityLabel("Approve")
                    case .deny: Button("Deny") { run { await state.resolve(approval, agentId: agentId, .deny) } }.buttonStyle(AccentButtonStyle(tone: Theme.text, filled: false)).accessibilityLabel("Deny")
                    case .alwaysAllow: Button("Always allow") { confirmAlways = true }.buttonStyle(AccentButtonStyle(tone: Theme.text2, filled: false)).accessibilityLabel("Always allow")
                    case .alwaysChat: Button("Always approve in this chat") { run { await state.resolve(approval, agentId: agentId, .alwaysChat) } }.buttonStyle(AccentButtonStyle(tone: Theme.text2, filled: false)).accessibilityLabel("Always approve in this chat")
                    case .makeRule: Button("Make this a rule") { run { await state.makeRule(approval, agentId: agentId) } }.buttonStyle(AccentButtonStyle(tone: Theme.text2, filled: false)).accessibilityLabel("Make this a rule")
                    }
                }
            }
            .disabled(busy || !online)
            .lineLimit(1).minimumScaleFactor(0.8)
            if list.contains(.alwaysChat), let s = approval.chatScope { Text("Remembers \(s) for this chat only").font(.caption).foregroundStyle(Theme.text3) }
            if !online { Text("Reconnect to answer.").font(.caption).foregroundStyle(Theme.text3) }
        }
    }

    private func run(_ f: @escaping () async -> Void) {
        busy = true
        Task { await f(); busy = false }
    }

    private func tone(_ s: ApprovalStatus) -> Color {
        switch s { case .pending: return Theme.warn; case .approved, .autoApproved: return Theme.ok; case .denied, .autoBlocked: return Theme.bad; default: return Theme.text3 }
    }
}
