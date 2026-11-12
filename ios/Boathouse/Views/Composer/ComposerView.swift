import BoathouseKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ComposerView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    var isCrew = false
    @Binding var reply: ReplyDraft?
    var voice: VoiceSession

    @State private var text = ""
    @State private var confirmSkip = false
    @State private var skipOk: Set<String> = [] // sessions where Skip was confirmed (mirrors desktop skipOk)
    @State private var images: [(ImageInput, UIImage)] = []
    @State private var files: [PendingFile] = []
    @State private var picks: [PhotosPickerItem] = []
    @State private var showCamera = false
    @State private var showImporter = false
    @FocusState private var focused: Bool

    private var agent: Agent? { state.agent(agentId) }
    /// The pill, ring and Send button take the Bot's color (the mockup's tinted composer); crews stay neutral.
    private var mate: Color { isCrew ? Theme.accent : Color(mateOf: agent) }
    private var modeName: String { agent?.planMode == true ? "Plan" : agent?.skipPermissions == true ? "Skip permissions" : agent?.autoMode == true ? "Auto" : "Normal" }
    private var busy: Bool { isCrew ? state.crewFloors[agentId]?.running == true : (agent?.status ?? .idle) != .idle }
    /// Label color for Plan (warn) / Skip permissions (bad) / Auto (plain secondary text); nil in Normal (and crews). Label only: the composer stroke never changes with mode.
    private var modeTint: Color? { isCrew ? nil : agent?.planMode == true ? Theme.warn : agent?.skipPermissions == true ? Theme.bad : agent?.autoMode == true ? Theme.text2 : nil }
    private var hasContent: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty || !files.isEmpty }
    private var pendingApproval: Bool {
        (state.entries[agentId] ?? []).contains { if case .approval(let a) = $0.body { return a.status == .pending }; return false }
    }

    var body: some View {
        VStack(spacing: 6) {
            if state.halted {
                Text("Boathouse is stopped. Resume on your Mac.").font(.footnote.weight(.medium)).foregroundStyle(Theme.bad)
                    .frame(maxWidth: .infinity).padding(8).background(Theme.bad.opacity(Theme.statusTint))
            }
            if let reply {
                HStack {
                    Text(reply.quote).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                    Spacer()
                    Button { self.reply = nil } label: { BHIcon(name: "x", size: 16) }.accessibilityLabel("Clear reply")
                }
                .padding(.horizontal, 12)
            }
            if voice.recording {
                HStack(spacing: 6) { BHIcon(name: "mic", size: 14); Text("Listening · ⌘D to insert · Esc to cancel").font(.caption); Spacer() }
                    .foregroundStyle(Theme.bad).padding(.horizontal, 16).accessibilityElement(children: .ignore).accessibilityLabel("Recording")
            }
            if !images.isEmpty || !files.isEmpty { chips }
            if busy && pendingApproval { Text("Replying will skip the pending card").font(.caption).foregroundStyle(Theme.text3) }
            HStack(alignment: .bottom, spacing: 8) {
                attachMenu
                HStack(alignment: .bottom, spacing: 4) {
                    TextField(state.halted ? "Stopped" : "Message \(state.name(of: agentId))…", text: $text, axis: .vertical)
                        .lineLimit(1...6).focused($focused).font(.system(size: 17))
                        .padding(.leading, 16).padding(.vertical, 11)
                        .disabled(state.halted)
                        // Hardware keyboard on iPad: Return sends, Shift+Return stays a newline (onKeyPress ignores the software keyboard).
                        .onKeyPress(.return, phases: .down) { press in
                            guard UIDevice.current.userInterfaceIdiom == .pad, !press.modifiers.contains(.shift), hasContent, !state.halted else { return .ignored }
                            submit(busy ? .steer : .send); return .handled
                        }
                        // Hardware keyboard: Shift+Tab cycles Normal -> Plan -> Skip permissions (asks once per chat before Skip, like the Mac composer).
                        .onKeyPress(.tab, phases: .down) { press in
                            guard press.modifiers == .shift, !isCrew, state.canWrite else { return .ignored }
                            cycleMode()
                            return .handled
                        }
                    micButton
                }
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(mate.opacity(0.53), lineWidth: 1))
                .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(mate.opacity(0.13), lineWidth: 3).padding(-1.5))
                actionButton
            }
            .padding(.horizontal, 12)
            quietRow
        }
        .padding(.vertical, 6)
        .background { dictateKeys }
        .onReceive(NotificationCenter.default.publisher(for: .focusComposer)) { _ in focused = true }
        #if DEBUG
        .task {
            guard files.isEmpty, let p = ProcessInfo.processInfo.environment["BH_PDF"] else { return }
            let txt = FileManager.default.temporaryDirectory.appendingPathComponent("meeting-notes-from-last-tuesday.txt")
            try? "hello".write(to: txt, atomically: true, encoding: .utf8)
            files = [PendingFile(name: "trip-itinerary.pdf", mime: "application/pdf", url: URL(fileURLWithPath: p)), PendingFile(name: "meeting-notes-from-last-tuesday.txt", mime: "text/plain", url: txt)]
        }
        #endif
        .onChange(of: picks) { _, items in Task { await loadPicks(items) } }
        .confirmationDialog("Skip permissions?", isPresented: $confirmSkip, titleVisibility: .visible) {
            Button("Turn on", role: .destructive) { skipOk.insert(agent?.currentSessionId ?? ""); applyMode((plan: false, skip: true, auto: false)) }
        } message: { Text("The Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets. Routines and background runs still ask.") }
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

    /// Under the pill, quiet: the model and the permission mode (Auto / Normal / Plan / Skip permissions). Model opens the Bot's details; Mode cycles.
    /// There is no reasoning-effort field on the phone's Bot yet, so that mockup chip is not drawn.
    @ViewBuilder private var quietRow: some View {
        if !isCrew {
            HStack(spacing: 2) {
                NavigationLink(value: NavDestination.botEditor(agentId)) { Text(Self.modelName(agent?.model)).quietChip() }.accessibilityLabel("Model")
                Button { cycleMode() } label: { Text(modeName).quietChip(tint: modeTint) }
                    .accessibilityLabel("\(modeName) mode").accessibilityHint("Changes mode").disabled(!state.canWrite)
            }
            .buttonStyle(.plain).frame(maxWidth: .infinity)
        }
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

    /// Hidden hardware-keyboard shortcuts: ⌘D toggles dictation, Esc cancels it.
    private var dictateKeys: some View {
        ZStack {
            Button("Dictate") {
                if voice.recording { Task { await finishTalk() } }
                else { voice.beginHold(); if voice.micDenied { state.show("Allow the microphone in Settings to dictate."); voice.micDenied = false } }
            }.keyboardShortcut("d", modifiers: .command).disabled(state.halted)
            if voice.recording { Button("Cancel dictation") { _ = voice.endHold() }.keyboardShortcut(.escape, modifiers: []) }
        }
        .frame(width: 0, height: 0).opacity(0).accessibilityHidden(true)
    }

    private var micButton: some View {
        BHIcon(name: "mic", size: 20)
            .foregroundStyle(voice.recording ? Theme.bad : Theme.text3)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { _ in voice.beginHold(); if voice.micDenied { state.show("Allow the microphone in Settings to dictate."); voice.micDenied = false } }.onEnded { _ in Task { await finishTalk() } })
            .accessibilityLabel("Hold to talk")
            .disabled(state.halted)
    }

    private func cycleMode() {
        // Auto -> Plan -> Skip permissions -> Normal -> Auto
        let plan = agent?.planMode == true, skip = agent?.skipPermissions == true, auto = agent?.autoMode == true
        let next = (plan: auto && !plan && !skip, skip: plan, auto: !plan && !skip && !auto)
        if next.skip, !skipOk.contains(agent?.currentSessionId ?? "") { confirmSkip = true; return }
        applyMode(next)
    }

    private func applyMode(_ next: (plan: Bool, skip: Bool, auto: Bool)) {
        Task { await state.rowAction { _ = try await $0.updateAgent(agentId, AgentPatch(planMode: next.plan, skipPermissions: next.skip, autoMode: next.auto)); return nil } }
    }

    private func finishTalk() async {
        guard let data = voice.endHold(), !data.isEmpty else { return }
        // Dictation only fills the box; the owner sends.
        let heard: String?
        if let api = state.api, state.canWrite, let t = try? await api.transcribe(data), !t.isEmpty { heard = t }
        else { heard = await VoiceSession.deviceTranscript(data) }
        guard let heard, !heard.isEmpty else { state.show("Could not transcribe that."); return }
        text = text.isEmpty ? heard : text + " " + heard
    }

    @ViewBuilder private var actionButton: some View {
        if hasContent {
            // Send always shows as Send. During a busy turn it steers; a stop-intent text aborts instead.
            Button { submit(busy ? .steer : .send) } label: { circle(icon: "send", mate) }
                .disabled(state.halted)
                .keyboardShortcut(.return, modifiers: .command)
                .accessibilityLabel("Send")
        } else if !isCrew {
            // Hands-free talk: no desktop icon for it, so the waveform stays an SF Symbol.
            Button { state.talk = state.talk?.id == agentId ? nil : TalkRoute(id: agentId) } label: {
                Image(systemName: "waveform").font(.system(size: 18, weight: .semibold)).foregroundStyle(Theme.bg)
                    .frame(width: 44, height: 44).background(Theme.text, in: Circle())
            }
            .accessibilityLabel("Hands-free")
            .disabled(state.halted)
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
        if !isCrew, let rest = PlanCommand.parse(t) {
            Task {
                await state.rowAction { _ = try await $0.updateAgent(agentId, AgentPatch(planMode: true)); return nil }
                if !rest.isEmpty { await state.send(agentId: agentId, text: rest, images: imgs, files: fs, replyTo: quote, mode: mode) }
            }
            return
        }
        if mode == .steer && imgs.isEmpty && fs.isEmpty && isStopIntent(t) {
            Task { if isCrew { await state.stopCrew(agentId) } else { await state.interrupt(agentId) } }
            return
        }
        Task { await state.send(agentId: agentId, text: t, images: imgs, files: fs, replyTo: quote, mode: mode) }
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

private extension Text {
    func quietChip(tint: Color? = nil) -> some View {
        font(.system(size: 12, weight: .medium)).foregroundStyle(tint ?? Theme.text3).padding(.horizontal, 8).frame(minHeight: 30)
    }
}
