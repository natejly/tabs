import BoathouseKit
import SwiftUI

/// Pull requests on the phone (P05c): the list (to review, mine, others) with a state filter, and one pull request with its checks, timeline and diff.
/// Read-only; "Work on PR" opens a coding session on the PR's branch. Needs "Let a paired phone review code" on the Mac.
struct PullRequestsView: View {
    @Environment(AppState.self) private var state
    @State private var lists: PrLists?
    @State private var filter = "open"
    @State private var note: String?
    @State private var loading = true

    private static let cacheKey = "prLists.cache"

    var body: some View {
        List {
            Section { Picker("Show", selection: $filter) { Text("Open").tag("open"); Text("Merged").tag("merged"); Text("Closed").tag("closed"); Text("All").tag("all") }.pickerStyle(.segmented) }
            if let note { Section { Text(note).font(.footnote).foregroundStyle(Theme.warn) } }
            if let l = lists {
                group("Needs your review", l.review)
                group("Yours", l.authored)
                group("Others", l.others)
                if l.all.isEmpty && !loading { Section { Text("No pull requests.").foregroundStyle(Theme.text3) } }
            } else if loading { Section { ProgressView() } }
        }
        .navigationTitle("Pull requests").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task(id: filter) { await load() }
    }

    @ViewBuilder private func group(_ title: String, _ rows: [PrRow]) -> some View {
        if !rows.isEmpty {
            Section(title) { ForEach(rows) { r in
                if r.host == nil { NavigationLink { PullRequestView(row: r) } label: { PrRowView(row: r) } } else { PrRowView(row: r) }
            } }
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        loading = true; defer { loading = false }
        do { lists = try await api.prLists(state: filter); note = nil; if filter == "open", let d = try? JSONEncoder().encode(lists) { UserDefaults.standard.set(d, forKey: Self.cacheKey) } }
        catch {
            // Offline or refused: the last open list, if there is one.
            if lists == nil, filter == "open", let d = UserDefaults.standard.data(forKey: Self.cacheKey), let c = try? JSONDecoder().decode(PrLists.self, from: d) { lists = c; note = "Offline. Showing the last list. \(error.localizedDescription)" }
            else { note = Visibility.errorText(error.localizedDescription) }
        }
    }
}

struct PrRowView: View {
    let row: PrRow
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(row.title).font(.body.weight(.medium)).lineLimit(2)
            HStack(spacing: 6) {
                Text("\(row.short) · \(row.author)").font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                Spacer()
                Pill(text: row.stateLabel, tone: row.state == "merged" ? .info : row.state == "closed" ? .bad : row.draft ? .plain : .ok)
                if row.checks != "none" { Pill(text: row.checks, tone: row.checks == "passed" ? .ok : row.checks == "failed" ? .bad : .warn) }
            }
            Text("+\(row.additions) −\(row.deletions)").font(.caption2.monospaced()).foregroundStyle(Theme.text3)
        }
    }
}

struct PullRequestView: View {
    @Environment(AppState.self) private var state
    let row: PrRow
    @State private var detail: PrDetail?
    @State private var files: [CodeDiffFile] = []
    @State private var note: String?
    @State private var noComments: [InlineComment] = []
    @State private var working = false

    var body: some View {
        List {
            if let note { Section { Text(note).font(.footnote).foregroundStyle(Theme.warn) } }
            LimitedNote()
            Section {
                Text(detail?.title ?? row.title).font(.headline)
                Text("\(row.short) · \(row.author)").font(.caption).foregroundStyle(Theme.text3)
                if let d = detail { Text("\(d.head) → \(d.base)").font(.caption.monospaced()).foregroundStyle(Theme.text3) }
                if row.state == "open" { Button { working = true } label: { Label("Work on PR", systemImage: "chevron.left.forwardslash.chevron.right") }.disabled(!state.canWrite).needsFullControl(state.limited) }
            }
            if let d = detail {
                if !d.body.isEmpty { Section("Description") { Text(d.body).font(.footnote).textSelection(.enabled) } }
                if !d.checkRuns.isEmpty {
                    Section("Checks") { ForEach(d.checkRuns) { c in HStack { Text(c.name).font(.footnote).lineLimit(1); Spacer(); Pill(text: c.state.lowercased(), tone: c.state.lowercased().contains("success") || c.state.lowercased() == "passed" ? .ok : c.state.lowercased().contains("fail") ? .bad : .warn) } } }
                }
                if !d.timeline.isEmpty {
                    Section("Timeline") { ForEach(d.timeline.suffix(30)) { t in VStack(alignment: .leading, spacing: 2) { Text("\(t.who) · \(t.kind)").font(.caption).foregroundStyle(Theme.text3); Text(t.text).font(.footnote).lineLimit(6) } } }
                }
            }
            Section("\(files.count) changed") {
                ForEach(files) { f in
                    NavigationLink { PatchView(file: f, comments: $noComments, readOnly: true) } label: {
                        HStack {
                            Text(f.status).font(.caption.monospaced().weight(.bold)).foregroundStyle(f.status == "D" ? Theme.bad : f.status == "M" ? Theme.warn : Theme.ok).frame(width: 18)
                            Text(f.path).font(.footnote.monospaced()).lineLimit(1).truncationMode(.head)
                        }
                    }
                }
            }
        }
        .navigationTitle("PR #\(row.number)").navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $working) { WorkOnPrSheet(pr: row) }
        .task {
            guard let api = state.api else { return }
            do { detail = try await api.prDetail(url: row.url) } catch { note = Visibility.errorText(error.localizedDescription) }
            do { files = try await api.prDiff(url: row.url) } catch { note = note ?? Visibility.errorText(error.localizedDescription) }
        }
    }
}

/// Start a coding session on the PR's branch: pick the folder (the approved repos that match) and go.
struct WorkOnPrSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let pr: PrRow
    @State private var repos: [CodeRepoRow] = []
    @State private var machineId: String?
    @State private var repoId: String?
    @State private var note: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                if let note { Section { Text(note).foregroundStyle(Theme.warn) } }
                Section("Folder") {
                    ForEach(repos) { r in
                        Button { repoId = r.id } label: { HStack { VStack(alignment: .leading) { Text(r.label).foregroundStyle(Theme.text); Text(r.path).font(.caption).foregroundStyle(Theme.text3).lineLimit(1) }; Spacer(); if repoId == r.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) } } }
                    }
                    if repos.isEmpty { Text("No approved folder matches \(pr.repo). Add it from New coding session first.").font(.footnote).foregroundStyle(Theme.text3) }
                }
            }
            .navigationTitle("Work on \(pr.short)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Start") { start() }.disabled(busy || repoId == nil) }
            }
            .task {
                guard let api = state.api else { return }
                do {
                    let m = try await api.codeMachines(); machineId = m.machines.first { $0.server == true }?.id ?? m.initialChoice
                    repos = PullRequests.repos(for: pr, in: (try? await api.codeRepos()) ?? [])
                    repoId = repos.first?.id
                } catch { note = OwnerOnly.text(error, doing: "start coding sessions") }
            }
        }
    }
    private func start() {
        guard let repoId else { return }
        busy = true
        Task {
            defer { busy = false }
            do { _ = try await state.api?.prStart(PrStartReq(repoId: repoId, machineId: machineId, engine: "claude-code", prompt: PullRequests.workPrompt(pr), pr: pr.url)); state.show("Session started on \(pr.short)."); dismiss() }
            catch { note = OwnerOnly.text(error, doing: "start coding sessions") }
        }
    }
}
