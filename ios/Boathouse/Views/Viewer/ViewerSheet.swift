import BoathouseKit
import QuickLook
import SwiftUI
import WebKit

struct ViewerItem: Identifiable, Hashable {
    enum Kind: Hashable { case attachment(String), file(String), document(String), canvas(String) }
    let id = UUID()
    var kind: Kind
    var title: String
    var agentId: String? = nil
}

struct ViewerSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let item: ViewerItem
    /// true when pushed into the root NavigationStack (LibraryView, FilesView). No inner nav stack created; system back handles going back.
    var embedded: Bool = false
    enum Content { case loading, failed(String), preview(URL), text(String), markdown(String), html(String, live: Bool) }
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

    var body: some View {
        let core = coreView
        Group {
            if embedded { core } else { NavigationStack { core } }
        }
        .task { await load() }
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
                    TextEditor(text: $draft).font(.system(.body, design: .monospaced)).padding(8)
                        .accessibilityLabel("File text")
                } else {
                    ScrollView { MarkdownText(text: t).padding() }
                }
            case .html(let h, let live):
                VStack(spacing: 0) {
                    OfflineWebView(html: h)
                    if live { Text("Open on your Mac for the live version").font(.caption).foregroundStyle(Theme.text3).padding(8) }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg)
        .opacity(collapsed ? 0 : 1).frame(maxHeight: collapsed ? 0 : .infinity)
        .frame(maxHeight: .infinity, alignment: .top)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // Close / navigation buttons
            if !embedded {
                ToolbarItem(placement: .topBarLeading) { Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close") }
            } else if let agentId = item.agentId {
                ToolbarItem(placement: .topBarTrailing) { Button { state.path = [.files(agentId)] } label: { Image(systemName: "xmark") }.accessibilityLabel("Close") }
            }
            // Collapsible title (desktop parity)
            ToolbarItem(placement: .principal) {
                Button { withAnimation { collapsed.toggle() } } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.right").font(.caption2).rotationEffect(.degrees(collapsed ? 0 : 90))
                        Text(item.title).font(.headline).lineLimit(1)
                    }
                }.buttonStyle(.plain).accessibilityLabel(item.title).accessibilityValue(collapsed ? "collapsed" : "expanded")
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

    private func exitEdit() {
        editMode = false
        content = .markdown(draft)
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
                else { state.show(error.localizedDescription) }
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
                content = .html(try await api.canvas(id).html, live: true)
            }
        } catch { content = .failed(error.localizedDescription) }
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
