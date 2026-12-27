import BoathouseKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ComposerView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    var isCrew = false
    @Binding var reply: ReplyDraft?

    @State private var voice = VoiceSession()
    @State private var text = ""
    @State private var images: [(ImageInput, UIImage)] = []
    @State private var files: [PendingFile] = []
    @State private var picks: [PhotosPickerItem] = []
    @State private var showPhotos = false
    @State private var showCamera = false
    @State private var showImporter = false
    /// The full-screen editor is open on this same draft.
    @State private var editing = false
    @State private var fieldHeight: CGFloat = 0
    @FocusState private var focused: Bool
    /// /model choices from GET /api/providers, loaded the first time `/model` is typed.
    @State private var models: [Slash.Model]?

    private var agent: Agent? { state.agent(agentId) }
    private var busy: Bool { isCrew ? state.crewFloors[agentId]?.running == true : (agent?.status ?? .idle) != .idle }
    private var hasContent: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty || !files.isEmpty }
    private var pendingApproval: Bool {
        (state.entries[agentId] ?? []).contains { if case .approval(let a) = $0.body { return a.status == .pending }; return false }
    }
    /// Sent now, a message steers the turn, and the server skips the card it is waiting on. Said wherever Send is: the full-screen editor covers the card.
    private var skipWarning: String? { busy && pendingApproval ? "Replying will skip the pending card" : nil }

    var body: some View {
        VStack(spacing: 6) {
            if state.halted {
                Label("Boathouse is stopped. Resume on \(state.serverName.isEmpty ? "the server" : state.serverName).", systemImage: "stop.circle.fill").font(.footnote.weight(.semibold)).foregroundStyle(Theme.bad)
                    .frame(maxWidth: .infinity).padding(8).background(Theme.bad.opacity(Theme.statusTint))
            }
            if let reply { replyPill(reply) }
            DeviceButton().frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
            if voice.recording {
                HStack(spacing: 6) { Image(systemName: "mic.fill"); Text(UIDevice.current.userInterfaceIdiom == .pad ? "Listening · ⌘D to insert · Esc to cancel" : "Listening"); Spacer() }
                    .font(.caption)
                    .foregroundStyle(Theme.bad).padding(.horizontal, 16).accessibilityElement(children: .ignore).accessibilityLabel("Recording")
            }
            if !images.isEmpty || !files.isEmpty { chips }
            slashMenu
            if let skipWarning { Text(skipWarning).font(.caption).foregroundStyle(Theme.text3) }
            inputBar
        }
        .padding(.vertical, 6)
        .background { dictateKeys }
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
        .onChange(of: picks) { _, items in if !items.isEmpty { Task { await loadPicks(items) } } }
        .onChange(of: text) { _, t in if models == nil, t.lowercased().hasPrefix("/model") { Task { if let j = try? await state.api?.providers() { models = Slash.models(fromProviders: j) } } } }
        // Presented from the composer, not from a PhotosPicker view inside the Menu: the Menu's items are torn down as it closes,
        // taking that picker's presentation and selection binding with them. Same pattern as LibraryView.
        .photosPicker(isPresented: $showPhotos, selection: $picks, maxSelectionCount: max(1, ImageProcessing.maxImages - images.count), matching: .images)
        .fullScreenCover(isPresented: $showCamera) { CameraPicker(onImage: { add($0) }, onDone: { showCamera = false }).ignoresSafeArea() }
        .fileImporter(isPresented: $showImporter, allowedContentTypes: Self.types, allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { for u in urls { importFile(u) } }
        }
    }

    private static let types: [UTType] = [.pdf, .plainText, .commaSeparatedText, .json, .image, .data].compactMap { $0 } + ["md", "docx", "xlsx", "pptx"].compactMap { UTType(filenameExtension: $0) }

    private func replyPill(_ draft: ReplyDraft) -> some View {
        HStack(spacing: 0) {
            Text(draft.quote).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
            Spacer(minLength: 0)
            Button { reply = nil } label: { Image(systemName: "xmark").font(.footnote.weight(.semibold)).tapTarget() }
                .foregroundStyle(Theme.text2).accessibilityLabel("Clear reply")
        }
        .padding(.leading, Metrics.gutter)
        .background(Theme.bg, in: Capsule())
        .overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 0.5))
        .padding(.horizontal, Metrics.gutter)
    }

    /// The + circle, then one rounded pill with the text, mic and action. Bottom-aligned, so the buttons stay on the
    /// last line while the text grows to six lines.
    private var inputBar: some View {
        GlassGroup(spacing: Metrics.gap) {
            HStack(alignment: .bottom, spacing: Metrics.gap) {
                attachMenu
                HStack(alignment: .bottom, spacing: 0) {
                    field
                    micButton
                    actionButton
                }
                .padding(.leading, Metrics.inner)
                .frame(maxWidth: .infinity, minHeight: Metrics.tap)
                .overlay(alignment: .topTrailing) { if isLong { expandButton } }
                .glassSurface(RoundedRectangle(cornerRadius: 22, style: .continuous), interactive: true)
            }
        }
        .padding(.horizontal, Metrics.gutter)
        .fullScreenCover(isPresented: editorShown) { editor }
    }

    private var isLong: Bool { LongDraft.isLong(height: fieldHeight, lineHeight: UIFont.preferredFont(forTextStyle: .body).lineHeight) }

    /// Above the mic and Send, where a box of four lines has room: the text keeps its width, so showing the button never reflows it.
    private var expandButton: some View {
        Button { editing = true } label: {
            Image(systemName: "arrow.up.left.and.arrow.down.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.text3).tapTarget()
        }
        .disabled(state.halted)
        .accessibilityLabel("Edit full screen")
        .accessibilityIdentifier("expandDraft")
    }

    /// Closed while the app is locked (a cover would sit over the lock screen), open again after.
    private var editorShown: Binding<Bool> {
        Binding(get: { editing && !state.locked }, set: { on in if !state.locked { editing = on } })
    }

    private var editor: some View {
        DraftEditor(
            text: $text,
            title: state.name(of: agentId),
            canSend: hasContent && !state.halted,
            warning: skipWarning,
            attachments: images.isEmpty && files.isEmpty ? nil : AnyView(chips),
            done: { editing = false },
            send: { editing = false; submit(busy ? .steer : .send) })
    }

    private var field: some View {
        TextField(state.halted ? "Stopped" : "Ask \(state.name(of: agentId))", text: $text, axis: .vertical)
            .lineLimit(1...6).focused($focused).font(.body)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in fieldHeight = h }
            .padding(.horizontal, 4).padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .disabled(state.halted)
            // Hardware keyboard on iPad: Return sends, Shift+Return stays a newline (onKeyPress ignores the software keyboard).
            .onKeyPress(.return, phases: .down) { press in
                guard UIDevice.current.userInterfaceIdiom == .pad, !press.modifiers.contains(.shift), hasContent, !state.halted else { return .ignored }
                submit(busy ? .steer : .send); return .handled
            }
    }

    @ViewBuilder private var attachMenu: some View {
        Menu {
            Button { pickImages { showPhotos = true } } label: { Label("Photo library", systemImage: "photo") }
            if UIImagePickerController.isSourceTypeAvailable(.camera) { Button { pickImages { showCamera = true } } label: { Label("Camera", systemImage: "camera") } }
            Button { showImporter = true } label: { Label("Document", systemImage: "doc") }
        } label: {
            Image(systemName: "plus").font(.title3).foregroundStyle(Theme.text2).glassCircle().contentShape(Circle())
        }
        .accessibilityLabel("Attach")
        .disabled(state.halted)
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

    /// Send sits in the box's bottom-right corner and stays put (dimmed while there is nothing to send), so the text never reflows
    /// under it as the first character is typed. During a busy turn it steers; a stop-intent text aborts instead.
    @ViewBuilder private var actionButton: some View {
        if hasContent {
            Button { submit(busy ? .steer : .send) } label: { circle("arrow.up") }
                .disabled(state.halted)
                .keyboardShortcut(.return, modifiers: .command)
                .accessibilityLabel("Send")
        } else if !isCrew {
            Button { state.talk = state.talk?.id == agentId ? nil : TalkRoute(id: agentId) } label: { circle("waveform") }
            .accessibilityLabel("Hands-free")
            .disabled(state.halted)
        } else {
            Button { submit(.send) } label: { circle("arrow.up") }.disabled(true).opacity(0.35).accessibilityLabel("Send")
        }
    }

    /// Hidden hardware-keyboard shortcuts: ⌘D toggles dictation, Esc cancels it.
    private var dictateKeys: some View {
        ZStack {
            Button("Dictate") { toggleDictation() }
                .keyboardShortcut("d", modifiers: .command).disabled(state.halted)
            if voice.recording { Button("Cancel dictation") { _ = voice.endHold() }.keyboardShortcut(.escape, modifiers: []) }
        }
        .frame(width: 0, height: 0).opacity(0).accessibilityHidden(true)
    }

    private func toggleDictation() {
        if voice.recording { Task { await finishTalk() } } else { startDictation() }
    }

    private func startDictation() {
        voice.beginHold()
        if voice.micDenied { state.show("Allow the microphone in Settings to dictate."); voice.micDenied = false }
    }

    private var micButton: some View {
        Image(systemName: "mic")
            .font(.body).foregroundStyle(voice.recording ? Theme.bad : Theme.text3)
            .tapTarget()
            .gesture(DragGesture(minimumDistance: 0).onChanged { _ in startDictation() }.onEnded { _ in Task { await finishTalk() } })
            .accessibilityLabel("Hold to talk")
            .accessibilityAddTraits(.isButton)
            // VoiceOver cannot hold: a double tap starts, the next one stops.
            .accessibilityAction { if !state.halted { toggleDictation() } }
            .disabled(state.halted)
    }

    private func finishTalk() async {
        guard let data = voice.endHold(), !data.isEmpty else { return }
        // Dictation only fills the box; the owner sends.
        let heard: String?
        if let api = state.api, state.banner.canWrite, let t = try? await api.transcribe(data), !t.isEmpty { heard = t }
        else { heard = await VoiceSession.deviceTranscript(data) }
        guard let heard, !heard.isEmpty else { state.show("Could not transcribe that."); return }
        text = text.isEmpty ? heard : text + " " + heard
    }

    /// The images picker would let the owner choose zero; say why instead.
    private func pickImages(_ open: () -> Void) {
        if images.count >= ImageProcessing.maxImages { state.show("Up to \(ImageProcessing.maxImages) images per message.") } else { open() }
    }

    private static let stopIntentPatterns: Set<String> = [
        "stop", "cancel", "halt", "abort", "quit", "nevermind", "never mind", "nvm",
        "stop it", "stop that", "stop now", "stop please", "please stop",
        "cancel it", "cancel that",
    ]
    private func isStopIntent(_ text: String) -> Bool {
        Self.stopIntentPatterns.contains(text.lowercased().trimmingCharacters(in: .whitespaces))
    }

    /// A filled 32 pt circle inside a 44 pt target.
    private func circle(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.subheadline.weight(.bold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .foregroundStyle(Theme.accentFg).frame(width: 32, height: 32).background(Theme.accent, in: Circle())
            .tapTarget()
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
            }.padding(.horizontal, 12).padding(.vertical, 4)
        }
    }

    private func removeX(_ f: @escaping () -> Void) -> some View {
        Button(action: f) {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.text2, Theme.bg)
                .frame(width: Metrics.tap, height: Metrics.tap, alignment: .topTrailing).contentShape(Rectangle())
        }
        .offset(x: 4, y: -4).accessibilityLabel("Remove attachment")
    }

    private func submit(_ mode: SendPromptRequest.Mode) {
        guard hasContent else { return }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let pairs = images, imgs = images.map(\.0), fs = files
        let draft = reply, quote = reply?.entryId
        text = ""; images = []; files = []; reply = nil
        if imgs.isEmpty, fs.isEmpty, let a = Slash.action(for: t) {
            if case .unknown = a {} else { run(a, original: t, mode: mode, quote: quote); return } // an unknown "/word" is sent as a message
        }
        if mode == .steer && imgs.isEmpty && fs.isEmpty && isStopIntent(t) {
            Task { if isCrew { await state.stopCrew(agentId) } else { await state.interrupt(agentId) } }
            return
        }
        Task { @MainActor in
            // Refused (unsupported file, image too large, halted): put the message back unless something new was typed meanwhile.
            let sent = await state.send(agentId: agentId, text: t, images: imgs, files: fs, replyTo: quote, mode: mode)
            if !sent, text.isEmpty, images.isEmpty, files.isEmpty { text = t; images = pairs; files = fs; if reply == nil { reply = draft } }
        }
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
                        Button { text = "/model " + m.id } label: { Text(m.label).font(.subheadline).foregroundStyle(Theme.text).lineLimit(1).frame(maxWidth: .infinity, minHeight: Metrics.tap, alignment: .leading).padding(.horizontal, 14).contentShape(Rectangle()) }
                    }
                } else {
                    ForEach(cmds) { c in
                        Button {
                            if c.args == nil { text = "/" + c.name } else { text = "/" + c.name + " " }
                            focused = true
                        } label: {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(c.usage).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                                Text(c.description).font(.footnote).foregroundStyle(Theme.text3).lineLimit(1)
                            }.frame(maxWidth: .infinity, minHeight: Metrics.tap, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 4).contentShape(Rectangle())
                        }
                    }
                }
            }
            }
            .frame(maxHeight: 220).fixedSize(horizontal: false, vertical: true)
            .buttonStyle(.plain)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous).strokeBorder(Theme.border, lineWidth: 1))
            .padding(.horizontal, Metrics.gutter)
            .accessibilityIdentifier("slashMenu")
        }
    }

    private func add(_ ui: UIImage) {
        guard images.count < ImageProcessing.maxImages, let i = ImageProcessing.imageInput(from: ui) else { return }
        images.append((i, ui))
    }

    private func loadPicks(_ items: [PhotosPickerItem]) async {
        picks = [] // cleared first, so picking the same photo again is a change
        var missed = 0
        for it in items {
            // An iCloud-only original can fail to download; say so rather than drop it.
            if let d = try? await it.loadTransferable(type: Data.self), let ui = UIImage(data: d) { add(ui) } else { missed += 1 }
        }
        if missed > 0 { state.show(missed == 1 ? "Could not load that photo." : "Could not load \(missed) photos.") }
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

/// The composer's draft on the whole screen. It edits the composer's own text and shows its own attachments, so there is nothing to save and nothing to lose: Done only closes it.
private struct DraftEditor: View {
    @Binding var text: String
    let title: String
    let canSend: Bool
    let warning: String?
    let attachments: AnyView?
    let done: () -> Void
    let send: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let warning { Text(warning).font(.caption).foregroundStyle(Theme.text3).padding(.horizontal, Metrics.gutter).padding(.vertical, Metrics.tight) }
                TextEditor(text: $text)
                    .font(.body).foregroundStyle(Theme.text).scrollContentBackground(.hidden)
                    .focused($focused)
                    .padding(.horizontal, Metrics.inner)
                    .accessibilityLabel("Message")
                    .accessibilityIdentifier("draftEditor")
                if let attachments { attachments }
            }
            .background(Theme.bg)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done", action: done) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send", action: send).disabled(!canSend).keyboardShortcut(.return, modifiers: .command)
                }
            }
        }
        .task { focused = true }
    }
}
