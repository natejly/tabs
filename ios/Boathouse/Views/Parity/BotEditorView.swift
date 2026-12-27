import BoathouseKit
import PhotosUI
import SwiftUI

/// Bot details and settings.
struct BotEditorView: View {
    @Environment(AppState.self) private var state
    let id: String
    @State private var workerTasks: [TaskItem] = []
    @State private var agentRoutines: [Routine] = []
    @State private var look = AvatarSpec()
    @State private var busy = false
    @State private var archetype = "generalist"
    @State private var photoItem: PhotosPickerItem?
    @State private var confirmAct = false

    private var agent: Agent? { state.agent(id) }
    private var runningWorkers: [TaskItem] { workerTasks.filter { ($0.status == "running" || $0.canRetry) && $0.kind != "subagent" } }

    var body: some View {
        Group {
            if let agent {
                List {
                    if !runningWorkers.isEmpty {
                        Section("Background workers") {
                            ForEach(runningWorkers) { task in
                                if task.canRetry {
                                    HStack {
                                        Text(task.title).font(.body).foregroundStyle(Theme.text).lineLimit(1)
                                        Spacer()
                                        Text("Failed").font(.caption).foregroundStyle(Theme.text3)
                                        RetryButton(id: task.id) { workerTasks = (try? await state.api?.tasks(agentId: id)) ?? workerTasks }
                                    }
                                } else {
                                    WorkerCardRow(task: task, agentId: id)
                                }
                            }
                        }
                    }
                    if !agentRoutines.isEmpty {
                        Section("Routines") {
                            ForEach(agentRoutines) { r in
                                RoutineCard(routine: r, changed: { await loadRoutines() })
                            }
                        }
                    }
                        Section {
                            Picker("Run work on", selection: Binding(get: { RunOnChoice(stored: agent.runOn) }, set: setRunOn)) {
                                ForEach(RunOnChoice.allCases) { Text($0.label(server: state.serverName)).tag($0) }
                            }
                        } header: { Text("Where it runs") } footer: { Text("Auto uses \(state.serverName.isEmpty ? "the server" : state.serverName) unless a task needs the computer you are using.") }
                        .disabled(state.limited)
                    Section {
                        Picker("Permission level", selection: Binding(get: { PermissionSteps.chatStep(agent, global: state.autonomy) }, set: setPermission)) {
                            ForEach(PermissionSteps.steps, id: \.id) { Text($0.label).tag($0.id) }
                        }
                    } header: { Text("Permissions") } footer: { if state.limited { LimitedNote(what: "change where a Bot runs or what it may do without asking") } }
                    .disabled(state.limited)
                    lookSection(agent)
                }
            } else {
                LoadNote(error: nil, empty: "This Bot is not on the boathouse any more.")
            }
        }
        .parityChrome(agent?.name ?? "Bot")
        .confirmationDialog("Act on its own?", isPresented: $confirmAct, titleVisibility: .visible) {
            Button("Turn on", role: .destructive) { applyPermission("act") }
        } message: { Text(PermissionSteps.actConfirmationCopy) }
        .task(id: id) {
            async let t = state.api?.tasks(agentId: id)
            async let r = state.api?.routines(agentId: id)
            workerTasks = (try? await t) ?? []
            agentRoutines = (try? await r) ?? []
        }
        .onAppear { look = agent?.avatar ?? AvatarSpec(); archetype = look.archetype ?? "generalist" }
        .reloadsRoutines(agentRoutines) { await loadRoutines() }
    }

    private func loadRoutines() async { agentRoutines = (try? await state.api?.routines(agentId: id)) ?? agentRoutines }

    private func pick(_ title: String, _ ids: [String], _ kp: WritableKeyPath<AvatarSpec, String>, label: ((String) -> String)? = nil) -> some View {
        Picker(title, selection: Binding(get: { look[keyPath: kp] }, set: { look[keyPath: kp] = $0 })) {
            ForEach(ids, id: \.self) { Text(label?($0) ?? AvatarSpec.label($0)).tag($0) }
        }
        .pickerStyle(.menu)
    }

    @ViewBuilder private func lookSection(_ agent: Agent) -> some View {
        if agent.isMain != true {
            Section("Look") {
                HStack { Spacer(); BotCrewmate(agent: preview(agent), size: 96); Spacer() }
                HStack {
                    Picker("Archetype", selection: $archetype) { ForEach(AvatarSpec.archetypes, id: \.id) { Text($0.label).tag($0.id) } }.pickerStyle(.menu)
                    Button { Task { await applyArchetype() } } label: { Text("Apply").tapTarget() }.buttonStyle(.borderless).disabled(busy)
                }
                if let a = look.archetype { Button("Reset to \(AvatarSpec.archetypes.first { $0.id == a }?.label ?? a) archetype") { Task { await applyArchetype(a) } }.disabled(busy) }
                PhotosPicker(selection: $photoItem, matching: .images) { Label(look.photo == nil ? "Use a photo" : "Change photo", systemImage: "photo") }
                    .onChange(of: photoItem) { _, item in Task { await loadPhoto(item) } }
                if look.photo != nil { Button("Remove photo", role: .destructive) { look.photo = nil } }
            }
            Section("Parts") {
                pick("Shape", AvatarSpec.shapes, \.shape, label: { $0.capitalized })
                pick("Expression", AvatarSpec.expressions, \.expression)
                Toggle("Blush", isOn: $look.blush)
                pick("Hat", AvatarSpec.hats, \.hat)
                pick("Eyewear", AvatarSpec.eyewears, \.eyewear)
                pick("Outfit", AvatarSpec.outfits, \.outfit)
                pick("Accessory", AvatarSpec.accessories, \.accessory)
                pick("Prop", AvatarSpec.props, \.prop)
                pick("Badge", AvatarSpec.badges, \.badge)
                pick("Background", AvatarSpec.backgrounds, \.background)
                pick("Glyph", AvatarSpec.glyphs, \.glyph)
                pick("Accent", AvatarSpec.accents.map(\.id), \.accent)
                Button("Randomize") { randomize() }
                Button("Save look") { Task { await save(agent) } }.disabled(busy || look == (agent.avatar ?? AvatarSpec()))
                Button("Regenerate") { Task { await regenerate() } }.disabled(busy)
            }
        }
    }

    private func randomize() {
        func r(_ l: [String]) -> String { l.randomElement() ?? "none" }
        look.shape = r(AvatarSpec.shapes); look.expression = r(AvatarSpec.expressions); look.blush = Bool.random()
        look.hat = r(AvatarSpec.hats); look.eyewear = r(AvatarSpec.eyewears); look.outfit = r(AvatarSpec.outfits); look.accessory = r(AvatarSpec.accessories)
        look.prop = r(AvatarSpec.props); look.badge = r(AvatarSpec.badges); look.background = r(AvatarSpec.backgrounds); look.glyph = r(AvatarSpec.glyphs); look.accent = r(AvatarSpec.accents.map(\.id))
        look.archetype = nil
    }

    /// Photo from the library, scaled to 256px and sent as a JPEG data URL (the server takes at most 300KB).
    private func loadPhoto(_ item: PhotosPickerItem?) async {
        guard let item, let data = try? await item.loadTransferable(type: Data.self), let img = UIImage(data: data) else { return }
        let k = min(1, 256 / max(img.size.width, img.size.height)), size = CGSize(width: img.size.width * k, height: img.size.height * k)
        let small = UIGraphicsImageRenderer(size: size).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
        for q in [0.8, 0.6, 0.4] {
            if let jpg = small.jpegData(compressionQuality: q), jpg.count < 200_000 { look.photo = "data:image/jpeg;base64," + jpg.base64EncodedString(); break }
        }
        photoItem = nil
    }

    private func applyArchetype(_ id: String? = nil) async {
        busy = true; defer { busy = false }
        if let u = try? await state.api?.applyArchetype(self.id, id ?? archetype) { state.applyAgent(u); look = u.avatar ?? look }
    }

    private func setPermission(_ step: String) {
        guard let agent else { return }
        if PermissionSteps.needsActConfirmation(from: PermissionSteps.chatStep(agent, global: state.autonomy), to: step) { confirmAct = true; return }
        applyPermission(step)
    }

    private func setRunOn(_ c: RunOnChoice) {
        Task {
            do { if let u = try await state.api?.setRunOn(id, c) { state.applyAgent(u) } } catch { state.fail(error, doing: "change where this Bot runs") }
        }
    }

    private func applyPermission(_ step: String) {
        Task { await state.rowAction { _ = try await $0.updateAgent(id, PermissionSteps.patch(step)); return nil } }
    }

    /// The Bot as it will look with the unsaved picks.
    private func preview(_ a: Agent) -> Agent { var p = a; p.avatar = look; return p }

    private func save(_ a: Agent) async {
        busy = true; defer { busy = false }
        if let u = try? await state.api?.updateAgent(id, AgentPatch(avatar: look, avatarBy: "owner")) { state.applyAgent(u); look = u.avatar ?? look }
    }

    private func regenerate() async {
        busy = true; defer { busy = false }
        if let u = try? await state.api?.regenerateAvatar(id) { state.applyAgent(u); look = u.avatar ?? AvatarSpec() }
    }
}

private struct WorkerCardRow: View {
    @Environment(AppState.self) private var state
    let task: TaskItem
    let agentId: String

    private static let kindLabel: [String: String] = ["cli": "Coding", "shell": "Shell", "build": "Build"]
    private var kindText: String { Self.kindLabel[task.kind ?? ""] ?? (task.kind ?? "") }

    private var elapsed: String {
        guard let started = task.startedAt else { return "" }
        let s = max(0, Int(Date().timeIntervalSince1970 * 1000 - started) / 1000)
        let m = s / 60; let h = m / 60
        if h > 0 { return "\(h)h \(m % 60)m" }
        if m > 0 { return "\(m)m \(s % 60)s" }
        return "\(s)s"
    }

    var body: some View {
        Button {
            if task.kind == "cli" { state.terminals = ScreenRoute(id: agentId) }
            else if task.kind == "shell" || task.kind == "build" { state.screen = ScreenRoute(id: agentId) }
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(task.title).font(.body).foregroundStyle(Theme.text).lineLimit(1)
                    Spacer()
                    Pill(text: kindText)
                }
                HStack(spacing: 8) {
                    ProgressView().scaleEffect(0.6).frame(width: 14, height: 14)
                    Text(elapsed).font(.caption).foregroundStyle(Theme.text3)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
