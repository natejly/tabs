import BoathouseKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The Library (iOS-Library mockup): a chip per Bot with its Crewmate, category chips with counts (only the non-zero ones),
/// a two-column masonry of server-rendered previews, and Upload into a chosen Bot's library.
struct LibraryView: View {
    @Environment(AppState.self) private var state
    @State private var page: LibraryPage?
    @AppStorage("library.agentId") private var agentId = ""
    @State private var cat = "all"
    @State private var query = ""
    @State private var limit = 200
    @State private var error: String?
    // Upload
    @State private var showPhotos = false
    @State private var showImporter = false
    @State private var askBot = false
    @State private var picks: [PhotosPickerItem] = []
    @State private var uploading = false

    private enum Cat: String, CaseIterable { case image, doc, code, canvas, file
        var label: String { switch self { case .image: "Images"; case .doc: "Docs"; case .code: "Code"; case .canvas: "Canvases"; case .file: "Files" } }
        var singular: String { switch self { case .image: "Image"; case .doc: "Doc"; case .code: "Code"; case .canvas: "Canvas"; case .file: "File" } }
        var height: CGFloat { switch self { case .image: 140; case .doc: 112; case .code: 124; case .canvas: 120; case .file: 100 } }
    }
    private static func cat(_ i: BoathouseKit.LibraryItem) -> Cat {
        if i.kind == "canvas" { return .canvas }
        if i.kind == "doc" { return .doc }
        if i.kind == "code" { return .code }
        if i.mime?.hasPrefix("image/") == true || i.open?.fileKind == "image" { return .image }
        return .file
    }

    private var bots: [Agent] { state.agents.filter { $0.kind == "bot" } }
    private var items: [BoathouseKit.LibraryItem] { page?.items ?? [] }
    private var counts: [Cat: Int] { items.reduce(into: [:]) { $0[Self.cat($1), default: 0] += 1 } }
    private var shown: [BoathouseKit.LibraryItem] {
        let c = Cat(rawValue: cat)
        return c == nil ? items : items.filter { Self.cat($0) == c }
    }
    private var uploadTarget: String? { agentId.isEmpty ? (bots.count == 1 ? bots.first?.id : nil) : agentId }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                chips(botChips).padding(.top, 4)
                if counts.count > 0 { chips(catChips).padding(.top, 8) }
                if page == nil || shown.isEmpty {
                    LoadNote(error: error, empty: page == nil ? nil : "Nothing here", retry: { Task { await load() } }, loading: true).padding(.top, 24)
                } else {
                    masonry.padding(.horizontal, 20).padding(.top, 12)
                    if let p = page, p.total > p.items.count {
                        Button("Show more (\(p.total - p.items.count) left)") { limit += 200; Task { await load() } }.frame(maxWidth: .infinity).frame(minHeight: 44).padding(.top, 8)
                    }
                }
            }
            .padding(.bottom, 40)
        }
        .background(Theme.bg)
        .navigationTitle("Library").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Text("\(shown.count) \(shown.count == 1 ? "file" : "files")").font(.footnote).foregroundStyle(Theme.text3)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button { start { showPhotos = true } } label: { Label("Photo library", systemImage: "photo") }
                    Button { start { showImporter = true } } label: { Label("Files", systemImage: "doc") }
                } label: { if uploading { ProgressView() } else { Label("Upload", systemImage: "plus") } }
                .disabled(bots.isEmpty || uploading || !state.banner.canWrite)
                .accessibilityLabel("Upload")
            }
        }
        .searchable(text: $query, prompt: "Search titles and contents")
        .refreshable { await load() }
        .photosPicker(isPresented: $showPhotos, selection: $picks, maxSelectionCount: nil, matching: .any(of: [.images, .videos]))
        .fileImporter(isPresented: $showImporter, allowedContentTypes: [.data], allowsMultipleSelection: true) { r in
            guard case .success(let urls) = r else { return }
            Task { await upload(urls.compactMap(Self.copyOut)) }
        }
        .onChange(of: picks) { _, p in if !p.isEmpty { Task { await uploadPicks(p) } } }
        .confirmationDialog("Add to which Bot?", isPresented: $askBot, titleVisibility: .visible) {
            ForEach(bots) { b in Button(b.name) { agentId = b.id; startAfterPick() } }
        }
        .onAppear { if !agentId.isEmpty, state.agent(agentId) == nil { agentId = "" } }
        .task(id: "\(agentId)|\(query)") {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if !Task.isCancelled { limit = 200; await load() }
        }
        .onChange(of: agentId) { _, _ in cat = "all" }
        .onChange(of: counts.keys.map(\.rawValue).sorted()) { _, k in if cat != "all", !k.contains(cat) { cat = "all" } }
    }

    // MARK: chips

    private var botChips: [AnyView] {
        [AnyView(chip(selected: agentId.isEmpty, tint: Theme.text3, a11y: "All Bots") { agentId = "" } label: {
            HStack(spacing: 8) { Image(systemName: "person.2").foregroundStyle(Theme.text3); Text("All Bots") }
        })] + bots.map { b in
            AnyView(chip(selected: agentId == b.id, tint: Color(mateOf: b), a11y: b.name) { agentId = b.id } label: {
                HStack(spacing: 6) { BotCrewmate(agent: b, size: 26, still: true); Text(b.name) }
            })
        }
    }

    private var catChips: [AnyView] {
        [AnyView(catChip("all", "All", items.count))] + Cat.allCases.compactMap { c in counts[c].map { AnyView(catChip(c.rawValue, c.label, $0)) } }
    }

    private func chips(_ views: [AnyView]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) { ForEach(Array(views.enumerated()), id: \.offset) { $1 } }.padding(.horizontal, 20)
        }
    }

    private func chip<L: View>(selected: Bool, tint: Color, a11y: String, action: @escaping () -> Void, @ViewBuilder label: () -> L) -> some View {
        Button(action: action) {
            label().font(.subheadline.weight(.medium)).foregroundStyle(Theme.text)
                .padding(.horizontal, 14).frame(minHeight: 44)
                .background(selected ? Theme.card : Color.clear, in: Capsule())
                .overlay(Capsule().strokeBorder(selected ? tint : Theme.border, lineWidth: 1))
        }
        .buttonStyle(.plain).accessibilityLabel(a11y).accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func catChip(_ id: String, _ label: String, _ n: Int) -> some View {
        let on = cat == id
        return Button { cat = id } label: {
            HStack(spacing: 6) { Text(label); Text("\(n)").foregroundStyle(on ? Theme.card.opacity(0.7) : Theme.text3) }
                .font(.footnote.weight(.medium)).foregroundStyle(on ? Theme.bg : Theme.text)
                .padding(.horizontal, 12).frame(minHeight: 36)
                .background(on ? Theme.text : Theme.card, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? Theme.text : Theme.border, lineWidth: 1))
                .tapTarget()
        }
        .buttonStyle(.plain).accessibilityLabel("\(label), \(n)").accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: masonry

    private var masonry: some View {
        var a: [BoathouseKit.LibraryItem] = [], b: [BoathouseKit.LibraryItem] = []
        var ha: CGFloat = 0, hb: CGFloat = 0
        for i in shown {
            let h = Self.cat(i).height + 60
            if ha <= hb { a.append(i); ha += h } else { b.append(i); hb += h }
        }
        return HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 10) { ForEach(a) { tile($0) } }
            VStack(spacing: 10) { ForEach(b) { tile($0) } }
        }
    }

    private func tile(_ i: BoathouseKit.LibraryItem) -> some View {
        let c = Self.cat(i)
        let bot = i.agentId.flatMap { state.agent($0) }
        let tile = Button { open(i) } label: {
            VStack(alignment: .leading, spacing: 0) {
                LibraryArt(item: i, symbol: c == .canvas ? "rectangle.on.rectangle" : c == .doc ? "doc.text" : c == .code ? "chevron.left.forwardslash.chevron.right" : c == .image ? "photo" : "doc")
                    .frame(height: c.height).frame(maxWidth: .infinity).background(Theme.surface2).clipped()
                    .overlay(alignment: .bottom) { Rectangle().fill(Theme.border).frame(height: 1) }
                VStack(alignment: .leading, spacing: 3) {
                    Text(i.title).font(.subheadline.weight(.medium)).foregroundStyle(Theme.text).lineLimit(2).multilineTextAlignment(.leading)
                    (Text(bot?.name ?? (i.author == "bot" ? "Bot" : "You")).foregroundColor(bot.map { Color(mateOf: $0) } ?? Theme.text2).fontWeight(.medium)
                     + Text(" · \(c.singular)\(i.updatedAt.map { " · " + Fmt.relative(ms: $0) } ?? "")").foregroundColor(Theme.text3))
                        .font(.caption).lineLimit(1)
                }
                .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 12).frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(i.title), \(c.singular) by \(bot?.name ?? "you")")
        return Group {
            if i.open?.type == "file", let o = i.open { tile.fileActions(id: o.id, name: i.title, agentId: i.agentId) { Task { await load() } } } else { tile }
        }
    }

    private func open(_ i: BoathouseKit.LibraryItem) {
        if let o = i.open {
            let agentId = i.agentId
            switch o.type {
            case "doc": state.path.append(.viewer(ViewerItem(kind: .document(o.id), title: i.title, agentId: agentId)))
            case "canvas": state.path.append(.viewer(ViewerItem(kind: .canvas(o.id), title: i.title, agentId: agentId)))
            case "ui": state.path.append(.viewer(ViewerItem(kind: .widget(o.id), title: i.title, agentId: agentId)))
            case "file": state.path.append(.viewer(ViewerItem(kind: .file(o.id), title: i.title, agentId: agentId)))
            default: state.show("Open this one on your Mac.")
            }
        } else if let e = i.external, let u = URL(string: e.url), u.scheme == "https" {
            UIApplication.shared.open(u)
        } else { state.show("Open this one on your Mac.") }
    }

    private func load() async {
        guard let api = state.api else { return }
        do {
            page = try await api.library(kind: nil, author: nil, agentId: agentId.isEmpty ? nil : agentId, q: query.isEmpty ? nil : query, limit: limit)
            error = nil
        } catch { self.error = Visibility.errorText(error.localizedDescription); if page == nil { page = LibraryPage(items: [], total: 0) } }
    }

    // MARK: upload (POST /api/attachments with the target Bot; the Library lists it under that Bot)

    @State private var after: (() -> Void)?

    /// Upload needs a Bot: the selected one, the only one, or ask when "All Bots" is showing.
    private func start(_ go: @escaping () -> Void) {
        if uploadTarget != nil { go() } else { after = go; askBot = true }
    }
    private func startAfterPick() { let a = after; after = nil; a?() }

    private static func copyOut(_ u: URL) -> URL? {
        let ok = u.startAccessingSecurityScopedResource()
        defer { if ok { u.stopAccessingSecurityScopedResource() } }
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + u.lastPathComponent)
        return (try? FileManager.default.copyItem(at: u, to: dest)) == nil ? nil : dest
    }

    private func uploadPicks(_ items: [PhotosPickerItem]) async {
        picks = []
        var urls: [URL] = []
        for it in items {
            guard let data = try? await it.loadTransferable(type: Data.self) else { continue }
            let ext = it.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("photo-\(UUID().uuidString.prefix(6)).\(ext)")
            if (try? data.write(to: url)) != nil { urls.append(url) }
        }
        await upload(urls)
    }

    private func upload(_ urls: [URL]) async {
        guard let api = state.api, let target = uploadTarget, !urls.isEmpty else { return }
        uploading = true; defer { uploading = false }
        var ok = 0
        for u in urls {
            defer { try? FileManager.default.removeItem(at: u) }
            let name = u.lastPathComponent
            let mime = UTType(filenameExtension: u.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            do { _ = try await api.uploadAttachment(agentId: target, fileURL: u, name: name, mime: mime); ok += 1 }
            catch { state.show(Visibility.surfaceError(error.localizedDescription)) }
        }
        if ok > 0 { state.show("Added \(ok) \(ok == 1 ? "file" : "files") to \(state.name(of: target))'s library."); await load() }
    }
}

/// A tile's preview from the server thumbnail route (file, canvas or doc); the type icon when there is none.
private struct LibraryArt: View {
    @Environment(AppState.self) private var state
    let item: BoathouseKit.LibraryItem
    let symbol: String
    @State private var image: UIImage?
    @State private var loading = true

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFill() }
            else if loading, item.open != nil { ProgressView().controlSize(.small) }
            else { Image(systemName: symbol).font(.title).foregroundStyle(Theme.text3) }
        }
        .task(id: "\(item.id)|\(item.open?.version ?? 0)") {
            guard let o = item.open, ["file", "canvas", "doc"].contains(o.type) else { loading = false; return }
            image = await ThumbnailCache.shared.image(thumb: o.type, id: o.id, version: o.version, api: state.api, side: 360)
            loading = false
        }
        .accessibilityHidden(true)
    }
}
