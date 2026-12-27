import BoathouseKit
import SwiftUI

/// What the ⋯ menu and the Bot pill sheet both show and change for a chat: its model and effort (chatprefs) and its permission mode.
/// One loader and one pair of sheets, so every entry point reads and writes the same way.
@MainActor @Observable final class BotControls {
    var prefs: ModelPick.Prefs?
    var groups: [ModelPick.Group] = []
    var loadError: String?

    func load(_ state: AppState, agentId: String) async {
        #if DEBUG
        if state.api == nil, ProcessInfo.processInfo.arguments.contains("-uiPreviewFixtures") { // screenshots: sample providers shaped like GET /api/providers
            prefs = ModelPick.Prefs(model: nil, effort: nil, botModel: "claude-cli:claude-opus-5-5", botEffort: "medium", usable: nil)
            let j = try? JSONDecoder().decode(JSONValue.self, from: Data(#"[{"id":"claude-cli","connected":true,"models":[{"id":"claude-cli:claude-opus-5-5","label":"Claude Opus 5.5","pays":"plan"},{"id":"claude-cli:claude-sonnet-5-5","label":"Claude Sonnet 5.5","pays":"plan"}]},{"id":"anthropic","connected":true,"models":[{"id":"anthropic:claude-haiku-5-5","label":"Claude Haiku 5.5"}]},{"id":"local","connected":true,"models":[{"id":"local:llama","label":"Llama 3.1 8B"}]}]"#.utf8))
            groups = ModelPick.groups(fromProviders: j ?? .null, server: state.serverName.isEmpty ? "sliger-ubuntu" : state.serverName)
            return
        }
        #endif
        guard let api = state.api else { return }
        prefs = try? await api.chatPrefs(agentId)
        do { groups = ModelPick.groups(fromProviders: try await api.providers(), server: state.serverName); loadError = nil }
        catch { loadError = Visibility.errorText(error.localizedDescription) }
    }

    /// "Opus 5.5 · Medium".
    func modelLine(_ agent: Agent?) -> String {
        let eff = ModelPick.effective(prefs: prefs, botModel: agent?.model, settingsModel: nil)
        if eff.isEmpty { return "Default" }
        return BotLines.model(name: ModelPick.name(eff, groups: groups), effort: prefs?.effort ?? prefs?.botEffort)
    }

    func permissionsLine(_ agent: Agent?, global: String) -> String {
        BotLines.permissions(mode: PermissionSteps.mode(agent, global: global), plan: agent?.planMode == true)
    }
}

/// A row with a trailing subtitle: the same look in the ⋯ menu, the pill sheet and the home grid.
struct SubtitleRow: View {
    let title: String
    let icon: String
    var subtitle: String?
    var danger = false // Skip permissions reads red, as on desktop
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 24).foregroundStyle(Theme.text2)
            Text(title).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if let subtitle { Text(subtitle).font(.subheadline).foregroundStyle(danger ? Theme.bad : Theme.text3).lineLimit(1) }
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.text3).accessibilityHidden(true)
        }.contentShape(Rectangle())
    }
}

/// The permission mode list: the three levels, Plan first, Skip permissions (with the desktop's confirm text).
struct PermissionsSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    @State private var confirmAct = false
    @State private var confirmSkip = false

    private var agent: Agent? { state.agent(agentId) }
    private var step: String { PermissionSteps.mode(agent, global: state.autonomy) }
    private var plan: Bool { agent?.planMode == true }
    private static func icon(_ id: String) -> String { id == "ask" ? "hand.raised" : id == "review" ? "checkmark.shield" : "bolt" }

    var body: some View {
        NavigationStack {
            List {
                if state.limited { Section { LimitedNote(what: "change what a Bot may do without asking") } }
                Section {
                    ForEach(PermissionSteps.steps, id: \.id) { l in
                        Button { set(l.id) } label: { row(l.label, l.desc, Self.icon(l.id), selected: step == l.id) }
                    }
                }.needsFullControl(state.limited)
                Section {
                    Toggle(isOn: Binding(get: { plan }, set: { v in Task { await state.rowAction { _ = try await $0.updateAgent(agentId, AgentPatch(planMode: v)); return nil } } })) {
                        VStack(alignment: .leading, spacing: 2) { Label("Plan first", systemImage: "list.clipboard"); Text(PermissionSteps.planDesc).font(.caption).foregroundStyle(Theme.text3) }
                    }
                }
                Section {
                    Button(role: .destructive) { set("skip") } label: { row(PermissionSteps.skipLabel, PermissionSteps.skipDesc, "exclamationmark.triangle", selected: step == "skip", danger: true) }
                }.needsFullControl(state.limited)
            }
            .glassSheet()
            .navigationTitle("Permissions").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .disabled(!state.canWrite)
            .confirmationDialog("Act on its own?", isPresented: $confirmAct, titleVisibility: .visible) {
                Button("Turn on", role: .destructive) { apply("act") }
            } message: { Text(PermissionSteps.actConfirmationCopy) }
            .confirmationDialog("Skip permissions?", isPresented: $confirmSkip, titleVisibility: .visible) {
                Button("Turn on", role: .destructive) { apply("skip") }
            } message: { Text(PermissionSteps.skipConfirmCopy) }
        }
        .presentationDetents([.large])
    }

    private func row(_ title: String, _ desc: String, _ icon: String, selected: Bool, danger: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 24).foregroundStyle(danger ? Theme.bad : Theme.text2)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(danger ? Theme.bad : Theme.text)
                Text(desc).font(.caption).foregroundStyle(Theme.text3)
            }
            Spacer(minLength: 8)
            if selected { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
        }.contentShape(Rectangle())
    }

    private func set(_ s: String) {
        if s == "skip" { if step != "skip" { confirmSkip = true }; return }
        if PermissionSteps.needsActConfirmation(from: step, to: s) { confirmAct = true } else { apply(s) }
    }

    /// A phone paired without an owner code is refused (the server keeps autonomy on the home device); say how to fix it.
    private func apply(_ s: String) {
        Task {
            guard let api = state.api else { return }
            do { _ = try await api.updateAgent(agentId, PermissionSteps.patch(s)); await state.refresh() }
            catch { state.show(OwnerOnly.text(error, doing: "change permissions")) }
        }
    }
}

/// Pick this chat's model (PUT /api/agents/:id/chatprefs), grouped by who pays like the desktop picker. A pick lasts for this chat; "Use the Bot's model" clears it.
struct ModelPickerSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    let controls: BotControls
    @State private var busy = false
    private var prefs: ModelPick.Prefs? { controls.prefs }
    private var groups: [ModelPick.Group] { controls.groups }
    private var loadError: String? { controls.loadError }

    private var own: String? { prefs?.usable == false ? nil : prefs?.model.flatMap { $0.isEmpty ? nil : $0 } }

    var body: some View {
        NavigationStack {
            List {
                if let loadError {
                    Section { Text("Couldn't load the models. \(loadError)").font(.footnote).foregroundStyle(Theme.warn) }
                } else if groups.isEmpty {
                    Section { Text("No models are available yet. Sign in to a plan or add a key in Settings > Models on the desktop app.").font(.footnote).foregroundStyle(Theme.text3) }
                }
                if state.limited { Section { LimitedNote(what: "change this chat's model or effort") } }
                Section {
                    row("Use the Bot's model", sub: ModelPick.name(ModelPick.full(prefs?.botModel ?? state.agent(agentId)?.model ?? ""), groups: groups), selected: own == nil) { pick(nil) }.needsFullControl(state.limited)
                } footer: { Text("A pick here applies to this chat only. The Bot keeps its own model.") }
                Section {
                    Picker("Thinking effort", selection: Binding(get: { prefs?.effort ?? prefs?.botEffort ?? "medium" }, set: { pickEffort($0) })) {
                        ForEach(EffortLevel.all, id: \.id) { Text($0.label).tag($0.id) }
                    }.pickerStyle(.segmented).needsFullControl(state.limited)
                } header: { Text("Thinking effort") } footer: { Text("Higher thinks longer and costs more. This chat only.") }
                ForEach(groups) { g in
                    Section(g.label) {
                        ForEach(g.options) { o in row(o.label, sub: nil, selected: own == o.id) { pick(o.id) } }
                    }.needsFullControl(state.limited)
                }
                if prefs?.usable == false { Section { Text("This chat's model is on a provider that is no longer connected, so the Bot's own model is used.").font(.footnote).foregroundStyle(Theme.warn) } }
            }
            .glassSheet()
            .navigationTitle("Model").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .disabled(busy)
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ title: String, sub: String?, selected: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(Theme.text)
                    if let sub { Text(sub).font(.caption).foregroundStyle(Theme.text3) }
                }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
            }.contentShape(Rectangle())
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func pickEffort(_ e: String) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await state.api?.setChatEffort(agentId, effort: e == prefs?.botEffort ? nil : e) // the Bot's default clears the pick
                await controls.load(state, agentId: agentId)
            } catch { state.fail(error, doing: "change this chat's effort") }
        }
    }

    private func pick(_ id: String?) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await state.api?.setChatModel(agentId, model: id)
                await controls.load(state, agentId: agentId)
                dismiss()
            } catch { state.fail(error, doing: "change this chat's model") }
        }
    }
}

