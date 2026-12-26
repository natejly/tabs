import BoathouseKit
import SwiftUI

struct ApprovalSheetRoute: Identifiable, Equatable { var id: String }

/// A pending approval as a bottom sheet over the chat (iOS-Approval mockup): the asking Bot's waiting Crewmate, the call,
/// the question, a Details disclosure (open when there is a command), Approve in the Bot's color and Not now. Sensitive cards (`ApprovalSensitivity`) ask for Face ID first.
/// The card in the transcript stays the record; this reads the same entry, so it shows "Approved" the moment the server says so.
struct ApprovalSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let approvalId: String
    let agentId: String
    /// The card that opened the sheet, for lists that are not the chat's own entries (a coding session's card).
    var fallback: ApprovalBody? = nil
    /// The list that opened the sheet knows the card is sensitive (the server's `inline` is only on the pending list).
    var sensitive = false
    /// Nil until the owner folds or unfolds Details: it starts open when it holds words the lines above do not.
    @State private var openChoice: Bool?
    @State private var busy = false
    @State private var choice: ApprovalStatus?

    private var approval: ApprovalBody? {
        for e in (state.entries[agentId] ?? []).reversed() { if case .approval(let a) = e.body, a.approvalId == approvalId { return a } }
        return fallback
    }
    private var mate: Color { Color(mateOf: state.agent(agentId)) }
    private var name: String { state.name(of: agentId) }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                if let a = approval {
                    let status = choice ?? a.status
                    if status == .pending || status == .other { pending(a) } else { done(a, status) }
                } else {
                    done(nil, choice ?? .approved)
                }
            }
            .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, Metrics.inner)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.card.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .onChange(of: choice ?? approval?.status) { _, s in
            if let s, s != .pending { Task { try? await Task.sleep(for: .seconds(1.6)); dismiss() } }
        }
    }

    @ViewBuilder private func pending(_ a: ApprovalBody) -> some View {
        VStack(spacing: Metrics.gap) {
            BotCrewmate(agent: state.agent(agentId), size: 64, fixed: .waiting)
            Text(AgentStatus.waiting.call).font(.caption.weight(.semibold)).textCase(.uppercase).foregroundStyle(Theme.text3)
            Text(a.presentation?.title ?? a.title).font(.title2.bold()).foregroundStyle(Theme.text).multilineTextAlignment(.center)
            Text(a.intent ?? a.presentation?.summary ?? a.summary).font(.body).foregroundStyle(Theme.text3).multilineTextAlignment(.center).lineLimit(4)
            DisclosureGroup("Details", isExpanded: Binding(get: { openChoice ?? (ApprovalDetail.shown(a) != nil || a.intent != nil) }, set: { openChoice = $0 })) { details(a) }
                .font(.subheadline.weight(.semibold)).tint(mate).frame(minHeight: Metrics.tap)
            answers(a)
        }
    }

    /// The same states as the card: no buttons where the rules give none (expired, needs the Mac), no Approve on a cut card.
    @ViewBuilder private func answers(_ a: ApprovalBody) -> some View {
        let ui = ApprovalRules.ui(a, nowMs: Date().timeIntervalSince1970 * 1000, limited: state.limited)
        let more = ui.buttons.filter { $0 != .approve && $0 != .deny }
        if ui.buttons.isEmpty {
            Text(ui.note ?? ApprovalRules.badge(a, status: ui.status)).font(.footnote).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
        } else {
            if guarded(a) {
                Label("Face ID is needed to approve this one", systemImage: "faceid").font(.footnote).foregroundStyle(Theme.text3).padding(.top, 4)
            }
            VStack(spacing: 10) {
                if !ApprovalDetail.canApprove(a) {
                    Text(ApprovalDetail.cutNote).font(.footnote).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
                }
                Button { press(.approve, a) } label: {
                    Text("Approve").font(.body.weight(.semibold)).foregroundStyle(Theme.onMate)
                        .frame(maxWidth: .infinity, minHeight: 50).background(mate, in: RoundedRectangle(cornerRadius: Metrics.cardRadius))
                }
                .disabled(!ApprovalDetail.canApprove(a))
                Button { press(.deny, a) } label: {
                    Text("Not now").font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .overlay(RoundedRectangle(cornerRadius: Metrics.cardRadius).strokeBorder(Theme.borderStrong, lineWidth: 1))
                        .contentShape(Rectangle())
                }
                if !more.isEmpty { ApprovalMore(approval: a, agentId: agentId, options: more) { press($0, a) } }
            }
            .buttonStyle(.plain).disabled(busy || !state.banner.canWrite).opacity(busy ? 0.6 : 1)
            .padding(.top, 6)
            if !state.banner.canWrite { Text("Reconnect to answer.").font(.caption).foregroundStyle(Theme.text3) }
        }
    }

    private func details(_ a: ApprovalBody) -> some View {
        var rows: [(String, String)] = [("Action", ApprovalRules.surfaceTitle(a.surface)), ("What", a.summary)]
        if let d = ApprovalDetail.shown(a) { rows.append(("Detail", d.text)) }
        if let e = a.expiresAt { rows.append(("Expires", "in " + ApprovalRules.countdown(ms: e - Date().timeIntervalSince1970 * 1000))) }
        return VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.0).font(.caption).foregroundStyle(Theme.text3)
                    Text(r.1).font(r.0 == "Detail" ? Font.footnote.monospaced() : Font.footnote).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 10)
                if i < rows.count - 1 { Divider().overlay(Theme.border) }
            }
        }
        .padding(.horizontal, 14)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Metrics.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Metrics.cardRadius).strokeBorder(Theme.border, lineWidth: 1))
    }

    private func done(_ a: ApprovalBody?, _ status: ApprovalStatus) -> some View {
        let ok = status == .approved || status == .autoApproved
        return VStack(spacing: 8) {
            BotCrewmate(agent: state.agent(agentId), size: 64, fixed: ok ? .done : .idle)
            HStack(spacing: 8) {
                Circle().fill(ok ? Theme.ok : Theme.text3).frame(width: 10, height: 10)
                Text(ok ? "✓ Approved" : status == .denied ? "Not now" : a.map { ApprovalRules.badge($0, status: status) } ?? "Answered").font(.title2.bold()).foregroundStyle(Theme.text)
            }
            Text(ok ? "\(name) is on it." : "\(name) will not do this and will wait for your next message.")
                .font(.body).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
        }
        .padding(.vertical, 12)
    }

    private func guarded(_ a: ApprovalBody) -> Bool { sensitive || ApprovalSensitivity.isSensitive(a) }

    private func press(_ b: ApprovalButton, _ a: ApprovalBody) {
        busy = true
        Task {
            if await state.press(b, on: a, agentId: agentId, sensitive: guarded(a)) { choice = b == .deny ? .denied : .approved }
            busy = false
        }
    }
}
