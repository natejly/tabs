import BoathouseKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ComposerView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    var isCrew = false
    @Binding var reply: ReplyDraft?

    @State private var text = ""
    @State private var images: [(ImageInput, UIImage)] = []
    @State private var files: [PendingFile] = []
    @State private var picks: [PhotosPickerItem] = []
    @State private var showCamera = false
    @State private var showImporter = false
    @FocusState private var focused: Bool
    /// /model choices from GET /api/providers, loaded the first time `/model` is typed.
    @State private var models: [Slash.Model]?
    @State private var prefs: ModelPick.Prefs?
    @State private var groups: [ModelPick.Group] = []
    @State private var modelError: String?
    @State private var showModels = false
    @State private var confirmAct = false
    @State private var confirmSkip = false

    private var agent: Agent? { state.agent(agentId) }
    /// The pill, ring and Send button take the Bot's color (the mockup's tinted composer); crews stay neutral.
    private var mate: Color { isCrew ? Theme.accent : Color(mateOf: agent) }
    private var plan: Bool { agent?.planMode == true }
    private var busy: Bool { isCrew ? state.crewFloors[agentId]?.running == true : (agent?.status ?? .idle) != .idle }
    private var hasContent: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty || !files.isEmpty }
    private var pendingApproval: Bool {
        (state.entries[agentId] ?? []).contains { if case .approval(let a) = $0.body { return a.status == .pending }; return false }
    }

    var body: some View {
        VStack(spacing: 6) {
            if state.halted {
                Text("Boathouse is stopped. Resume on \(state.serverName.isEmpty ? "the server" : state.serverName).").font(.footnote.weight(.medium)).foregroundStyle(Theme.bad)
                    .frame(maxWidth: .infinity).padding(8).background(Theme.bad.opacity(Theme.statusTint))
            }
            if let reply {
                HStack {
                    Text(reply.quote).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                    Spacer()
                    Button { self.reply = nil } label: { BHIcon(name: "x", size: 16) }.accessibilityLabel("Clear reply")
                }
                .padding(.horizontal, 16)
            }
            if !images.isEmpty || !files.isEmpty { chips }
            slashMenu
            if busy && pendingApproval { Text("Replying will skip the pending card").font(.caption).foregroundStyle(Theme.text3) }
            HStack(alignment: .bottom, spacing: 10) {
                attachMenu
                HStack(alignment: .bottom, spacing: 4) {
                    TextField(state.halted ? "Stopped" : "Ask \(state.name(of: agentId))", text: $text, axis: .vertical)
                        .lineLimit(1...6).focused($focused).font(.system(size: 17))
                        .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 11)
                        .disabled(state.halted)
                        // Hardware keyboard on iPad: Return sends, Shift+Return stays a newline (onKeyPress ignores the software keyboard).
                        .onKeyPress(.return, phases: .down) { press in
                            guard UIDevice.current.userInterfaceIdiom == .pad, !press.modifiers.contains(.shift), hasContent, !state.halted else { return .ignored }
                            submit(busy ? .steer : .send); return .handled
                        }
                }
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(mate.opacity(0.53), lineWidth: 1))
                .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(mate.opacity(0.13), lineWidth: 3).padding(-1.5))
                .frame(minHeight: 44)
                actionButton
            }
            .padding(.horizontal, 16)
            quietRow
        }
        .padding(.vertical, 6)
        .onReceive(NotificationCenter.default.publisher(for: .focusComposer)) { _ in focused = true }
        .task { if state.composerFocus == agentId { state.composerFocus = nil; try? await Task.sleep(for: .milliseconds(450)); focused = true } }
        #if DEBUG
        .task { if ProcessInfo.processInfo.arguments.contains("-uiPreviewType") { text = "Can you check the calendar?"; try? await Task.sleep(for: .milliseconds(300)); focused = true } }
        .task { if ProcessInfo.processInfo.arguments.contains("-uiPreviewSlash") { text = "/" ; try? await Task.sleep(for: .milliseconds(300)); focused = true } }
        .task {
            guard files.isEmpty, let p = ProcessInfo.processInfo.environment["BH_PDF"] else { return }
            let txt = FileManager.default.temporaryDirectory.appendingPathComponent("meeting-notes-from-last-tuesday.txt")
            try? "hello".write(to: txt, atomically: true, encoding: .utf8)
            files = [PendingFile(name: "trip-itinerary.pdf", mime: "application/pdf", url: URL(fileURLWithPath: p)), PendingFile(name: "meeting-notes-from-last-tuesday.txt", mime: "text/plain", url: txt)]
        }
        #endif
        .onChange(of: picks) { _, items in Task { await loadPicks(items) } }
        .onChange(of: text) { _, t in if models == nil, t.lowercased().hasPrefix("/model") { Task { if let j = try? await state.api?.providers() { models = Slash.models(fromProviders: j) } } } }
        .sheet(isPresented: $showCamera) { CameraPicker { add($0) }.ignoresSafeArea() }
        .fileImporter(isPresented: $showImporter, allowedContentTypes: Self.types, allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { for u in urls { importFile(u) } }
        }
    }

    private static let types: [UTType] = [.pdf, .plainText, .commaSeparatedText, .json, .image, .data].compactMap { $0 } + ["md", "docx", "xlsx", "pptx"].compactMap { UTType(filenameExtension: $0) }

    @ViewBuilder private var attachMenu: some View {
        Menu {
            PhotosPicker(selection: $picks, maxSelectionCount: max(1, ImageProcessing.maxImages - images.count), matching: .images) { Label("Photo library", systemImage: "photo") }
            if UIImagePickerController.isSourceTypeAvailable(.camera) { Button { showCamera = true } label: { Label("Camera", systemImage: "camera") } }
            Button { showImporter = true } label: { Label("Document", systemImage: "doc") }
        } label: {
            BHIcon(name: "plus", size: 22).foregroundStyle(Theme.text).frame(width: 44, height: 44)
                .glassSurface(Circle(), interactive: true)
        }
        .accessibilityLabel("Attach")
        .disabled(state.halted)
    }

    /// Under the pill, quiet: the model and a Plan toggle. Model opens the Bot's details.
    /// There is no reasoning-effort field on the phone's Bot yet, so that mockup chip is not drawn.
    /// Under the field, left-aligned with it: the model chip (opens the picker) and the mode chip (Plan / Ask / Review / Act). Same two controls as the desktop composer.
    @ViewBuilder private var quietRow: some View {
        if !isCrew {
            HStack(spacing: 8) {
                Button { showModels = true } label: {
                    HStack(spacing: 5) {
                        Text(modelChipText).lineLimit(1)
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold))
                    }.chip()
                }
                .accessibilityLabel("Model: \(modelChipText)").accessibilityHint("Opens the model picker")
                Menu {
                    ForEach(PermissionSteps.steps, id: \.id) { l in
                        Button { setStep(l.id) } label: {
                            if step == l.id { Label(l.label, systemImage: "checkmark") } else { Label(l.label, systemImage: Self.stepIcon(l.id)) }
                            Text(l.desc)
                        }
                    }
                    Divider()
                    Toggle(isOn: Binding(get: { plan }, set: { v in Task { await state.rowAction { _ = try await $0.updateAgent(agentId, AgentPatch(planMode: v)); return nil } } })) { Label("Plan first", systemImage: "list.clipboard"); Text(PermissionSteps.planDesc) }
                    Divider()
                    Button(role: .destructive) { setStep("skip") } label: {
                        if step == "skip" { Label(PermissionSteps.skipLabel, systemImage: "checkmark") } else { Label(PermissionSteps.skipLabel, systemImage: "exclamationmark.triangle") }
                        Text(PermissionSteps.skipDesc)
                    }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: step == "skip" ? "exclamationmark.triangle" : plan ? "list.clipboard" : Self.stepIcon(step)).font(.system(size: 11, weight: .semibold))
                        Text(modeChipText).lineLimit(1)
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold))
                    }.chip(tint: step == "skip" ? Theme.bad : plan ? Theme.warn : nil)
                }
                .accessibilityLabel("Mode: \(modeChipText)").accessibilityHint("Opens the mode choices")
                .disabled(!state.canWrite)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).padding(.top, 2)
            .task(id: agentId) { await loadModels() }
            .sheet(isPresented: $showModels, onDismiss: { Task { await loadModels() } }) { ModelPickerSheet(agentId: agentId, prefs: prefs, groups: groups, loadError: modelError) }
            .confirmationDialog("Act on its own?", isPresented: $confirmAct, titleVisibility: .visible) {
                Button("Turn on", role: .destructive) { applyStep("act") }
            } message: { Text(PermissionSteps.actConfirmationCopy) }
            .confirmationDialog("Skip permissions?", isPresented: $confirmSkip, titleVisibility: .visible) {
                Button("Turn on", role: .destructive) { applyStep("skip") }
            } message: { Text(PermissionSteps.skipConfirmCopy) }
        }
    }

    /// The mode chip text: the mode, plus " · Plan" when Plan first is on (desktop modeLabel).
    private var modeChipText: String { PermissionSteps.label(step) + (plan ? " · Plan" : "") }

    /// "ask" / "review" / "act", or "skip" while Skip permissions is on.
    private var step: String { PermissionSteps.mode(agent, global: state.autonomy) }
    private static func stepIcon(_ id: String) -> String { id == "ask" ? "hand.raised" : id == "review" ? "checkmark.shield" : "bolt" }
    private func setStep(_ s: String) {
        if s == "skip" { if step != "skip" { confirmSkip = true }; return }
        if PermissionSteps.needsActConfirmation(from: step, to: s) { confirmAct = true } else { applyStep(s) }
    }
    /// A phone paired without an owner code is refused (the server keeps autonomy on the home device); say how to fix it.
    private func applyStep(_ s: String) {
        Task {
            guard let api = state.api else { return }
            do { _ = try await api.updateAgent(agentId, PermissionSteps.patch(s)); await state.refresh() }
            catch { state.show(OwnerOnly.text(error, doing: "change permissions")) }
        }
    }

    /// The model this chat runs on: "Default (Opus 5.5)" until the owner picks one here, then the pick's name.
    private var modelChipText: String {
        let eff = ModelPick.effective(prefs: prefs, botModel: agent?.model, settingsModel: nil)
        let n = ModelPick.name(eff, groups: groups).replacingOccurrences(of: "^Claude\\s+", with: "", options: .regularExpression)
        if eff.isEmpty { return "Model" }
        let effort = EffortLevel.label(prefs?.effort ?? prefs?.botEffort)
        return ((prefs?.model).map { $0.isEmpty || prefs?.usable == false } ?? true ? "Default (\(n))" : n) + " · " + effort
    }

    private func loadModels() async {
        #if DEBUG
        if state.api == nil, ProcessInfo.processInfo.arguments.contains("-uiPreviewFixtures") { // screenshots: sample providers shaped like GET /api/providers
            prefs = ModelPick.Prefs(model: nil, effort: nil, botModel: "claude-cli:claude-opus-5-5", botEffort: nil, usable: nil)
            let j = try? JSONDecoder().decode(JSONValue.self, from: Data(#"[{"id":"claude-cli","connected":true,"models":[{"id":"claude-cli:claude-opus-5-5","label":"Claude Opus 5.5","pays":"plan"},{"id":"claude-cli:claude-sonnet-5-5","label":"Claude Sonnet 5.5","pays":"plan"}]},{"id":"anthropic","connected":true,"models":[{"id":"anthropic:claude-haiku-5-5","label":"Claude Haiku 5.5"}]},{"id":"local","connected":true,"models":[{"id":"local:llama","label":"Llama 3.1 8B"}]}]"#.utf8))
            groups = ModelPick.groups(fromProviders: j ?? .null, server: state.serverName.isEmpty ? "sliger-ubuntu" : state.serverName)
            if ProcessInfo.processInfo.arguments.contains("-uiPreviewModels") { try? await Task.sleep(for: .milliseconds(600)); showModels = true }
            return
        }
        #endif
        guard let api = state.api, !isCrew else { return }
        prefs = try? await api.chatPrefs(agentId)
        do { groups = ModelPick.groups(fromProviders: try await api.providers(), server: state.serverName); modelError = nil }
        catch { modelError = Visibility.errorText(error.localizedDescription) }
    }

    /// "claude-sonnet-5-5" -> "Claude Sonnet 5.5"; anything else is shown as stored.
    static func modelName(_ id: String?) -> String {
        guard let id, !id.isEmpty else { return "Default model" }
        guard id.hasPrefix("claude-") else { return id }
        var parts = id.split(separator: "-").map(String.init)
        if let l = parts.last, l.count == 8, Int(l) != nil { parts.removeLast() } // a dated snapshot
        var out: [String] = [], digits: [String] = []
        for p in parts {
            if Int(p) != nil { digits.append(p) } else { if !digits.isEmpty { out.append(digits.joined(separator: ".")); digits = [] }; out.append(p.capitalized) }
        }
        if !digits.isEmpty { out.append(digits.joined(separator: ".")) }
        return out.joined(separator: " ")
    }

    @ViewBuilder private var actionButton: some View {
        if hasContent {
            // Send always shows as Send. During a busy turn it steers; a stop-intent text aborts instead.
            Button { submit(busy ? .steer : .send) } label: { circle(icon: "send", mate) }
                .disabled(state.halted)
                .keyboardShortcut(.return, modifiers: .command)
                .accessibilityLabel("Send")
        }
    }

    private static let stopIntentPatterns: Set<String> = [
        "stop", "cancel", "halt", "abort", "quit", "nevermind", "never mind", "nvm",
        "stop it", "stop that", "stop now", "stop please", "please stop",
        "cancel it", "cancel that",
    ]
    private func isStopIntent(_ text: String) -> Bool {
        Self.stopIntentPatterns.contains(text.lowercased().trimmingCharacters(in: .whitespaces))
    }

    private func circle(icon: String, _ c: Color) -> some View {
        BHIcon(name: icon, size: 20).foregroundStyle(isCrew ? Theme.accentFg : Theme.onMate).frame(width: 44, height: 44).background(c, in: Circle())
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(images.enumerated()), id: \.offset) { i, pair in
                    Image(uiImage: pair.1).resizable().scaledToFill().frame(width: 52, height: 52).clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
                        .overlay(alignment: .topTrailing) { removeX { images.remove(at: i) } }
                }
                ForEach(files) { f in
                    AttachmentPreview(name: f.name, size: (try? f.url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize, cacheKey: f.id.uuidString, side: 52, fileURL: f.url)
                        .overlay(alignment: .topTrailing) { removeX { files.removeAll { $0.id == f.id } } }
                }
            }.padding(.horizontal, 12)
        }
    }

    private func removeX(_ f: @escaping () -> Void) -> some View {
        Button(action: f) { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.text2, Theme.bg) }.offset(x: 4, y: -4).accessibilityLabel("Remove attachment")
    }

    private func submit(_ mode: SendPromptRequest.Mode) {
        guard hasContent else { return }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let imgs = images.map(\.0), fs = files
        let quote = reply?.entryId
        text = ""; images = []; files = []; reply = nil
        if imgs.isEmpty, fs.isEmpty, let a = Slash.action(for: t) {
            if case .unknown = a {} else { run(a, original: t, mode: mode, quote: quote); return } // an unknown "/word" is sent as a message
        }
        if mode == .steer && imgs.isEmpty && fs.isEmpty && isStopIntent(t) {
            Task { if isCrew { await state.stopCrew(agentId) } else { await state.interrupt(agentId) } }
            return
        }
        Task { await state.send(agentId: agentId, text: t, images: imgs, files: fs, replyTo: quote, mode: mode) }
    }

    /// A slash command (desktop lib/commands.ts): same server calls, `original` goes back in the box when it fails.
    private func run(_ a: Slash.Action, original: String, mode: SendPromptRequest.Mode, quote: String?) {
        Task { @MainActor in
            @MainActor func fail(_ e: Error, _ what: String) { text = original; state.fail(e, doing: what) }
            switch a {
            case .fresh:
                if isCrew { state.show("A crew room is one continuous chat"); return }
                do { try await state.api?.freshSession(agentId); await state.loadTranscript(agentId) } catch { fail(error, "start a fresh conversation") }
            case .stop: if isCrew { await state.stopCrew(agentId) } else { await state.interrupt(agentId) }
            case .screen:
                if isCrew { state.show("Open a Bot's chat to see its screen") } else { state.screen = ScreenRoute(id: agentId) }
            case .memory: state.open(.memory)
            case .help: text = "/"; focused = true
            case .aside(let t):
                if isCrew { state.show("/btw works in a Bot chat"); text = original; return }
                await state.send(agentId: agentId, text: Slash.asideText(t), images: [], files: [], replyTo: nil, mode: .send) // not queued: a running turn is steered
            case .remember(let t):
                do { try await state.api?.remember(agentId: agentId, text: t); state.show("Remembered") } catch { fail(error, "save memories") }
            case .model(let v):
                if isCrew { state.show("Set a model in a Bot chat"); text = original; return }
                do {
                    if v.lowercased() == "default" { try await state.api?.setChatModel(agentId, model: nil); state.show("Model: default"); return }
                    let list: [Slash.Model]
                    if let models { list = models } else if let j = try await state.api?.providers() { list = Slash.models(fromProviders: j); models = list } else { list = [] }
                    guard let m = Slash.pickModel(list, v) else { state.show("Unknown model. Type /model and pick one from the list."); text = original; return }
                    try await state.api?.setChatModel(agentId, model: m.id); state.show("Model: \(m.label)")
                } catch { fail(error, "change this chat's model") }
            case .plan(let rest):
                if isCrew { state.show("Plan mode works in a Bot chat"); return }
                await state.rowAction { _ = try await $0.updateAgent(agentId, AgentPatch(planMode: true)); return nil }
                if rest.isEmpty { state.show("Plan mode on") } else { await state.send(agentId: agentId, text: rest, images: [], files: [], replyTo: quote, mode: mode) }
            case .usage(let m): state.show(m); text = original
            case .unknown: break
            }
        }
    }

    /// The slash menu: command names while the first word is typed (name, usage, one line), then /model's choices.
    @ViewBuilder private var slashMenu: some View {
        let cmds = Slash.menu(for: text)
        let typedModel: String? = text.lowercased().hasPrefix("/model ") ? String(text.dropFirst(7)) : nil
        if !cmds.isEmpty || typedModel != nil {
            ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if let typedModel {
                    ForEach(Slash.modelChoices(models ?? [], typed: typedModel).prefix(8), id: \.id) { m in
                        Button { text = "/model " + m.id } label: { Text(m.label).font(.system(size: 15)).foregroundStyle(Theme.text).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 9) }
                    }
                } else {
                    ForEach(cmds) { c in
                        Button {
                            if c.args == nil { text = "/" + c.name } else { text = "/" + c.name + " " }
                            focused = true
                        } label: {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(c.usage).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text)
                                Text(c.description).font(.system(size: 13)).foregroundStyle(Theme.text3).lineLimit(1)
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 7).contentShape(Rectangle())
                        }
                    }
                }
            }
            }
            .frame(maxHeight: 220).fixedSize(horizontal: false, vertical: true)
            .buttonStyle(.plain)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.border, lineWidth: 1))
            .padding(.horizontal, 16)
            .accessibilityIdentifier("slashMenu")
        }
    }

    private func add(_ ui: UIImage) {
        guard images.count < ImageProcessing.maxImages, let i = ImageProcessing.imageInput(from: ui) else { return }
        images.append((i, ui))
    }

    private func loadPicks(_ items: [PhotosPickerItem]) async {
        for it in items {
            if let d = try? await it.loadTransferable(type: Data.self), let ui = UIImage(data: d) { add(ui) }
        }
        picks = []
    }

    private func importFile(_ url: URL) {
        let ok = url.startAccessingSecurityScopedResource()
        defer { if ok { url.stopAccessingSecurityScopedResource() } }
        if UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true {
            guard images.count < ImageProcessing.maxImages else { state.show("Up to \(ImageProcessing.maxImages) images per message."); return }
            guard let ui = UIImage(contentsOfFile: url.path) else { state.show("Could not read that image."); return }
            add(ui); return
        }
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + url.lastPathComponent)
        guard (try? FileManager.default.copyItem(at: url, to: dest)) != nil else { state.show("Could not read that file."); return }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        files.append(PendingFile(name: url.lastPathComponent, mime: mime, url: dest))
    }
}

private extension View {
    /// A small control pill: subtle fill, 32pt tall.
    func chip(tint: Color? = nil) -> some View {
        font(.system(size: 13, weight: .medium)).foregroundStyle(tint ?? Theme.text2).padding(.horizontal, 12).frame(minHeight: 32)
            .background((tint ?? Theme.text3).opacity(0.14), in: Capsule()).contentShape(Capsule())
    }
}

/// Pick this chat's model (PUT /api/agents/:id/chatprefs), grouped by who pays like the desktop picker. A pick lasts for this chat; "Use the Bot's model" clears it.
struct ModelPickerSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let agentId: String
    @State var prefs: ModelPick.Prefs?
    @State var groups: [ModelPick.Group]
    var loadError: String?
    @State private var busy = false

    init(agentId: String, prefs: ModelPick.Prefs?, groups: [ModelPick.Group], loadError: String?) {
        self.agentId = agentId; self._prefs = State(initialValue: prefs); self._groups = State(initialValue: groups); self.loadError = loadError
    }

    private var own: String? { prefs?.usable == false ? nil : prefs?.model.flatMap { $0.isEmpty ? nil : $0 } }

    var body: some View {
        NavigationStack {
            List {
                if let loadError {
                    Section { Text("Couldn't load the models. \(loadError)").font(.footnote).foregroundStyle(Theme.warn) }
                } else if groups.isEmpty {
                    Section { Text("No models are available yet. Sign in to a plan or add a key in Settings > Models on the desktop app.").font(.footnote).foregroundStyle(Theme.text3) }
                }
                Section {
                    row("Use the Bot's model", sub: ModelPick.name(ModelPick.full(prefs?.botModel ?? state.agent(agentId)?.model ?? ""), groups: groups), selected: own == nil) { pick(nil) }
                } footer: { Text("A pick here applies to this chat only. The Bot keeps its own model.") }
                Section {
                    Picker("Thinking effort", selection: Binding(get: { prefs?.effort ?? prefs?.botEffort ?? "medium" }, set: { pickEffort($0) })) {
                        ForEach(EffortLevel.all, id: \.id) { Text($0.label).tag($0.id) }
                    }.pickerStyle(.segmented)
                } header: { Text("Thinking effort") } footer: { Text("Higher thinks longer and costs more. This chat only.") }
                ForEach(groups) { g in
                    Section(g.label) {
                        ForEach(g.options) { o in row(o.label, sub: nil, selected: own == o.id) { pick(o.id) } }
                    }
                }
                if prefs?.usable == false { Section { Text("This chat's model is on a provider that is no longer connected, so the Bot's own model is used.").font(.footnote).foregroundStyle(Theme.warn) } }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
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
                prefs = try? await state.api?.chatPrefs(agentId)
            } catch { state.fail(error, doing: "change this chat's effort") }
        }
    }

    private func pick(_ id: String?) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await state.api?.setChatModel(agentId, model: id)
                prefs = try? await state.api?.chatPrefs(agentId)
                dismiss()
            } catch { state.fail(error, doing: "change this chat's model") }
        }
    }
}

private extension Text {
    func quietChip(tint: Color? = nil) -> some View {
        font(.system(size: 12, weight: .medium)).foregroundStyle(tint ?? Theme.text3).padding(.horizontal, 8).frame(minHeight: 30)
    }
}
