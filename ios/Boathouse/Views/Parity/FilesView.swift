import BoathouseKit
import SwiftUI

/// One Bot's files. Markdown can be edited; a stale save asks to reload instead of overwriting.
struct FilesView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    @State private var tree: FileTree?
    @State private var error: String?
    @State private var viewing: ViewerItem?

    private var files: [FileNode] {
        (tree?.files ?? []).sorted { $0.label.localizedCaseInsensitiveCompare($1.label) == .orderedAscending }
    }

    var body: some View {
        List {
            if files.isEmpty { LoadNote(error: error, empty: tree == nil ? nil : "No files", retry: { Task { await load() } }).listRowBackground(Color.clear) }
            ForEach(files) { f in
                Button {
                    viewing = ViewerItem(kind: .file(f.id), title: f.label)
                } label: {
                    HStack {
                        Image(systemName: AttachmentKind(kind: f.kind, name: f.label).symbol).foregroundStyle(Theme.text2).frame(width: 24)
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
        .sheet(item: $viewing) { ViewerSheet(item: $0) }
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
