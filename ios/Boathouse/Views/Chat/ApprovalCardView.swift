import BoathouseKit
import SwiftUI

struct ApprovalCardView: View {
    @Environment(AppState.self) private var state
    let approval: ApprovalBody
    let agentId: String
    @State private var busy = false
    @State private var open = false
    @State private var showSheet = false
    /// Lines of the command are hidden here. Starts true, so Approve never runs on a command that may not be all on screen.
    @State private var clipped = true
    private var shownCommand: String? { ApprovalDetail.shown(approval)?.text }
    /// The sheet shows the whole command and asks for Face ID, so Approve goes through it when either is needed.
    private var needsSheet: Bool { ApprovalSensitivity.isSensitive(approval) || (shownCommand != nil && clipped) }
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
                Button { open = true } label: {
                    Text(ApprovalRules.resolvedLine(approval, status: ui.status)).font(.footnote).foregroundStyle(Theme.text3).multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, minHeight: Metrics.tap, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain).padding(.horizontal, 4)
                // tick-pop: from 94% and transparent, --dur-reveal on --spring-bouncy, growing from the leading edge.
                .entrance(mountedPending, scale: Motion.tickScale, anchor: .leading, animation: Motion.bouncy(Motion.reveal), once: "settled:\(approval.approvalId)")
            } else {
                full(ui, nowMs: nowMs, resolved: resolved)
            }
        }
        .sensoryFeedback(trigger: approval.status) { old, new in Self.feedback(old, new) }
        .sheet(isPresented: $showSheet) { ApprovalSheet(approvalId: approval.approvalId, agentId: agentId, fallback: approval) }
    }

    private func full(_ ui: ApprovalUI, nowMs: Double, resolved: Bool) -> some View {
        VStack(alignment: .leading, spacing: Metrics.inner) {
            heading(ui.status)
            if let i = approval.intent, !i.isEmpty { Text(i).font(.subheadline) }
            if let t = shownCommand { ExactCommand(text: t, clipped: $clipped) { showSheet = true } }
            notes(ui, nowMs: nowMs)
            if !ui.buttons.isEmpty { buttons(ui.buttons) }
            if resolved {
                Button { open = false } label: { Text("Show less").tapTarget() }.font(.footnote).foregroundStyle(Theme.text3).buttonStyle(.plain)
            }
        }
        .padding(Metrics.gutter).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Metrics.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Metrics.cardRadius).strokeBorder(ui.status == .pending ? mate.opacity(0.4) : Theme.border, lineWidth: 1))
        // card-rise: a waiting card rises 6pt and fades in over --dur-spring on --spring-snappy, once per card.
        .entrance(ui.status == .pending, y: Motion.cardRise, animation: Motion.snappy(Motion.spring), once: "approval:\(approval.approvalId)")
    }

    /// Who is asking and the status (a word and a symbol), then the question.
    private func heading(_ status: ApprovalStatus) -> some View {
        VStack(alignment: .leading, spacing: Metrics.gap) {
            HStack(spacing: Metrics.inner) {
                BotCrewmate(agent: state.agent(agentId), size: 40, fixed: status == .pending ? .waiting : nil)
                Text(AgentStatus.waiting.call).font(.caption.weight(.semibold)).textCase(.uppercase).foregroundStyle(Theme.text3)
                Spacer(minLength: 0)
                Label(ApprovalRules.badge(approval, status: status), systemImage: Self.symbol(status)).font(.caption.weight(.semibold)).foregroundStyle(tone(status))
            }
            Text(approval.presentation?.title ?? approval.title).font(.headline).foregroundStyle(Theme.text)
            Text(approval.presentation?.summary ?? approval.summary).font(.subheadline).foregroundStyle(Theme.text3)
        }
    }

    @ViewBuilder private func notes(_ ui: ApprovalUI, nowMs: Double) -> some View {
        if let m = approval.model { Text("\(state.name(of: agentId)) suggests: \(m.decision == "allow" ? "Approve" : "Ask you") — \(m.reason)").font(.caption).foregroundStyle(Theme.text3) }
        if let w = approval.presentation?.warning { Text(w).font(.footnote).foregroundStyle(Theme.warn) }
        if ui.status == .pending, let exp = approval.expiresAt {
            Text("Expires in \(ApprovalRules.countdown(ms: exp - nowMs))").font(.caption.monospacedDigit()).foregroundStyle(Theme.text3)
        }
        if let r = approval.reason, ui.status != .pending { Text(r).font(.caption).foregroundStyle(Theme.text3) }
        if ui.status == .pending, let r = approval.autoReason, !r.isEmpty { Text("Auto: \(r)").font(.caption).foregroundStyle(Theme.text3) }
        if let n = approval.note, !n.isEmpty { Text(n).font(.caption).foregroundStyle(Theme.text3) }
        if let n = ui.note { Text(n).font(.footnote).foregroundStyle(Theme.text3) }
    }

    /// Not now on the left, Approve (the Bot's color) on the right; the wider grants sit in one menu underneath.
    @ViewBuilder private func buttons(_ list: [ApprovalButton]) -> some View {
        let online = state.banner.canWrite
        let more = state.limited ? [] : list.filter { $0 != .approve && $0 != .deny } // the server takes a limited phone's Always as allow once, so it is not offered
        VStack(alignment: .leading, spacing: Metrics.gap) {
            HStack(spacing: Metrics.inner) {
                if list.contains(.deny) {
                    Button { press(.deny) } label: {
                        Text("Not now").frame(maxWidth: .infinity, minHeight: Metrics.tap).foregroundStyle(Theme.text)
                            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.borderStrong, lineWidth: 1))
                            .contentShape(Rectangle())
                    }.accessibilityLabel("Deny")
                }
                if list.contains(.approve) {
                    Button { if needsSheet { showSheet = true } else { press(.approve) } } label: {
                        Text("Approve").frame(maxWidth: .infinity, minHeight: Metrics.tap).background(mate, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(Theme.onMate)
                    }.accessibilityLabel("Approve").accessibilityHint(needsSheet ? "Opens the whole request first" : "")
                }
            }
            .font(.subheadline.weight(.semibold)).buttonStyle(.plain)
            .disabled(busy || !online)
            if !more.isEmpty {
                Group {
                    if needsSheet {
                        Button { showSheet = true } label: { ApprovalMore.label }.buttonStyle(.plain)
                    } else {
                        ApprovalMore(approval: approval, agentId: agentId, options: more) { press($0) }
                    }
                }
                .disabled(busy || !online)
            }
            if more.contains(.alwaysChat), let s = approval.chatScope { Text("Remembers \(s) for this chat only").font(.caption).foregroundStyle(Theme.text3) }
            if !online { Text("Reconnect to answer.").font(.caption).foregroundStyle(Theme.text3) }
        }
    }

    private func press(_ b: ApprovalButton) {
        busy = true
        Task { _ = await state.press(b, on: approval, agentId: agentId, sensitive: ApprovalSensitivity.isSensitive(approval)); busy = false }
    }

    private static func symbol(_ s: ApprovalStatus) -> String {
        switch s { case .approved, .autoApproved: return "checkmark.circle.fill"; case .denied, .autoBlocked: return "xmark.circle.fill"; default: return "clock" }
    }

    /// Only an answer to a waiting card buzzes.
    private static func feedback(_ old: ApprovalStatus, _ new: ApprovalStatus) -> SensoryFeedback? {
        guard old == .pending else { return nil }
        switch new { case .approved, .autoApproved: return .success; case .denied, .autoBlocked: return .error; default: return nil }
    }

    private func tone(_ s: ApprovalStatus) -> Color {
        switch s { case .pending: return Theme.warn; case .approved, .autoApproved: return Theme.ok; case .denied, .autoBlocked: return Theme.bad; default: return Theme.text3 }
    }
}

/// The exact command or action text, up to 6 lines; the rest is one tap away. `clipped` tells the Approve button beside it that lines are hidden.
struct ExactCommand: View {
    let text: String
    @Binding var clipped: Bool
    let showAll: () -> Void
    /// Height as drawn here and in full: they differ when lines are hidden.
    @State private var drawn: CGFloat = 0
    @State private var whole: CGFloat = 0
    private var hides: Bool { whole == 0 || whole > drawn + 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(text).font(.footnote.monospaced()).foregroundStyle(Theme.text).lineLimit(6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { drawn = $0 }
                .background(alignment: .topLeading) {
                    Text(text).font(.footnote.monospaced()).fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading).hidden()
                        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { whole = $0 }
                }
                .padding(Metrics.inner)
                .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 10))
            if hides {
                Button(action: showAll) { Text("Show all").tapTarget() }.font(.footnote.weight(.semibold)).buttonStyle(.plain).foregroundStyle(Theme.text)
            }
        }
        .onChange(of: hides, initial: true) { _, h in clipped = h }
    }
}

/// The wider grants (always, this chat, a rule) in one menu under the two answers.
struct ApprovalMore: View {
    @Environment(AppState.self) private var state
    let approval: ApprovalBody
    let agentId: String
    let options: [ApprovalButton]
    let pick: (ApprovalButton) -> Void
    @State private var confirmAlways = false

    static var label: some View {
        Label("More options", systemImage: "ellipsis.circle").font(.footnote.weight(.semibold)).foregroundStyle(Theme.text2).tapTarget()
    }

    var body: some View {
        Menu {
            if options.contains(.alwaysAllow) { Button("Always allow") { confirmAlways = true } }
            if options.contains(.alwaysChat) { Button("Allow for this chat") { pick(.alwaysChat) } }
            if options.contains(.makeRule) { Button("Make this a rule") { pick(.makeRule) } }
        } label: { Self.label }
        .confirmationDialog("Always allow?", isPresented: $confirmAlways, titleVisibility: .visible) {
            Button("Always allow") { pick(.alwaysAllow) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Every future \(ApprovalRules.surfaceTitle(approval.surface)) for \(state.name(of: agentId)) runs without asking. Change it in Settings > Safety.")
        }
    }
}

extension AppState {
    /// Runs one button of a card. A sensitive card asks for Face ID before anything is granted. True when the server took it.
    func press(_ b: ApprovalButton, on a: ApprovalBody, agentId: String, sensitive: Bool) async -> Bool {
        if b != .deny, sensitive, !(await Lock.authenticate(reason: "Approve: \(a.presentation?.title ?? a.title)")) { return false }
        switch b {
        case .approve: return await resolve(a, agentId: agentId, .allowOnce)
        case .deny: return await resolve(a, agentId: agentId, .deny)
        case .alwaysAllow: return await resolve(a, agentId: agentId, .always)
        case .alwaysChat: return await resolve(a, agentId: agentId, .alwaysChat)
        case .makeRule: await makeRule(a, agentId: agentId); return false
        }
    }
}
