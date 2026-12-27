import BoathouseKit
import SwiftUI

/// One Bot's files. Markdown can be edited; a stale save asks to reload instead of overwriting.
struct FilesView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    // ponytail: viewing state removed; viewer pushed onto nav stack instead of sheet
    @State private var tree: FileTree?
    @State private var error: String?

    private var files: [FileNode] {
        (tree?.files ?? []).sorted { $0.label.localizedCaseInsensitiveCompare($1.label) == .orderedAscending }
    }

    var body: some View {
        List {
            if files.isEmpty { LoadNote(error: error, empty: tree == nil ? nil : "No files", retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(files) { f in
                Button {
                    state.path.append(.viewer(ViewerItem(kind: .file(f.id), title: f.label, agentId: agentId)))
                } label: {
                    HStack {
                        FileThumb(fileId: f.id, kind: AttachmentKind(kind: f.kind, name: f.label), hasBlob: f.blobId != nil, version: f.version)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.label).font(.subheadline).lineLimit(2)
                            Text(meta(f)).font(.caption).foregroundStyle(Theme.text3)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.text3).accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(f.label), \(meta(f))")
                .fileActions(id: f.id, name: f.label, agentId: agentId) { Task { await load() } }
            }
        }
        .parityChrome("Files")
        .refreshable { await load() }
        .task { await load() }
    }

    private func meta(_ f: FileNode) -> String {
        var parts: [String] = []
        if let k = f.kind { parts.append(k) }
        if let n = f.size { parts.append(ByteCountFormatter.string(fromByteCount: Int64(n), countStyle: .file)) }
        if let v = f.version { parts.append("v\(v)") }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        do { tree = try await state.api?.fileTree(agentId: agentId); error = nil }
        catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}

/// Server thumbnail (GET /api/thumb via ThumbnailCache); spinner while loading, then QuickLook for images/PDFs, then the type icon.
struct FileThumb: View {
    @Environment(AppState.self) private var state
    let fileId: String
    let kind: AttachmentKind
    var hasBlob = true
    var thumbType = "file"
    var version: Int?
    var symbol: String?
    var size: CGFloat = 36
    var height: CGFloat?
    @State private var image: UIImage?
    @State private var loading = true

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else if loading {
                ProgressView().controlSize(.small)
            } else {
                Image(systemName: symbol ?? kind.symbol).foregroundStyle(Theme.text2)
            }
        }
        .frame(width: size, height: height ?? size)
        .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSm))
        .task(id: "\(fileId)|\(version ?? 0)") {
            loading = true
            image = await ThumbnailCache.shared.image(thumb: thumbType, id: fileId, version: version, api: state.api, side: size * 2)
            if image == nil, thumbType == "file", kind.hasThumbnail, hasBlob {
                image = await ThumbnailCache.shared.image(forFile: fileId, api: state.api, side: 36)
            }
            loading = false
        }
        .accessibilityHidden(true)
    }
}

extension View {
    /// Long-press menu + trailing swipe delete for a stored file row.
    func fileActions(id: String, name: String, agentId: String?, onChange: @escaping () -> Void) -> some View {
        modifier(FileActions(id: id, name: name, agentId: agentId, onChange: onChange))
    }
}

private struct SharedFile: Identifiable { let url: URL; var id: URL { url } }

private struct ShareSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [url], applicationActivities: nil) }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

private struct FileActions: ViewModifier {
    @Environment(AppState.self) private var state
    let id: String
    let name: String
    let agentId: String?
    let onChange: () -> Void
    @State private var renaming = false
    @State private var newName = ""
    @State private var deleting = false
    @State private var moving = false
    @State private var history = false
    @State private var shared: SharedFile?

    private var leaf: String { (name as NSString).lastPathComponent }

    func body(content: Content) -> some View {
        content
            .contextMenu {
                Button { newName = (leaf as NSString).deletingPathExtension; renaming = true } label: { Label("Rename", systemImage: "pencil") }
                Button { run { try await $0.duplicateFile(id) } } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
                Button { moving = true } label: { Label("Move to…", systemImage: "folder") }
                Button { Task { await share() } } label: { Label("Share", systemImage: "square.and.arrow.up") }
                Button { UIPasteboard.general.string = name; state.show("Path copied") } label: { Label("Copy path", systemImage: "doc.on.doc") }
                Button { history = true } label: { Label("Version history", systemImage: "clock.arrow.circlepath") }
                Button(role: .destructive) { deleting = true } label: { Label("Delete", systemImage: "trash") }
            }
            .swipeActions(edge: .trailing) {
                Button(role: .destructive) { deleting = true } label: { Label("Delete", systemImage: "trash") }
            }
            .alert("Rename", isPresented: $renaming) {
                TextField("Name", text: $newName)
                Button("Rename") {
                    let ext = (leaf as NSString).pathExtension
                    let typed = newName.trimmingCharacters(in: .whitespaces)
                    let out = !ext.isEmpty && (typed as NSString).pathExtension.isEmpty ? typed + "." + ext : typed
                    if !out.isEmpty { run { try await $0.renameFile(id, name: out) } }
                }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog("Delete \(leaf)?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { run { try await $0.deleteFile(id) } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("Moves to Trash for 30 days") }
            .sheet(isPresented: $moving) { MoveTargets(fileId: id, onDone: onChange) }
            .sheet(isPresented: $history) { VersionList(fileId: id, title: leaf) }
            .sheet(item: $shared) { ShareSheet(url: $0.url) }
    }

    private func run<T>(_ op: @escaping (BoathouseAPI) async throws -> T) {
        Task {
            guard let api = state.api else { return }
            do { _ = try await op(api); onChange() } catch { state.show(Visibility.errorText(error.localizedDescription)) }
        }
    }

    private func share() async {
        guard let api = state.api else { return }
        do {
            let f = try await api.file(id)
            let data: Data
            if let b = f.blobId { data = try await api.blob(b, name: f.name) }
            else if (f.text ?? "").isEmpty, (f.size ?? 0) > 0 { data = try await api.folderFile(id) } // its empty text is not the file
            else { data = Data((f.text ?? "").utf8) }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appendingPathComponent(f.name.replacingOccurrences(of: "/", with: "_"))
            try data.write(to: url)
            shared = SharedFile(url: url)
        } catch { state.show(Visibility.errorText(error.localizedDescription)) }
    }
}

/// Bots and crews as transfer targets (POST /api/files/transfer).
private struct MoveTargets: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let fileId: String
    let onDone: () -> Void

    var body: some View {
        NavigationStack {
            List {
                Section("Bots") {
                    ForEach(state.agents.filter { $0.kind == "bot" }) { a in
                        Button(a.name) { go(a.id, crew: false) }
                    }
                }
                Section("Crews") {
                    ForEach(state.crews.crews) { c in
                        Button(c.name) { go(c.id, crew: true) }
                    }
                }
            }
            .navigationTitle("Move to…")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func go(_ target: String, crew: Bool) {
        Task {
            do { try await state.api?.transferFile(fileId, to: target, crew: crew); dismiss(); onDone() }
            catch { state.show(Visibility.errorText(error.localizedDescription)) }
        }
    }
}

/// List-only: versions with author and time (no viewer opens a specific version).
private struct VersionList: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let fileId: String
    let title: String
    @State private var versions: [FileVersion]?
    @State private var diffs = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let versions, !versions.isEmpty {
                    ForEach(versions) { v in
                        if diffs && v.author == "agent" {
                            NavigationLink { DiffView(fileId: fileId, version: v.version) } label: { VersionRow(v: v) }
                        } else { VersionRow(v: v) }
                    }
                } else {
                    LoadNote(error: error, empty: versions == nil ? nil : "No earlier versions", retry: nil).listRowBackground(Color.clear)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task {
                if let s = try? await state.api?.settings() { diffs = s["docDiffs"]?.boolValue ?? true }
                do { versions = try await state.api?.fileVersions(fileId) ?? [] } catch { self.error = Visibility.errorText(error.localizedDescription) }
            }
        }
    }
}

private struct VersionRow: View {
    let v: FileVersion
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Version \(v.version)").font(.subheadline)
            Text([v.by ?? v.author, v.createdAt.map { Fmt.relative(ms: $0) }].compactMap { $0 }.joined(separator: " · "))
                .font(.caption).foregroundStyle(Theme.text3)
        }
    }
}

/// Read-only diff of one agent change: green + rows, red - rows (marks, not colour alone). Revert is desktop-only.
private struct DiffView: View {
    @Environment(AppState.self) private var state
    let fileId: String
    let version: Int
    @State private var diff: FileDiff?
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if let diff {
                    if diff.prevMissing == true { Text("Earlier version no longer kept.").font(.caption).foregroundStyle(Theme.text3).padding(8) }
                    ForEach(Array(diff.hunks.enumerated()), id: \.offset) { _, h in
                        HStack(alignment: .top, spacing: 6) {
                            Text(h.t == "..." ? "⋯" : h.t == " " ? "" : h.t).frame(width: 10)
                            Text(h.text).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .font(.system(.caption, design: .monospaced))
                        .foregroundStyle(h.t == "+" ? Theme.ok : h.t == "-" ? Theme.bad : Theme.text)
                        .padding(.horizontal, 8)
                        .background(h.t == "+" ? Theme.ok.opacity(0.08) : h.t == "-" ? Theme.bad.opacity(0.08) : Color.clear)
                    }
                    if diff.truncated == true { Text("Showing the first lines only.").font(.caption).foregroundStyle(Theme.text3).padding(8) }
                } else {
                    LoadNote(error: error, empty: nil, retry: nil)
                }
            }
        }
        .navigationTitle("v\(version)\(diff?.by.map { " · \($0)" } ?? "")")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            do { diff = try await state.api?.fileDiff(fileId, version: version) } catch { self.error = Visibility.errorText(error.localizedDescription) }
        }
    }
}
