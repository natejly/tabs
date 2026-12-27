import BoathouseKit
import QuickLook
import SwiftUI
import WebKit

struct ViewerItem: Identifiable, Hashable {
    enum Kind: Hashable { case attachment(String), file(String), document(String), canvas(String), widget(String) }
    let id = UUID()
    var kind: Kind
    var title: String
    var agentId: String? = nil
    var returnToFiles = true
}

struct ViewerSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let item: ViewerItem
    /// true when pushed into the root NavigationStack (LibraryView, FilesView). No inner nav stack created; system back handles going back.
    var embedded: Bool = false
    /// true inside the full-screen cover opened by "Pop out": the same viewer with a text Close and no Pop out of its own.
    var popped: Bool = false
    @State private var showFull = false
    enum Content { case loading, failed(String), preview(URL), text(String), markdown(String), html(String, live: Bool), picture(UIImage), note(String) }
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var content: Content = .loading
    @State private var draft = ""
    @State private var version: Int?
    @State private var fileId: String?
    @State private var canEdit = false
    @State private var saved = ""
    @State private var editMode = false
    @State private var collapsed = false
    @State private var conflict = false
    @State private var busy = false
    @State private var htmlSource: String?
    @Environment(\.scenePhase) private var scene
    // One editing session = one version: edits save as drafts, and the session is committed on Done, leaving, backgrounding or after 2 idle minutes.
    @State private var draftTask: Task<Void, Never>?
    @State private var idleTask: Task<Void, Never>?
    @State private var changed = false
    @State private var lastTypedAt: Date?
    /// The Bot's newer version, held while the owner has unsaved or just-typed text (Keep mine / Reload).
    @State private var remote: StoredFile?

    var body: some View {
        let core = coreView
        Group {
            if embedded { core } else { NavigationStack { core } }
        }
        .fullScreenCover(isPresented: $showFull) { ViewerSheet(item: item, popped: true) }
        .task { await load() }
        .onChange(of: draft) { _, _ in edited() }
        .onChange(of: state.canvasPush) { _, p in if p.isFor(itemId, have: version) { Task { await pushed() } } }
        .onChange(of: scene) { _, p in if p != .active { Task { await endSession() } } }
        .onDisappear { Task { await endSession() } }
    }

    @ViewBuilder private var coreView: some View {
        Group {
            switch content {
            case .loading: ProgressView()
            case .failed(let m): Text(m).foregroundStyle(Theme.text3).padding()
            case .preview(let u): QuickLookView(url: u).ignoresSafeArea(edges: .bottom)
            case .text(let t):
                if canEdit {
                    TextEditor(text: $draft).font(.system(.body, design: .monospaced)).padding(8)
                        .accessibilityLabel("File text")
                } else {
                    ScrollView { Text(t).font(.system(.body, design: .monospaced)).frame(maxWidth: .infinity, alignment: .leading).padding().textSelection(.enabled) }
                }
            case .markdown(let t):
                if editMode {
                    // Rendered blocks have no source ranges here, so there is no tap-a-block editing: one editor with a formatting bar above the keyboard.
                    MarkdownEditor(text: $draft)
                } else {
                    ScrollView { MarkdownText(text: t).padding() }
                }
            case .html(let h, let live):
                VStack(spacing: 0) {
                    OfflineWebView(html: h)
                    if live { Text("Open on your computer for the live version").font(.caption).foregroundStyle(Theme.text3).padding(8) }
                }
            case .picture(let img):
                ScrollView {
                    Image(uiImage: img).resizable().scaledToFit().frame(maxWidth: .infinity)
                        .accessibilityLabel("Picture of \(item.title)")
                    Text("Open on your computer for the live version").font(.caption).foregroundStyle(Theme.text3).padding(8)
                }
            case .note(let t):
                ScrollView { Text(t).frame(maxWidth: .infinity, alignment: .leading).padding().textSelection(.enabled) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg)
        .safeAreaInset(edge: .top, spacing: 0) { if let r = remote { remoteBar(r) } }
        .opacity(collapsed ? 0 : 1).frame(maxHeight: collapsed ? 0 : .infinity)
        .frame(maxHeight: .infinity, alignment: .top)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // Close / navigation buttons
            if popped {
                ToolbarItem(placement: .topBarLeading) { Button("Close") { dismiss() } }
            } else if !embedded {
                ToolbarItem(placement: .topBarLeading) { Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close") }
            } else if let agentId = item.agentId {
                ToolbarItem(placement: .topBarTrailing) { Button { if item.returnToFiles { state.path = [.files(agentId)] } else { state.path.removeLast() } } label: { Image(systemName: "xmark") }.accessibilityLabel("Close") }
            }
            // Collapsible title (desktop parity)
            ToolbarItem(placement: .principal) {
                Button { Motion.run(Motion.easeOut(Motion.snap), reduce: reduceMotion) { collapsed.toggle() } } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.right").font(.caption2).rotationEffect(.degrees(collapsed ? 0 : 90)).accessibilityHidden(true)
                        Text(item.title).font(.headline).lineLimit(1)
                    }
                }.buttonStyle(.plain).accessibilityLabel(item.title).accessibilityValue(collapsed ? "collapsed" : "expanded")
            }
            if !popped {
                ToolbarItem(placement: .topBarTrailing) { Button("Pop out") { showFull = true } }
            }
            if let src = htmlSource {
                ToolbarItem(placement: .topBarTrailing) {
                    if case .html = content { Button("Source") { content = .text(src) } }
                    else { Button("Page") { content = .html(src, live: false) } }
                }
            }
            // Markdown Edit / Done (fullscreen/embedded only)
            if embedded, canEdit {
                if case .markdown = content {
                    ToolbarItem(placement: .topBarTrailing) {
                        if editMode { Button("Done") { exitEdit() } }
                        else { Button("Edit") { editMode = true } }
                    }
                }
            }
            // Plain text file Save (non-markdown)
            if canEdit, case .text = content, draft != saved {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save") { save() }.disabled(busy || !state.canWrite).accessibilityLabel("Save file")
                }
            }
        }
        .alert("This file changed", isPresented: $conflict) {
            Button("Reload") { Task { await load() } }
            Button("Keep editing", role: .cancel) {}
        } message: { Text("Changed since you opened it. Reload.") }
    }

    private var itemId: String {
        switch item.kind { case .attachment(let i), .file(let i), .document(let i), .canvas(let i), .widget(let i): return i }
    }

    /// Same bar as desktop: "Updated by agent", Keep mine / Reload, and a diff ("-" is the Bot's version, "+" is yours).
    private func remoteBar(_ r: StoredFile) -> some View {
        let diff = FileSync.lineDiff(theirs: r.text ?? "", mine: draft).filter { $0.op != .same }.prefix(30)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Updated by agent").font(.subheadline.weight(.semibold))
                Spacer()
                Button("Keep mine") { Task { await resolve(keepMine: true, r) } }.buttonStyle(.bordered)
                Button("Reload") { Task { await resolve(keepMine: false, r) } }.buttonStyle(.borderedProminent)
            }
            ScrollView { VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(diff.enumerated()), id: \.offset) { _, l in
                    Text((l.op == .del ? "- " : "+ ") + l.text).font(.system(.caption, design: .monospaced)).foregroundStyle(l.op == .del ? Theme.bad : Theme.text2)
                }
            }.frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 90)
            Text("- is the Bot's version, + is yours.").font(.caption2).foregroundStyle(Theme.text3)
        }.padding(8).background(Theme.surface2)
    }

    /// A `canvas` push for this item: refetch in place. Editable files follow the Mac rules (reload silently unless unsaved or typed in the last 3 s); viewers just refresh.
    private func pushed() async {
        guard canEdit, let api = state.api, let fileId, let base = version else { await load(); return }
        guard let f = try? await api.file(fileId), let sv = f.version else { return }
        let theirs = f.text ?? ""
        if theirs == draft { version = sv; saved = theirs; remote = nil; return } // our own save echoing back
        switch FileSync.decideRemote(serverVersion: sv, baseVersion: base, dirty: draft != saved, lastTypedAt: lastTypedAt) {
        case .ignore: break
        case .reload: await resolve(keepMine: false, f)
        case .banner: remote = f
        }
    }

    private func resolve(keepMine: Bool, _ f: StoredFile) async {
        let r = FileSync.resolveConflict(keepMine: keepMine, mine: draft, theirs: f.text ?? "", theirVersion: f.version ?? version ?? 0)
        remote = nil
        version = r.base
        if !keepMine { draftTask?.cancel(); idleTask?.cancel(); changed = false }
        saved = f.text ?? ""
        draft = r.text
        if case .text = content { content = .text(r.text) } else if case .markdown = content { content = .markdown(r.text) }
        if r.save { changed = true; _ = await saveDraft() }
    }

    private func exitEdit() {
        editMode = false
        content = .markdown(draft)
        Task { await endSession() }
    }

    private func edited() {
        guard canEdit, editMode, draft != saved else { return }
        changed = true; lastTypedAt = Date()
        draftTask?.cancel()
        draftTask = Task { try? await Task.sleep(for: .milliseconds(500)); if !Task.isCancelled { _ = await saveDraft() } }
        idleTask?.cancel()
        idleTask = Task { try? await Task.sleep(for: .seconds(120)); if !Task.isCancelled { await endSession() } }
    }

    /// true when the server has the text (or there was nothing to save).
    private func saveDraft() async -> Bool {
        guard let fileId, let version, draft != saved else { return true }
        let text = draft
        do {
            let next = try await state.api?.saveFile(fileId, baseVersion: version, text: text, draft: true)
            self.version = next?.version ?? version
            saved = text
            return true
        } catch {
            if FileSaveRules.isConflict(error) { conflict = true } else { state.show(Visibility.errorText(error.localizedDescription)) }
            return false
        }
    }

    private func endSession() async {
        draftTask?.cancel(); idleTask?.cancel()
        guard changed else { return }
        guard await saveDraft(), let fileId else { return }
        changed = false
        do { self.version = try await state.api?.commitFile(fileId).version ?? version } catch { changed = true; state.show(Visibility.errorText(error.localizedDescription)) }
    }

    private func save() {
        guard let fileId, let version else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let next = try await state.api?.saveFile(fileId, baseVersion: version, text: draft)
                self.version = next?.version ?? version
                if case .markdown = content {
                    content = .markdown(draft); editMode = false
                } else {
                    content = .text(draft)
                }
                saved = draft
            } catch {
                if FileSaveRules.isConflict(error) { conflict = true }
                else { state.show(Visibility.errorText(error.localizedDescription)) }
            }
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        do {
            switch item.kind {
            case .attachment(let id): try await show(api, try await api.attachment(id))
            case .file(let id): try await show(api, try await api.file(id))
            case .document(let id):
                let d = try await api.document(id)
                content = d.format == "html" ? .html(d.content, live: false) : .markdown(d.content)
            case .canvas(let id):
                do {
                    let data = try await api.canvasPicture(id, dark: scheme == .dark)
                    if let img = UIImage(data: data) { content = .picture(img); return }
                } catch APIError.notFound {}
                let doc = try await api.canvas(id)
                content = doc.offlinePage.map { Content.html($0, live: true) } ?? .note("Open on your computer to see \(item.title).")
            case .widget(let id):
                let w = try await api.widget(id)
                content = .note(w.fallback + "\n\nOpen on your computer to use it.")
            }
        } catch { content = .failed(Visibility.errorText(error.localizedDescription)) }
    }

    private func show(_ api: BoathouseAPI, _ f: StoredFile) async throws {
        if let blob = f.blobId {
            let data = try await api.blob(blob, name: f.name)
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appendingPathComponent(f.name.replacingOccurrences(of: "/", with: "_"))
            try data.write(to: url)
            content = .preview(url)
        } else if FileSaveRules.isHtml(name: f.name), let t = f.text {
            htmlSource = t
            content = .html(t, live: false)
        } else if FileSaveRules.editable(kind: f.kind) {
            canEdit = true
            fileId = f.id
            version = f.version
            draft = f.text ?? ""
            saved = draft
            // Markdown: preview-first; Edit button toggles TextEditor (embedded only)
            content = .markdown(draft)
        } else {
            content = .text(f.text ?? "")
        }
    }
}

/// Markdown source editor with a formatting bar above the keyboard (bold, italic, link, code, list, quote, heading), same transforms as the desktop.
struct MarkdownEditor: UIViewRepresentable {
    @Binding var text: String
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .regular))
        v.adjustsFontForContentSizeCategory = true
        v.backgroundColor = .clear
        v.textContainerInset = UIEdgeInsets(top: 8, left: 8, bottom: 8, right: 8)
        v.accessibilityLabel = "File text"
        v.delegate = context.coordinator
        v.text = text
        context.coordinator.view = v
        v.inputAccessoryView = context.coordinator.makeBar()
        return v
    }
    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.parent = self
        if v.text != text { v.text = text }
    }
    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: MarkdownEditor
        weak var view: UITextView?
        private static let actions: [(String, String, MarkdownFormat.Action)] = [
            ("bold", "Bold", .bold), ("italic", "Italic", .italic), ("link", "Link", .link), ("chevron.left.forwardslash.chevron.right", "Code", .code),
            ("list.bullet", "List", .bullet), ("text.quote", "Quote", .quote), ("textformat.size", "Heading", .heading),
        ]
        init(_ p: MarkdownEditor) { parent = p }
        func textViewDidChange(_ t: UITextView) { parent.text = t.text }
        func makeBar() -> UIToolbar {
            let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 320, height: 44))
            var items: [UIBarButtonItem] = []
            for (i, a) in Self.actions.enumerated() {
                let b = UIBarButtonItem(image: UIImage(systemName: a.0), style: .plain, target: self, action: #selector(tap(_:)))
                b.tag = i
                b.accessibilityLabel = a.1
                items.append(b)
                items.append(UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil))
            }
            items.removeLast()
            bar.items = items
            return bar
        }
        @objc func tap(_ item: UIBarButtonItem) {
            guard let v = view, item.tag >= 0, item.tag < Self.actions.count else { return }
            let r = MarkdownFormat.apply(Self.actions[item.tag].2, to: MDEdit(text: v.text, sel: v.selectedRange))
            v.text = r.text
            v.selectedRange = r.sel
            v.scrollRangeToVisible(r.sel)
            parent.text = r.text
        }
    }
}

struct QuickLookView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> QLPreviewController {
        let c = QLPreviewController()
        c.dataSource = context.coordinator
        return c
    }
    func updateUIViewController(_ vc: QLPreviewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(url) }
    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(_ u: URL) { url = u }
        func numberOfPreviewItems(in c: QLPreviewController) -> Int { 1 }
        func previewController(_ c: QLPreviewController, previewItemAt i: Int) -> QLPreviewItem { url as NSURL }
    }
}

/// HTML from the server with JavaScript off, no base URL and every network request blocked.
struct OfflineWebView: UIViewRepresentable {
    let html: String
    private static let block = #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = false
        let w = WKWebView(frame: .zero, configuration: cfg)
        w.isOpaque = false
        w.backgroundColor = .clear
        w.navigationDelegate = context.coordinator
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "boathouse-block-all", encodedContentRuleList: Self.block) { list, _ in
            DispatchQueue.main.async {
                if let list { w.configuration.userContentController.add(list) }
                w.loadHTMLString(html, baseURL: nil)
            }
        }
        return w
    }
    func updateUIView(_ w: WKWebView, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator() }
    final class Coordinator: NSObject, WKNavigationDelegate {
        func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(a.navigationType == .other ? .allow : .cancel)
        }
    }
}
