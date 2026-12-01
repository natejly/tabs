import BoathouseKit
import SwiftUI

struct ApprovalCardView: View {
    @Environment(AppState.self) private var state
    let approval: ApprovalBody
    let agentId: String
    @State private var busy = false
    @State private var confirmAlways = false
    @State private var open = false
    /// Pending when this card mounted: a later resolution happened while it was on screen, so the answered line pops in (desktop `.approval.settled`).
    @State private var mountedPending: Bool
    private var mate: Color { Color(mateOf: state.agent(agentId)) }

    init(approval: ApprovalBody, agentId: String) {
        self.approval = approval
        self.agentId = agentId
        _mountedPending = State(initialValue: approval.status == .pending)
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let nowMs = ctx.date.timeIntervalSince1970 * 1000
            let ui = ApprovalRules.ui(approval, nowMs: nowMs)
            let resolved = ui.status != .pending && ui.status != .expired
            if resolved && !open {
                Button { open = true } label: { Text(ApprovalRules.resolvedLine(approval, status: ui.status)).font(.footnote).foregroundStyle(Theme.text3).multilineTextAlignment(.leading) }
                    .buttonStyle(.plain).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
                    // tick-pop: from 94% and transparent, --dur-reveal on --spring-bouncy, growing from the leading edge.
                    .entrance(mountedPending, scale: Motion.tickScale, anchor: .leading, animation: Motion.bouncy(Motion.reveal), once: "settled:\(approval.approvalId)")
            } else {
            VStack(alignment: .leading, spacing: 12) {
                // Tinted in the Bot's color: its waiting Crewmate, the status word over the question, the badge on the right.
                HStack(spacing: 12) {
                    BotCrewmate(agent: state.agent(agentId), size: 40, fixed: ui.status == .pending ? .waiting : nil)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(AgentStatus.waiting.call).font(.system(size: 12, weight: .semibold)).tracking(1.2).textCase(.uppercase).foregroundStyle(Theme.text3)
                            Spacer()
                            Text(ApprovalRules.badge(approval, status: ui.status)).font(.caption.weight(.medium)).foregroundStyle(tone(ui.status))
                        }
                        Text(approval.presentation?.title ?? approval.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.text)
                        Text(approval.presentation?.summary ?? approval.summary).font(.system(size: 13)).foregroundStyle(Theme.text3)
                    }
                }
                if let i = approval.intent, !i.isEmpty { Text(i).font(.subheadline) }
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
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(ui.status == .pending ? mate.opacity(0.4) : Theme.border, lineWidth: 1))
            .onTapGesture { if resolved { open = false } }
            // card-rise: a waiting card rises 6pt and fades in over --dur-spring on --spring-snappy, once per card.
            .entrance(ui.status == .pending, y: Motion.cardRise, animation: Motion.snappy(Motion.spring), once: "approval:\(approval.approvalId)")
            }
        }
        .confirmationDialog("Always allow?", isPresented: $confirmAlways, titleVisibility: .visible) {
            Button("Always allow") { run { await state.resolve(approval, agentId: agentId, .always) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Every future \(ApprovalRules.surfaceTitle(approval.surface)) for \(state.name(of: agentId)) runs without asking. Change it in Settings > Permissions.")
        }
    }

    /// Approve (the Bot's color) and Not now side by side; the rest are quiet text buttons underneath.
    @ViewBuilder private func buttons(_ list: [ApprovalButton]) -> some View {
        let online = state.banner.canWrite
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                if list.contains(.approve) {
                    Button { run { await state.resolve(approval, agentId: agentId, .allowOnce) } } label: {
                        Text("Approve").frame(maxWidth: .infinity).frame(minHeight: 44).background(mate, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(Theme.onMate)
                    }.accessibilityLabel("Approve")
                }
                if list.contains(.deny) {
                    Button { run { await state.resolve(approval, agentId: agentId, .deny) } } label: {
                        Text("Not now").frame(maxWidth: .infinity).frame(minHeight: 44).foregroundStyle(Theme.text)
                            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.borderStrong, lineWidth: 1))
                    }.accessibilityLabel("Deny")
                }
            }
            .font(.system(size: 15, weight: .semibold)).buttonStyle(.plain)
            .disabled(busy || !online)
            let more = list.filter { $0 != .approve && $0 != .deny }
            if !more.isEmpty {
                HStack(spacing: 14) {
                    ForEach(more, id: \.self) { b in
                        switch b {
                        case .alwaysAllow: Button("Always allow") { confirmAlways = true }.accessibilityLabel("Always allow")
                        case .alwaysChat: Button("Allow for this chat") { run { await state.resolve(approval, agentId: agentId, .alwaysChat) } }.accessibilityLabel("Allow for this chat")
                        case .makeRule: Button("Make this a rule") { run { await state.makeRule(approval, agentId: agentId) } }.accessibilityLabel("Make this a rule")
                        default: EmptyView()
                        }
                    }
                }
                .font(.footnote.weight(.medium)).foregroundStyle(Theme.text2).buttonStyle(.plain)
                .disabled(busy || !online)
                .lineLimit(1).minimumScaleFactor(0.8)
            }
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
