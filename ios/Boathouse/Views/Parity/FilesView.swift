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
                        FileThumb(fileId: f.id, kind: AttachmentKind(kind: f.kind, name: f.label), hasBlob: f.blobId != nil)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.label).font(.subheadline).lineLimit(2)
                            Text(meta(f)).font(.caption).foregroundStyle(Theme.text3)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.text3)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(f.label), \(meta(f))")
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
        catch { self.error = error.localizedDescription }
    }
}

/// Image / PDF first-page thumbnail (ThumbnailCache, QuickLook); type icon until it loads or when there is none.
struct FileThumb: View {
    @Environment(AppState.self) private var state
    let fileId: String
    let kind: AttachmentKind
    var hasBlob = true
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Image(systemName: kind.symbol).foregroundStyle(Theme.text2)
            }
        }
        .frame(width: 36, height: 36)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .task(id: fileId) {
            guard kind.hasThumbnail, hasBlob else { return }
            image = await ThumbnailCache.shared.image(forFile: fileId, api: state.api, side: 36)
        }
        .accessibilityHidden(true)
    }
}
