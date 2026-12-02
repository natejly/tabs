import BoathouseKit
import SwiftUI

/// Delegate and watch work: coding sessions (on a chosen machine), crew missions, crews and background workers, with status and Stop.
/// Routes that refuse a limited phone token (403) say so in plain words; pair with an owner code for full control.
struct WorkView: View {
    @Environment(AppState.self) private var state
    /// The Bots whose coding terminals are listed on top (nil = every Bot).
    var terminalAgents: [String]?
    @State private var terminals: [(agent: String, t: CodingTerminal)] = []
    @State private var sessions: [CodeSessionRow] = []
    @State private var missions: [MissionRow] = []
    @State private var tasks: [TaskItem] = []
    @State private var codeNote: String?
    @State private var missionNote: String?
    @State private var newSession = false
    @State private var newMission = false
    @State private var quick = false

    private var running: [TaskItem] { tasks.filter { $0.status == "running" } }

    var body: some View {
        List {
            if !terminals.isEmpty {
                Section("Terminals") {
                    ForEach(terminals, id: \.t.id) { row in
                        NavigationLink(value: row.t) {
                            HStack(spacing: 10) {
                                Circle().fill(row.t.live ? Theme.ok : Theme.text3).frame(width: 8, height: 8)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.t.cli).font(.body.weight(.medium))
                                    Text([terminalAgents == nil || terminalAgents!.count > 1 ? state.name(of: row.agent) : nil, row.t.title].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                                }
                            }
                        }
                    }
                }
            }
            Section {
                Button { quick = true } label: { Label("Send a task to a Bot", systemImage: "paperplane") }
            }
            Section {
                Button { newSession = true } label: { Label("New coding session", systemImage: "chevron.left.forwardslash.chevron.right") }
                if let codeNote { Text(codeNote).font(.footnote).foregroundStyle(Theme.warn) }
                ForEach(sessions.prefix(30)) { s in
                    NavigationLink { CodeSessionView(id: s.id, onChange: { Task { await load() } }) } label: { SessionRow(s: s) }
                        .swipeActions { if s.isActive { Button("Stop", role: .destructive) { stop(s) } } }
                }
            } header: { Text("Coding sessions") }

            Section {
                Button { newMission = true } label: { Label("New mission", systemImage: "flag") }.disabled(state.crews.crews.isEmpty)
                if let missionNote { Text(missionNote).font(.footnote).foregroundStyle(Theme.text3) }
                ForEach(missions.filter(\.isOpen)) { m in MissionRowView(m: m, crew: state.crew(m.crewId)?.name) { await load() } }
            } header: { Text("Missions") } footer: { Text("A crew goal that runs over days. The lead drafts a plan; plan and review cards come to Needs you.") }

            if !state.crews.crews.isEmpty {
                Section("Crews") {
                    ForEach(state.crews.crews) { c in
                        HStack {
                            Button { state.open(.crew(c.id)) } label: { Text(c.name).foregroundStyle(Theme.text) }
                            Spacer()
                            Button("Stop", role: .destructive) { Task { await state.stopCrew(c.id) } }.buttonStyle(.bordered).disabled(!state.canWrite)
                        }
                    }
                }
            }

            Section("Background workers") {
                if running.isEmpty { Text("Nothing running.").font(.footnote).foregroundStyle(Theme.text3) }
                ForEach(running) { t in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.title).lineLimit(1)
                            Text(state.name(of: t.agentId)).font(.caption).foregroundStyle(Theme.text3)
                        }
                        Spacer()
                        Pill(text: t.kind == "cli" ? "Coding" : (t.kind ?? "Task").capitalized, tone: .info)
                        Button("Stop", role: .destructive) { Task { await state.attempt { _ = try await state.api?.cancelTask(t.id) }; await load() } }.buttonStyle(.bordered)
                    }
                }
            }
        }
        .parityChrome("Coding")
        .navigationDestination(for: CodingTerminal.self) { TerminalScreen(terminal: $0, source: state.api ?? PreviewTerminalSource()) }
        .refreshable { await load() }
        .task { while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(5)) } }
        .sheet(isPresented: $newSession) { NewCodeSessionSheet { Task { await load() } } }
        .sheet(isPresented: $newMission) { NewMissionSheet { Task { await load() } } }
        .sheet(isPresented: $quick) { QuickComposeSheet() }
    }

    private func load() async {
        guard let api = state.api else { return }
        do { sessions = try await api.codeSessions(); codeNote = nil } catch { codeNote = error is APIError && (error as? APIError) == .notFound(nil) ? nil : Visibility.errorText(error.localizedDescription) }
        do { missions = try await api.missions(); missionNote = nil }
        catch { missionNote = OwnerOnly.message(error, doing: "see missions") ?? ((error as? APIError).map { if case .notFound = $0 { return "Missions are not turned on for this server." }; return Visibility.errorText($0.localizedDescription) } ?? nil) }
        tasks = (try? await api.tasks()) ?? tasks
        let ids = terminalAgents ?? state.agents.filter { $0.kind == "bot" && $0.archived != true }.map(\.id)
        var rows: [(agent: String, t: CodingTerminal)] = []
        for id in ids { for t in (try? await api.terminals(agentId: id)) ?? [] { rows.append((id, t)) } }
        terminals = rows
    }

    private func stop(_ s: CodeSessionRow) {
        Task {
            do { try await state.api?.codeStop(s.id); await load() } catch { state.fail(error, doing: "stop coding sessions") }
        }
    }
}

private struct SessionRow: View {
    @Environment(AppState.self) private var state
    let s: CodeSessionRow
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(s.title).lineLimit(1).foregroundStyle(Theme.text)
                Spacer()
                Pill(text: s.stateLabel, tone: s.state == "failed" ? .bad : s.state == "waiting" ? .warn : s.isActive ? .ok : .plain)
            }
            let where_ = nameOr(s.machineLabel, state.machineName(s.machineId))
            Text([where_.isEmpty ? nil : "on " + where_, s.step].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
        }
    }
}

private struct MissionRowView: View {
    @Environment(AppState.self) private var state
    let m: MissionRow
    let crew: String?
    let reload: () async -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(m.title).lineLimit(1)
                Spacer()
                Pill(text: m.statusLabel, tone: m.status == "needs_you" || m.status == "review_plan" ? .warn : m.status == "running" ? .ok : .plain)
            }
            Text([crew, m.progress, m.spentUsd.map { String(format: "$%.2f", $0) }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.text3)
            if let n = m.need { Text(n.text).font(.footnote).foregroundStyle(Theme.text2) }
            HStack {
                if m.status == "planning" && (m.plan ?? []).isEmpty == false { act("Start", "start") }
                if m.canPause { act("Pause", "pause") }
                if m.canResume { act("Resume", "resume") }
                if m.status == "review_plan" || m.status == "needs_you" { Button("Open crew") { state.open(.crew(m.crewId)) }.buttonStyle(.bordered) }
                Spacer()
                act("Stop", "stop", destructive: true)
            }.font(.footnote)
        }
    }
    private func act(_ title: String, _ action: String, destructive: Bool = false) -> some View {
        Button(title, role: destructive ? .destructive : nil) {
            Task {
                do { try await state.api?.missionAction(m.id, action) } catch { state.fail(error, doing: "control missions") }
                await reload()
            }
        }.buttonStyle(.bordered).disabled(!state.canWrite)
    }
}

/// Watch one session and send follow-ups.
struct CodeSessionView: View {
    @Environment(AppState.self) private var state
    let id: String
    var onChange: () -> Void = {}
    @State private var row: CodeSessionRow?
    @State private var text = ""
    @State private var busy = false

    var body: some View {
        List {
            if let s = row {
                Section {
                    LabeledContent("Status", value: s.stateLabel)
                    let w = nameOr(s.machineLabel, state.machineName(s.machineId))
                    if !w.isEmpty { LabeledContent("Running on", value: w) }
                    if let b = s.branch { LabeledContent("Branch", value: b) }
                    if let step = s.step { Text(step).font(.footnote).foregroundStyle(Theme.text2) }
                    Button { state.terminals = ScreenRoute(id: s.agentId) } label: { Label("Open terminal", systemImage: "terminal") }
                }
                Section("Follow-up") {
                    TextField(s.canSend ? "Tell it what to do next" : "Session is not running", text: $text, axis: .vertical).lineLimit(1...5)
                    Button("Send") { send() }.disabled(busy || !s.canSend || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !state.canWrite)
                }
                if s.isActive {
                    Section {
                        Button("Interrupt (keep session)") { run { try await $0.codeInterrupt(id) } }
                        Button("Stop session", role: .destructive) { run { try await $0.codeStop(id) } }
                    }
                }
            } else { ProgressView().frame(maxWidth: .infinity) }
        }
        .parityChrome(row?.title ?? "Session")
        .task { while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(4)) } }
    }

    private func load() async { if let l = try? await state.api?.codeSessions() { row = l.first { $0.id == id } } }

    private func send() {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true
        Task {
            defer { busy = false }
            do { try await state.api?.codeSend(id, text: t); text = ""; Haptics.nudge(); await load() } catch { state.fail(error, doing: "message coding sessions") }
        }
    }

    private func run(_ f: @escaping (BoathouseAPI) async throws -> Void) {
        Task {
            do { if let api = state.api { try await f(api) }; await load(); onChange() } catch { state.fail(error, doing: "control coding sessions") }
        }
    }
}

/// Start a Claude Code session: Run on (machines by name, offline disabled), folder, prompt.
struct NewCodeSessionSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    var started: () -> Void = {}
    @State private var machines: [CodeMachine] = []
    @State private var machineId: String?
    @State private var repos: [CodeRepoRow] = []
    @State private var repoId: String?
    @State private var engines: [CodeEngineRow] = []
    @State private var engine = "claude-code"
    @State private var prompt = ""
    @State private var note: String?
    @State private var busy = false
    @State private var browsing = false

    private var machine: CodeMachine? { machines.first { $0.id == machineId } }
    private var mine: [CodeRepoRow] {
        guard let m = machine else { return [] }
        return repos.filter { $0.machineId == m.id || (m.server == true && ($0.machineId == nil || $0.machineId == "local")) }
    }
    private var ready: [CodeEngineRow] { engines.filter(\.ready) }

    var body: some View {
        NavigationStack {
            Form {
                if let note { Section { Text(note).foregroundStyle(Theme.warn) } }
                Section("Run on") {
                    ForEach(machines) { m in
                        Button { machineId = m.id; repoId = nil; Task { await loadEngines() } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.label).foregroundStyle(m.selectable ? Theme.text : Theme.text3)
                                    Text(m.subtitle).font(.caption).foregroundStyle(m.selectable ? Theme.ok : Theme.text3)
                                }
                                Spacer()
                                if machineId == m.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                            }
                        }.disabled(!m.selectable)
                    }
                }
                Section("Folder") {
                    ForEach(mine) { r in
                        Button { repoId = r.id } label: {
                            HStack { VStack(alignment: .leading) { Text(r.label).foregroundStyle(Theme.text); Text(r.path).font(.caption).foregroundStyle(Theme.text3).lineLimit(1) }; Spacer(); if repoId == r.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) } }
                        }
                    }
                    Button { browsing = true } label: { Label("Browse folders on \(machine?.label ?? "machine")…", systemImage: "folder") }.disabled(machine == nil)
                }
                if ready.count > 1 {
                    Section("Agent") { Picker("Agent", selection: $engine) { ForEach(ready) { Text($0.label).tag($0.id) } } }
                } else if let e = engines.first(where: { !$0.ready }), ready.isEmpty { Section { Text(e.hint ?? "\(e.label) is not ready on this machine.").foregroundStyle(Theme.warn) } }
                Section("Task") { TextEditor(text: $prompt).frame(minHeight: 120) }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("New coding session").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Start") { start() }.disabled(busy || repoId == nil || machineId == nil || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !state.canWrite)
                }
            }
            .sheet(isPresented: $browsing) { FolderBrowser(machineId: machineId) { path in Task { await add(path) } } }
            .task { await load() }
        }
    }

    private func load() async {
        guard let api = state.api else { return }
        do {
            let r = try await api.codeMachines()
            machines = r.machines; machineId = r.initialChoice
            repos = (try? await api.codeRepos()) ?? []
            await loadEngines()
        } catch { note = OwnerOnly.text(error, doing: "start coding sessions") }
    }

    private func loadEngines() async {
        engines = (try? await state.api?.codeEngines(machineId: machineId)) ?? []
        if !ready.contains(where: { $0.id == engine }), let f = ready.first { engine = f.id }
    }

    private func add(_ path: String) async {
        do { let id = try await state.api?.codeAddRepo(path: path, machineId: machine?.server == true ? nil : machineId); repos = (try? await state.api?.codeRepos()) ?? repos; repoId = id }
        catch { note = OwnerOnly.text(error, doing: "add folders") }
    }

    private func start() {
        guard let repoId, let machineId else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                _ = try await state.api?.codeStart(CodeStartReq(repoId: repoId, machineId: machineId, engine: engine, prompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines)))
                started(); state.show("Session started on \(machine?.label ?? "the machine")."); dismiss()
            } catch { note = OwnerOnly.text(error, doing: "start coding sessions") }
        }
    }
}

/// One folder of a machine at a time; "Use this folder" approves it as a repo.
struct FolderBrowser: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let machineId: String?
    let pick: (String) -> Void
    @State private var res: CodeBrowseRes?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let error { Text(error).foregroundStyle(Theme.warn) }
                if let r = res {
                    Section { Text(r.path).font(.footnote).foregroundStyle(Theme.text3) }
                    if let p = r.parent { Button { Task { await open(p) } } label: { Label("Up", systemImage: "arrow.up") } }
                    ForEach(r.dirs) { d in
                        Button { Task { await open(r.path.hasSuffix("/") ? r.path + d.name : r.path + "/" + d.name) } } label: {
                            Label(d.name, systemImage: d.repo ? "externaldrive.badge.checkmark" : "folder").foregroundStyle(Theme.text)
                        }
                    }
                } else if error == nil { ProgressView() }
            }
            .navigationTitle("Choose a folder").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Use this folder") { if let r = res { pick(r.path); dismiss() } }.disabled(res == nil) }
            }
            .safeAreaInset(edge: .bottom) { if let r = res, !r.repo { Text("Not a git folder: works in place, no branches or pull requests").font(.caption).foregroundStyle(Theme.text3).padding(8) } }
            .task { await open(nil) }
        }
    }

    private func open(_ path: String?) async {
        do { res = try await state.api?.codeBrowse(machineId: machineId, path: path); error = nil }
        catch { self.error = OwnerOnly.text(error, doing: "browse folders") }
    }
}

struct NewMissionSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    var created: () -> Void = {}
    @State private var crewId = ""
    @State private var goal = ""
    @State private var doneWhen = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Crew") { Picker("Crew", selection: $crewId) { ForEach(state.crews.crews) { Text($0.name).tag($0.id) } } }
                Section("Goal") { TextEditor(text: $goal).frame(minHeight: 90) }
                Section("Done when") { TextField("The evidence that ends it", text: $doneWhen, axis: .vertical).lineLimit(1...4) }
                if let error { Section { Text(error).foregroundStyle(Theme.warn) } }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("New mission").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        busy = true
                        Task {
                            defer { busy = false }
                            do { _ = try await state.api?.createMission(MissionCreate(crewId: crewId, goal: goal.trimmingCharacters(in: .whitespacesAndNewlines), doneWhen: doneWhen.trimmingCharacters(in: .whitespacesAndNewlines))); created(); dismiss() }
                            catch { self.error = OwnerOnly.text(error, doing: "create missions") }
                        }
                    }.disabled(busy || crewId.isEmpty || goal.trimmingCharacters(in: .whitespaces).isEmpty || doneWhen.trimmingCharacters(in: .whitespaces).isEmpty || !state.canWrite)
                }
            }
            .onAppear { if crewId.isEmpty { crewId = state.crews.crews.first?.id ?? "" } }
        }
    }
}
