import BoathouseKit
import SwiftUI

struct LibraryView: View {
    @Environment(AppState.self) private var state
    @State private var page: LibraryPage?
    @State private var canvases: [BoathouseKit.LibraryItem] = []
    @AppStorage("library.kind") private var kind = ""
    @AppStorage("library.author") private var author = ""
    @AppStorage("library.agentId") private var agentId = ""
    @State private var query = ""
    @State private var limit = 100
    @State private var error: String?

    // lib/library.ts KIND_OPTIONS and AUTHOR_OPTIONS.
    private static let kinds = [("", "All kinds"), ("doc", "Docs"), ("canvas", "Canvases"), ("file", "Files"), ("code", "Code"), ("upload", "Uploads"), ("google", "Google")]
    private static let authors = [("", "Anyone"), ("bot", "Made by the Bot"), ("owner", "Yours")]

    var body: some View {
        List {
            if !canvases.isEmpty {
                Section("Canvases") {
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(alignment: .top, spacing: 12) { ForEach(canvases) { canvasCard($0) } }.padding(.vertical, 4)
                    }.listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                }
            }
            Section {
                Picker("Kind", selection: $kind) { ForEach(Self.kinds, id: \.0) { Text($0.1).tag($0.0) } }
                Picker("Author", selection: $author) { ForEach(Self.authors, id: \.0) { Text($0.1).tag($0.0) } }
                Picker("Bot", selection: $agentId) {
                    Text("All Bots").tag("")
                    ForEach(state.agents.filter { $0.kind == "bot" }) { Text($0.name).tag($0.id) }
                }
            }
            if page == nil || page?.items.isEmpty == true { LoadNote(error: error, empty: page == nil ? nil : "Nothing here", retry: { Task { await load() } }, loading: true).listRowBackground(Color.clear) }
            ForEach(page?.items ?? []) { i in row(i) }
            if let p = page, p.total > p.items.count {
                Button("Show more (\(p.total - p.items.count) left)") { limit += 100; Task { await load() } }
            }
        }
        .parityChrome("Library")
        .searchable(text: $query, prompt: "Search titles and contents")
        .refreshable { await load() }
        .onAppear { if !agentId.isEmpty, state.agent(agentId) == nil { agentId = "" } }
        .task(id: "\(kind)|\(author)|\(agentId)|\(query)") {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if !Task.isCancelled { limit = 100; await load() }
        }
    }

    private func canvasCard(_ i: BoathouseKit.LibraryItem) -> some View {
        Button { open(i) } label: {
            VStack(alignment: .leading, spacing: 4) {
                FileThumb(fileId: i.open?.id ?? i.id, kind: AttachmentKind(kind: nil, name: i.title), thumbType: "canvas", version: i.open?.version, symbol: "rectangle.on.rectangle", size: 160, height: 120)
                Text(i.title).font(.subheadline.weight(.medium)).foregroundStyle(Theme.text).lineLimit(1)
                if let t = i.updatedAt { Text(Fmt.relative(ms: t)).font(.caption).foregroundStyle(Theme.text3) }
            }.frame(width: 160, alignment: .leading)
        }.buttonStyle(.plain)
            .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func row(_ i: BoathouseKit.LibraryItem) -> some View {
        if i.open?.type == "file", let o = i.open {
            rowButton(i).fileActions(id: o.id, name: i.title, agentId: i.agentId) { Task { await load() } }
        } else { rowButton(i) }
    }

    private func rowButton(_ i: BoathouseKit.LibraryItem) -> some View {
        Button { open(i) } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    if let o = i.open, ["file", "canvas", "doc"].contains(o.type) {
                        FileThumb(fileId: o.id, kind: AttachmentKind(kind: nil, name: i.title), thumbType: o.type, version: o.version, symbol: o.type == "canvas" ? "rectangle.on.rectangle" : o.type == "doc" ? "doc.text" : nil)
                    } else {
                        Image(systemName: i.kind == "canvas" ? "rectangle.on.rectangle" : i.kind == "google" ? "globe" : "doc").foregroundStyle(Theme.text3)
                    }
                    Text(i.title).font(.subheadline.weight(.medium)).lineLimit(2)
                    Spacer()
                    if let a = i.agentId { BotCrewmate(agent: state.agent(a), size: 24) }
                }
                Text("\(Self.kinds.first { $0.0 == i.kind }?.1.dropLast() ?? "File")\(i.size.map { " · " + ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? "") · \(i.author == "bot" ? "Made by the Bot" : "Yours")\(i.updatedAt.map { " · " + Fmt.relative(ms: $0) } ?? "")")
                    .font(.caption).foregroundStyle(Theme.text3)
                if let m = i.match { Text(m).font(.caption).foregroundStyle(Theme.text2).lineLimit(2) }
            }
        }.buttonStyle(.plain)
    }

    private func open(_ i: BoathouseKit.LibraryItem) {
        if let o = i.open {
            let agentId = i.agentId
            switch o.type {
            case "doc": state.path.append(.viewer(ViewerItem(kind: .document(o.id), title: i.title, agentId: agentId)))
            case "canvas": state.path.append(.viewer(ViewerItem(kind: .canvas(o.id), title: i.title, agentId: agentId)))
            case "file": state.path.append(.viewer(ViewerItem(kind: .file(o.id), title: i.title, agentId: agentId)))
            default: state.show("Open this one on your Mac.")
            }
        } else if let e = i.external, let u = URL(string: e.url), u.scheme == "https" {
            UIApplication.shared.open(u)
        } else { state.show("Open this one on your Mac.") }
    }

    private func load() async {
        guard let api = state.api else { return }
        canvases = ((try? await api.library(kind: "canvas", author: author.isEmpty ? nil : author, agentId: agentId.isEmpty ? nil : agentId, q: query.isEmpty ? nil : query, limit: 24))?.items ?? []).sorted { ($0.updatedAt ?? 0) > ($1.updatedAt ?? 0) }
        do {
            page = try await api.library(kind: kind.isEmpty ? nil : kind, author: author.isEmpty ? nil : author, agentId: agentId.isEmpty ? nil : agentId, q: query.isEmpty ? nil : query, limit: limit)
            error = nil
        } catch { self.error = Visibility.errorText(error.localizedDescription); if page == nil { page = LibraryPage(items: [], total: 0) } }
    }
}
