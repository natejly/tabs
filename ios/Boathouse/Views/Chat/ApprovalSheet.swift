import BoathouseKit
import SwiftUI

struct ApprovalSheetRoute: Identifiable, Equatable { var id: String }

/// A pending approval as a bottom sheet over the chat (iOS-Approval mockup): the asking Bot's waiting Crewmate, the call,
/// the question, a Details disclosure, Approve in the Bot's color and Not now. Sensitive cards (`ApprovalSensitivity`) ask for Face ID first.
/// The card in the transcript stays the record; this reads the same entry, so it shows "Approved" the moment the server says so.
struct ApprovalSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let approvalId: String
    let agentId: String
    @State private var open = false
    @State private var busy = false
    @State private var choice: ApprovalStatus?

    private var approval: ApprovalBody? {
        for e in (state.entries[agentId] ?? []).reversed() { if case .approval(let a) = e.body, a.approvalId == approvalId { return a } }
        return nil
    }
    private var mate: Color { Color(mateOf: state.agent(agentId)) }
    private var name: String { state.name(of: agentId) }

    var body: some View {
        VStack(spacing: 0) {
            if let a = approval {
                let status = choice ?? a.status
                if status == .pending || status == .other { pending(a) } else { done(a, status) }
            } else {
                done(nil, choice ?? .approved)
            }
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 12)
        .frame(maxWidth: .infinity)
        .background(Theme.card.ignoresSafeArea())
        .presentationDetents([.height(open ? 560 : 440), .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(24)
        .animation(.easeInOut(duration: 0.2), value: open)
        .onChange(of: approval?.status) { _, s in
            if let s, s != .pending { Task { try? await Task.sleep(for: .seconds(1.6)); dismiss() } }
        }
    }

    @ViewBuilder private func pending(_ a: ApprovalBody) -> some View {
        let sensitive = ApprovalSensitivity.isSensitive(a)
        VStack(spacing: 6) {
            BotCrewmate(agent: state.agent(agentId), size: 84, fixed: .waiting)
            Text(AgentStatus.waiting.call).font(.system(size: 12, weight: .semibold)).tracking(1.4).textCase(.uppercase).foregroundStyle(Theme.text3)
            Text(a.presentation?.title ?? a.title).font(.system(size: 22, weight: .semibold)).foregroundStyle(Theme.text).multilineTextAlignment(.center)
            Text(a.intent ?? a.presentation?.summary ?? a.summary).font(.system(size: 15)).foregroundStyle(Theme.text3).multilineTextAlignment(.center).lineLimit(4)
            Button { open.toggle() } label: {
                HStack(spacing: 8) {
                    Text("Details")
                    Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).rotationEffect(.degrees(open ? 180 : 0))
                }
                .font(.system(size: 14, weight: .medium)).foregroundStyle(mate).frame(minHeight: 44).padding(.horizontal, 10)
            }
            .accessibilityValue(open ? "expanded" : "collapsed")
            if open { details(a) }
            if sensitive {
                Label("Face ID is needed to approve this one", systemImage: "faceid").font(.system(size: 13)).foregroundStyle(Theme.text3).padding(.top, 4)
            }
            VStack(spacing: 10) {
                if !ApprovalDetail.canApprove(a) {
                    Text("Part of this is cut. Open it on your Mac to read all of it before approving.").font(.system(size: 13)).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
                }
                Button { approve(a, sensitive: sensitive) } label: {
                    Text("Approve").font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.onMate)
                        .frame(maxWidth: .infinity, minHeight: 56).background(mate, in: RoundedRectangle(cornerRadius: 16))
                }
                .disabled(!ApprovalDetail.canApprove(a))
                Button { decline(a) } label: {
                    Text("Not now").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.borderStrong, lineWidth: 1))
                }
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
                HStack(alignment: .top, spacing: 12) {
                    Text(r.0).foregroundStyle(Theme.text3).frame(width: 64, alignment: .leading)
                    Text(r.1).foregroundStyle(Theme.text).frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.system(size: 13)).padding(.vertical, 10)
                if i < rows.count - 1 { Divider().overlay(Theme.border) }
            }
        }
        .padding(.horizontal, 14)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.border, lineWidth: 1))
    }

    private func done(_ a: ApprovalBody?, _ status: ApprovalStatus) -> some View {
        let ok = status == .approved || status == .autoApproved
        return VStack(spacing: 8) {
            BotCrewmate(agent: state.agent(agentId), size: 84, fixed: ok ? .done : .idle)
            HStack(spacing: 8) {
                Circle().fill(ok ? Theme.ok : Theme.text3).frame(width: 10, height: 10)
                Text(ok ? "✓ Approved" : status == .denied ? "Not now" : a.map { ApprovalRules.badge($0, status: status) } ?? "Answered").font(.system(size: 22, weight: .semibold)).foregroundStyle(Theme.text)
            }
            Text(ok ? "\(name) is on it." : "\(name) will not do this and will wait for your next message.")
                .font(.system(size: 15)).foregroundStyle(Theme.text3).multilineTextAlignment(.center)
        }
        .padding(.vertical, 12)
    }

    private func approve(_ a: ApprovalBody, sensitive: Bool) {
        busy = true
        Task {
            defer { busy = false }
            if sensitive, !(await Lock.authenticate(reason: "Approve: \(a.presentation?.title ?? a.title)")) { return }
            await state.resolve(a, agentId: agentId, .allowOnce)
        }
    }

    private func decline(_ a: ApprovalBody) {
        busy = true
        Task { await state.resolve(a, agentId: agentId, .deny); busy = false }
    }
}
