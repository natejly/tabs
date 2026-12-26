import BoathouseKit
import SwiftUI

/// Review what a coding session changed (P05b): a scope picker (everything, one commit, one turn), the file list, a patch per file,
/// and inline comments that go back to the session as one message. Read-only: the Mac keeps the working folder.
struct CodeReviewView: View {
    @Environment(AppState.self) private var state
    let id: String
    var canSend: Bool
    @State private var scope: DiffScope = .session
    @State private var commits: [CodeCommit] = []
    @State private var turns: [CodeTurn] = []
    @State private var files: [CodeDiffFile] = []
    @State private var base: String?
    @State private var note: String?
    @State private var loading = true
    @State private var comments: [InlineComment] = []
    @State private var sent = false
    @State private var guide: CodeGuideNarrative?
    @State private var writing = false
    @State private var guideNote: String?

    var body: some View {
        List {
            Section {
                Picker("Show", selection: $scope) {
                    Text("All changes").tag(DiffScope.session)
                    ForEach(commits) { c in Text("\(c.sha.prefix(7)) \(c.subject)").tag(DiffScope.commit(c.sha)) }
                    ForEach(turns.reversed()) { t in Text("Turn \(t.turn)").tag(DiffScope.turn(t.turn)) }
                }
            } footer: { if let base { Text("Against \(base)") } }
            if let note { Section { Text(note).font(.footnote).foregroundStyle(Theme.text3) } }
            Section {
                if let g = guide {
                    Text(g.summary).font(.footnote)
                    ForEach(Array(g.order.enumerated()), id: \.offset) { i, p in Text("\(i + 1). \(p)").font(.caption.monospaced()).lineLimit(1).truncationMode(.head) }
                    ForEach(g.checks, id: \.self) { Label($0, systemImage: "checkmark.circle").font(.footnote) }
                }
                Button { writeGuide() } label: { Label(writing ? "Writing…" : guide == nil ? "Write guide" : "Write again", systemImage: "list.bullet.rectangle") }.disabled(writing || !state.canWrite)
                if let guideNote { Text(guideNote).font(.footnote).foregroundStyle(Theme.warn) }
            } header: { Text("Review guide") } footer: { Text("Asks a model on your Mac to read the changes and say where to look first. It uses your usage. Needs \"Let a paired phone review code\" on the Mac.") }
            Section(loading ? "Loading" : "\(files.count) changed") {
                ForEach(files) { f in
                    NavigationLink { PatchView(file: f, comments: $comments) } label: {
                        HStack {
                            Text(f.status).font(.caption.monospaced().weight(.bold)).foregroundStyle(f.status == "D" ? Theme.bad : f.status == "M" ? Theme.warn : Theme.ok).frame(minWidth: 18)
                            Text(f.path).font(.footnote.monospaced()).lineLimit(1).truncationMode(.head)
                            Spacer()
                            let n = comments.filter { $0.path == f.path }.count
                            if n > 0 { Pill(text: "\(n)", tone: .info) }
                        }
                    }
                }
            }
            if !comments.isEmpty {
                Section {
                    ForEach(comments) { c in VStack(alignment: .leading, spacing: 2) { Text("\(c.path):\(c.line.newLine.map(String.init) ?? "-")").font(.caption.monospaced()).foregroundStyle(Theme.text3); Text(c.text) } }
                        .onDelete { comments.remove(atOffsets: $0) }
                    Button { send() } label: { Label(sent ? "Sent" : "Send \(comments.count) to the session", systemImage: "paperplane") }.disabled(!canSend || !state.canWrite || sent)
                } header: { Text("Comments") } footer: { if !canSend { Text("The session is not running, so it cannot take comments.") } }
            }
        }
        .navigationTitle("Review").navigationBarTitleDisplayMode(.inline)
        .task { await loadScopes(); guide = try? await state.api?.codeGuide(id) }
        .task(id: scope) { await loadDiff() }
    }

    private func loadScopes() async {
        guard let api = state.api else { return }
        commits = (try? await api.codeCommits(id)) ?? []
        turns = (try? await api.codeTurns(id).turns) ?? []
    }
    private func loadDiff() async {
        guard let api = state.api else { return }
        loading = true; defer { loading = false }
        do { let r = try await api.codeDiff(id, scope: scope); files = r.files; base = r.base; note = r.files.isEmpty ? "No changes." : nil }
        catch { files = []; note = "\(error.localizedDescription)" }
    }
    private func writeGuide() {
        writing = true; guideNote = nil
        Task {
            defer { writing = false }
            do { guide = try await state.api?.codeWriteGuide(id) } catch { guideNote = "\(error.localizedDescription)" }
        }
    }
    private func send() {
        Task {
            do { _ = try await state.api?.codeSendQueued(id, text: CodeReview.message(comments)); comments = []; sent = true; Haptics.nudge() } catch { state.fail(error, doing: "message coding sessions") }
        }
    }
}

/// One file's patch. Tap a line to comment on it.
struct PatchView: View {
    let file: CodeDiffFile
    @Binding var comments: [InlineComment]
    /// A pull request's diff is read only: no comment sheet.
    var readOnly = false
    @State private var picked: PatchLine?
    @State private var draft = ""

    var body: some View {
        let lines = CodeReview.parse(file.patch ?? "")
        ScrollView([.vertical, .horizontal]) {
            LazyVStack(alignment: .leading, spacing: 0) {
                if file.binary == true { Text("Binary file").foregroundStyle(Theme.text3).padding() }
                else if let e = file.error { Text(e).foregroundStyle(Theme.warn).padding() }
                else if lines.isEmpty { Text("No patch.").foregroundStyle(Theme.text3).padding() }
                ForEach(lines) { l in
                    Text(l.text.isEmpty ? " " : l.text).font(.system(.caption, design: .monospaced)).foregroundStyle(color(l)).lineLimit(1)
                        .padding(.horizontal, 8).padding(.vertical, 1).frame(maxWidth: .infinity, alignment: .leading).background(tint(l))
                        .overlay(alignment: .trailing) { if comments.contains(where: { $0.path == file.path && $0.line.id == l.id }) { Image(systemName: "text.bubble.fill").foregroundStyle(Theme.accent).padding(.trailing, 4) } }
                        .contentShape(Rectangle()).onTapGesture { if l.commentable && !readOnly { draft = ""; picked = l } }
                }
            }.fixedSize(horizontal: true, vertical: false)
        }
        .background(Theme.bg).navigationTitle(file.path.split(separator: "/").last.map(String.init) ?? file.path).navigationBarTitleDisplayMode(.inline)
        .alert("Comment", isPresented: Binding(get: { picked != nil }, set: { if !$0 { picked = nil } })) {
            TextField("What should change?", text: $draft)
            Button("Add") { if let l = picked, !draft.trimmingCharacters(in: .whitespaces).isEmpty { comments.append(InlineComment(path: file.path, line: l, text: draft)) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text(picked.map { String($0.text.prefix(80)) } ?? "") }
    }
    private func color(_ l: PatchLine) -> Color { l.kind == .hunk ? Theme.info : l.kind == .header ? Theme.text3 : Theme.text }
    private func tint(_ l: PatchLine) -> Color { l.kind == .add ? Theme.ok.opacity(0.15) : l.kind == .del ? Theme.bad.opacity(0.15) : .clear }
}

/// Browse the session's working folder and read a file (read-only).
struct CodeFilesView: View {
    @Environment(AppState.self) private var state
    let id: String
    var path = ""
    @State private var entries: [CodeFileEntry] = []
    @State private var note: String?

    var body: some View {
        List {
            if let note { Text(note).font(.footnote).foregroundStyle(Theme.text3) }
            ForEach(entries) { e in
                if e.isDir { NavigationLink { CodeFilesView(id: id, path: e.path) } label: { Label(e.name, systemImage: "folder") } }
                else if e.blocked == true { Label(e.name, systemImage: "lock").foregroundStyle(Theme.text3) }
                else { NavigationLink { CodeFileView(id: id, path: e.path) } label: { Label(e.name, systemImage: "doc.text") } }
            }
        }
        .navigationTitle(path.isEmpty ? "Files" : (path.split(separator: "/").last.map(String.init) ?? path)).navigationBarTitleDisplayMode(.inline)
        .task { do { let r = try await state.api?.codeDir(id, path: path); entries = r?.entries ?? []; note = r?.truncated == true ? "Only the first entries are shown." : nil } catch { note = "\(error.localizedDescription)" } }
    }
}

struct CodeFileView: View {
    @Environment(AppState.self) private var state
    let id: String
    let path: String
    @State private var file: CodeFilePreview?
    @State private var note: String?

    var body: some View {
        ScrollView([.vertical, .horizontal]) {
            if let f = file {
                if f.binary { Text("Binary file, \(f.size) bytes").foregroundStyle(Theme.text3).padding() }
                else { Text(f.text + (f.truncated ? "\n... cut" : "")).font(.system(.caption, design: .monospaced)).textSelection(.enabled).padding(8) }
            } else if let note { Text(note).foregroundStyle(Theme.warn).padding() }
        }
        .navigationTitle(path.split(separator: "/").last.map(String.init) ?? path).navigationBarTitleDisplayMode(.inline)
        .task { do { file = try await state.api?.codeFile(id, path: path) } catch { note = "\(error.localizedDescription)" } }
    }
}
