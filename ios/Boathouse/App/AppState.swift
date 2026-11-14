import BoathouseKit
import Foundation
import Network
import Observation
import os
import UIKit
import UserNotifications

struct PendingFile: Identifiable, Equatable {
    var id = UUID()
    var name: String
    var mime: String
    var url: URL
}

struct ScreenRoute: Identifiable, Equatable { var id: String }
struct TalkRoute: Identifiable, Equatable { var id: String }

@MainActor
@Observable
final class AppState {
    enum Phase { case unpaired, ready }

    // MARK: state the views read
    var phase: Phase = .unpaired
    var creds: Credentials?
    private(set) var saved = SavedServers()
    var servers: [Credentials] { saved.servers }
    var showPairing = false
    var agents: [Agent] = []
    var crews = CrewsState()
    var crewFloors: [String: CrewFloor] = [:]
    var entries: [String: [Entry]] = [:]
    var activity: [String: String] = [:]
    var halted = false
    /// Global autonomy level ("careful" / "balanced" / "high"); a chat without its own step shows this one.
    var autonomy = "high"
    /// GET /api/approvals: the source for the "needs your OK" pill, the Bot-row mark and the app icon badge.
    var pendingList: [PendingApproval] = []
    var approvalBadge: Int { ApprovalBadge.count(pending: pendingList) }
    var approvalBotIds: Set<String> { ApprovalBadge.botIds(pendingList) }
    /// Latest `canvas` push (a file, doc or canvas got a new version); open viewers watch it.
    var canvasPush = CanvasPush()
    var unreadAgents: Set<String> = []
    /// Newest message text per Bot (home list preview line).
    var previews: [String: String] = [:]
    var banner: ConnectionBanner = .none
    var outbox: [OutboxItem] = []
    var toast: String?
    var locked = false { didSet { if oldValue && !locked { openPendingTalk() } } }
    var path: [NavDestination] = []
    /// iPad regular width: sidebar + detail. The detail stack's root is the empty state, so path.first is the open chat.
    var split = false
    var showNewBot = false
    /// Top-level selection from the sidebar or a shortcut: replaces the detail in split, pushes on the phone.
    func open(_ d: NavDestination) { if split { path = [d] } else { path.append(d) } }
    /// Bot ids in sidebar order (main, pinned, crew members, recent), for ⌘1–9 and ⌘[ ⌘].
    var orderedBotIds: [String] {
        let r = Rail.model(agents: agents, crewsState: crews, unread: [], nowMs: Date().timeIntervalSince1970 * 1000)
        var seen = Set<String>()
        let main = agents.first(where: { $0.isMain == true }).map(\.id)
        return (Array(main.map { [$0] } ?? []) + r.pinned + r.crews.flatMap(\.homeMembers) + r.recent).filter { seen.insert($0).inserted }
    }
    /// The Bot whose screen is open. A handoff push sets this.
    var screen: ScreenRoute?
    /// The coding-terminal panel (Claude Code sessions on the Mac) for this Bot.
    var terminals: ScreenRoute?
    /// Hands-free talk with this Bot. A Siri Shortcut or `boathouse://talk` sets it.
    var talk: TalkRoute?
    /// The call shrunk to its top pill; the full call screen is the default.
    var talkMinimized = false
    /// The newest `voice` summary (finished main-chat work) for an open call. `n` bumps so a repeat still fires.
    var voiceNote: (n: Int, agentId: String, text: String)?
    /// Open the screen already holding control (the handoff card's Take control).
    var takeScreen = false
    /// Set by a deep link; the chat scrolls to this entry once it is on screen.
    var focusEntry: String?
    /// Cellular uses the smaller, slower screen stream.
    var cellular = false
    private var pendingTalk = false
    private var pendingTalkAgent: String?
    var loadingOlder = Set<String>()

    var lockEnabled: Bool {
        get { UserDefaults.standard.object(forKey: "lockEnabled") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "lockEnabled") }
    }

    // MARK: plumbing
    private(set) var api: BoathouseAPI?
    #if DEBUG
    func debugUseServer(_ u: URL) { api = BoathouseAPI(baseURL: u, token: "debug") }
    #endif
    private let cache: Cache
    private let outboxStore: Outbox
    private var stream: EventStream?
    private var healthTask: Task<Void, Never>?
    private var saveTask: Task<Void, Never>?
    private var statusRefresh: Task<Void, Never>?
    private var dirty = Set<String>()
    private let monitor = NWPathMonitor()
    private var pathOK = true
    private var hostReachable: Bool?
    private var healthOK: Bool?
    private var unauthorized = false
    private var streamConnected = false
    private var maxSeq = 0

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Boathouse", isDirectory: true)
        cache = Cache(directory: base.appendingPathComponent("cache"))
        outboxStore = Outbox(directory: base.appendingPathComponent("outbox"))
        NotificationCenter.default.addObserver(forName: .boathouseTalk, object: nil, queue: .main) { [weak self] note in
            let id = note.userInfo?["agentId"] as? String
            MainActor.assumeIsolated { TalkIntent.pending = false }
            Task { @MainActor in self?.beginTalk(agentId: id) }
        }
        if TalkIntent.pending { TalkIntent.pending = false; pendingTalk = true }  // cold launch from the Action button
        saved = Keychain.load()
        if let c = saved.activeCreds {
            creds = c
            phase = .ready
            locked = lockEnabled
            api = BoathouseAPI(baseURL: c.url, token: c.token)
        }
    }

    // MARK: lifecycle

    func launch() {
        Notify.install(self)
        monitor.pathUpdateHandler = { [weak self] p in
            Task { @MainActor in
                guard let self else { return }
                let ok = p.status == .satisfied
                let was = self.pathOK
                self.pathOK = ok
                self.cellular = p.usesInterfaceType(.cellular)
                self.recomputeBanner()
                if ok && !was { self.foreground() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "boathouse.path"))
        if phase == .unpaired { showPairing = true }
        guard phase == .ready else { return }
        agents = cache.agents()
        if let c = cache.crews() { crews = c }
        for a in agents { let e = cache.entries(agentId: a.id); if !e.isEmpty { entries[a.id] = e; maxSeq = max(maxSeq, e.map(\.updatedSeq).max() ?? 0) } }
        sinceSnapshot = maxSeq
        Task { outbox = await outboxStore.items() }
        foreground()
    }

    func foreground() {
        guard let api, phase == .ready else { return }
        Task {
            // Validate the token first: a revoked phone gets a clear message instead of an empty app.
            let url = creds?.url
            if api.token.isEmpty { unauthorized = true }  // token was cleared as dead; nothing to validate
            else {
                do { let me = try await api.me(); unauthorized = false; healthOK = true; hostReachable = true; noteExpiry(me.expiresAt, for: url) }
                catch APIError.unauthorized { tokenDied(url) }
                catch { noteFailure(error) }
            }
            recomputeBanner()
            if !unauthorized { await refreshTokenIfDue(); await refresh(); startStream(); await replayOutbox(); openPendingTalk() }
        }
        startHealthLoop()
    }

    // MARK: device token lifetime

    private static let refreshAfter: TimeInterval = 24 * 3600
    private var refreshing = false

    /// Rotates the device token when it is over a day old. Older servers (404) keep the token; network errors retry next foreground.
    private func refreshTokenIfDue() async {
        guard !refreshing, let api, let c = creds, !c.token.isEmpty,
              Date().timeIntervalSince(c.lastRefreshed ?? .distantPast) > Self.refreshAfter else { return }
        refreshing = true; defer { refreshing = false }
        do {
            guard let r = try await api.refreshDevice() else { return }
            guard creds?.url == c.url else { return }  // switched server while waiting
            var n = c
            n.token = r.deviceToken; n.lastRefreshed = Date(); n.expiresAt = r.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) }
            var next = saved
            next.servers = next.servers.map { $0.url == c.url ? n : $0 }
            guard Keychain.save(next) else { return }  // keep the old token (still valid ~60s, then the next foreground 401s into re-pair)
            saved = next; creds = n
            stream?.stop(); stream = nil; streamConnected = false  // sockets captured the old token
            self.api = BoathouseAPI(baseURL: n.url, token: n.token)
            startStream()
        } catch APIError.unauthorized { tokenDied(c.url) }
        catch {}
    }

    private func noteExpiry(_ ms: Double?, for url: URL?) {
        guard let ms, let url, var c = saved.servers.first(where: { $0.url == url }) else { return }
        let d = Date(timeIntervalSince1970: ms / 1000)
        guard c.expiresAt != d else { return }
        c.expiresAt = d
        var next = saved
        next.servers = next.servers.map { $0.url == url ? c : $0 }
        if Keychain.save(next) { saved = next; if creds?.url == url { creds = c } }
    }

    /// The server said this token is dead: drop it from the Keychain but keep the URL, and show the existing "Pair again" banner.
    private func tokenDied(_ url: URL?) {
        unauthorized = true
        guard let url, creds?.url == url, var c = saved.servers.first(where: { $0.url == url }), !c.token.isEmpty else { return }
        c.token = ""; c.lastRefreshed = nil; c.expiresAt = nil
        var next = saved
        next.servers = next.servers.map { $0.url == url ? c : $0 }
        if Keychain.save(next) { saved = next; creds = c }
        stream?.stop(); stream = nil; streamConnected = false
    }

    func background() {
        stream?.stop(); stream = nil; streamConnected = false
        healthTask?.cancel(); healthTask = nil
        flushEntries(); flushSaves()
    }

    private func startStream() {
        guard let api, stream == nil else { return }
        let ordered = OrderedTasks()
        let s = EventStream(api: api, since: { [weak self] in self?.sinceSnapshot ?? 0 },
                            onEvent: { [weak self] e in
                                guard let f = Frame(e) else { return }
                                ordered.add { self?.handle(f) }
                            },
                            onState: { [weak self] st in Task { @MainActor in self?.streamState(st) } })
        stream = s
        s.start()
    }

    // The closure above runs off the main actor; keep a plain copy it can read.
    @ObservationIgnored nonisolated(unsafe) private var sinceSnapshot = 0

    private func streamState(_ s: EventStream.State) {
        switch s {
        case .connected: streamConnected = true; healthOK = true; hostReachable = true; unauthorized = false
            Task { await refresh(); await replayOutbox() }
        case .unauthorized: streamConnected = false; unauthorized = true
        case .connecting, .disconnected: streamConnected = false; if s == .disconnected { Task { await probe() } }
        }
        recomputeBanner()
    }

    private func startHealthLoop() {
        healthTask?.cancel()
        healthTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 10_000_000_000)
                guard let self else { return }
                if self.banner != .none || !self.streamConnected { await self.probe() }
            }
        }
    }

    /// GET /health: tells "host unreachable" (tailnet down) from "server down" (proxy answers with an error).
    func probe() async {
        guard let api else { return }
        do {
            try await api.health()
            let wasDown = healthOK == false
            healthOK = true; hostReachable = true
            recomputeBanner()
            if wasDown { foreground() }
        } catch { noteFailure(error); recomputeBanner() }
    }

    private func noteFailure(_ e: Error) {
        hostReachable = Connection.hostReachable(afterHealthFailure: e)
        healthOK = false
    }

    private func recomputeBanner() {
        banner = Connection.banner(pathOK: pathOK, hostReachable: hostReachable, healthOK: healthOK, unauthorized: unauthorized)
    }

    // MARK: pairing

    func pair(url: URL, code: String) async throws {
        let label = UIDevice.current.name
        let r = try await BoathouseAPI.pairComplete(baseURL: url, code: code.trimmingCharacters(in: .whitespacesAndNewlines), label: label)
        let c = Credentials(url: url, token: r.deviceToken, lastRefreshed: Date(), expiresAt: r.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) })
        var next = saved
        next.servers.removeAll { $0.url == url }
        next.servers.append(c)
        next.active = url
        guard Keychain.save(next) else { throw APIError.transport("Could not save the pairing to the Keychain.") }
        activate(c, next, keepData: creds?.url == url)
        showPairing = false
    }

    /// Makes `c` the active server (nil = none). Unless `keepData`, the previous server's cache and unsent messages are discarded.
    private func activate(_ c: Credentials?, _ list: SavedServers, keepData: Bool = false) {
        background()
        if !keepData {
            cache.clear()
            Task { for i in await outboxStore.items() { await outboxStore.remove(messageId: i.messageId) } }
            agents = []; crews = CrewsState(); crewFloors = [:]; entries = [:]; activity = [:]; outbox = []
            maxSeq = 0; sinceSnapshot = 0
            path = []
        }
        saved = list
        creds = c
        api = c.map { BoathouseAPI(baseURL: $0.url, token: $0.token) }
        unauthorized = false; healthOK = nil; hostReachable = nil
        recomputeBanner()
        if c == nil { phase = .unpaired; showPairing = true; return }
        phase = .ready
        locked = false
        launch()
    }

    func switchServer(to c: Credentials) {
        guard c.url != creds?.url else { return }
        var next = saved; next.active = c.url
        guard Keychain.save(next) else { toast = "Could not save to the Keychain."; return }
        activate(c, next)
    }

    /// Removes a server and its token from this phone, and asks the server to revoke it (best effort).
    func forget(_ c: Credentials) {
        Task { await BoathouseAPI(baseURL: c.url, token: c.token).forgetMe() }
        var next = saved
        next.servers.removeAll { $0.url == c.url }
        let wasActive = c.url == creds?.url
        let to = wasActive ? next.servers.first : creds
        next.active = to?.url
        Keychain.save(next)
        if wasActive { activate(to, next) } else { saved = next }
    }

    func unpair() { if let c = creds { forget(c) } }

    /// Moves the active server to a new address after checking this phone's token works there.
    func editServerURL(_ url: URL) async throws {
        guard let old = creds, url != old.url else { return }
        if saved.servers.contains(where: { $0.url == url }) { throw APIError.server(status: 409, message: "That server is already saved.") }
        do { _ = try await BoathouseAPI(baseURL: url, token: old.token).me() }
        catch APIError.unauthorized { throw APIError.server(status: 401, message: "That server does not know this phone. Pair with it instead.") }
        catch APIError.transport { throw APIError.transport("Can't reach that address. Is Tailscale on?") }
        var c = old; c.url = url
        var next = saved
        next.servers = next.servers.map { $0.url == old.url ? c : $0 }
        next.active = url
        guard Keychain.save(next) else { throw APIError.transport("Could not save to the Keychain.") }
        activate(c, next, keepData: true)
    }

    func handle(_ url: URL) {
        guard let link = DeepLink.parse(url) else { return }
        switch link {
        case .chat(let id, let entry): open(agentId: id, entry: entry)
        case .screen(let id):
            open(agentId: id)
            screen = ScreenRoute(id: id)
        case .talk(let id):
            beginTalk(agentId: id)
        case .mainChat:
            if let main = agents.first(where: { $0.isMain == true }) ?? agents.first { open(agentId: main.id) }
        case .pair(let u, let code):
            pendingPair = (u, code)
            showPairing = true
        }
    }
    /// A pairing QR/link received while unpaired; PairingView picks it up.
    var pendingPair: (URL, String)?

    func open(agentId: String, entry: String? = nil) {
        focusEntry = entry
        unreadAgents.remove(agentId)
        path = [.chat(agentId)]
    }

    /// Siri, the Action button and `boathouse://talk` land here. Waits for the Face ID unlock and for the Bot list; never opens the mic while locked.
    func beginTalk(agentId: String? = nil) {
        if let agentId { pendingTalkAgent = agentId }
        guard !locked else { pendingTalk = true; return }
        guard let id = pendingTalkAgent ?? agentId ?? agents.callTarget?.id else { pendingTalk = true; return }
        pendingTalk = false; pendingTalkAgent = nil
        open(agentId: id)
        talkMinimized = false
        talk = TalkRoute(id: id)
    }

    private func openPendingTalk() {
        guard pendingTalk else { return }
        beginTalk()
    }

    /// A stale request must not fire on a later open.
    func dropPendingTalk() { pendingTalk = false; pendingTalkAgent = nil }

    // MARK: data

    func refresh() async {
        guard let api else { return }
        do {
            async let a = api.agents()
            async let c = api.crews()
            async let s = api.settings()
            let (agents, crews, settings) = try await (a, c, s)
            self.agents = agents; self.crews = crews
            for a in agents where a.status == .idle { activity[a.id] = nil }
            halted = settings["halted"]?.boolValue ?? false
            autonomy = settings["autonomy"]?.stringValue ?? "high"
            Appearance.apply(server: settings) // theme/accent picked on the Mac or here
            cache.saveAgents(agents); cache.saveCrews(crews)
            Task { await refreshApprovals() }
            if let p = try? await api.agentPreviews() { previews = p }
            healthOK = true; hostReachable = true; unauthorized = false
        } catch APIError.unauthorized { unauthorized = true }
        catch { noteFailure(error) }
        recomputeBanner()
    }

    /// Re-read the pending approvals (also when an approval card changes, so resolving clears the count) and mirror the count on the app icon.
    func refreshApprovals() async {
        guard let api, let p = try? await api.pendingApprovals() else { return }
        pendingList = p
        let n = approvalBadge
        let c = UNUserNotificationCenter.current()
        // One prompt: badge, banners and sound (needs-you notifications), asked once, at the first pending approval.
        if n > 0, !UserDefaults.standard.bool(forKey: "badge-asked") {
            UserDefaults.standard.set(true, forKey: "badge-asked")
            _ = try? await c.requestAuthorization(options: [.badge, .alert, .sound])
        }
        try? await c.setBadgeCount(n)
    }

    func loadTranscript(_ id: String) async {
        if entries[id] == nil { entries[id] = cache.entries(agentId: id) }
        defer { transcriptLoads[id, default: 0] += 1 }
        #if DEBUG
        if let late = Fixtures.lateHistory(id, now: Date()) {
            try? await Task.sleep(for: .milliseconds(1200))
            merge(late, into: id)
            // A row above the newest grows later (an image or long markdown finishing), like a real chat.
            try? await Task.sleep(for: .milliseconds(1300))
            if let g = Fixtures.grown(id, now: Date()) { merge([g], into: id) }
            return
        }
        #endif
        guard let api else { return }
        do {
            let page = try await api.transcript(id, limit: 100)
            merge(page, into: id)
            dirty.insert(id); scheduleSave()
            transcriptErrors[id] = nil
        } catch APIError.unauthorized { unauthorized = true; recomputeBanner() }
        catch { transcriptErrors[id] = error.localizedDescription }
    }

    /// Per-chat message of the last failed transcript load (cleared on success); the chat shows it with Retry.
    var transcriptErrors: [String: String] = [:]

    /// Bumped each time a transcript load finishes, so an open chat can re-pin to the newest message.
    var transcriptLoads: [String: Int] = [:]

    func loadOlder(_ id: String) async {
        guard let api, !loadingOlder.contains(id), let first = entries[id]?.first?.seq else { return }
        loadingOlder.insert(id); defer { loadingOlder.remove(id) }
        if let page = try? await api.transcript(id, before: first, limit: 100) { merge(page, into: id) }
    }

    private func merge(_ new: [Entry], into id: String) {
        entries[id] = upsertEntries(entries[id] ?? [], new)
        bump(new)
    }

    private func bump(_ new: [Entry]) {
        let m = new.map(\.updatedSeq).max() ?? 0
        if m > maxSeq { maxSeq = m; sinceSnapshot = m }
    }

    /// An SSE event decoded off the main actor (the pump task), so the main actor only applies it.
    private enum Frame: Sendable {
        case entry(Entry), agent(Agent), activity(LiveSync.Activity), crews(CrewsState), crewfloor(CrewFloor), voice(VoiceSummary), canvas(CanvasPush), settings(JSONValue)

        init?(_ e: SSEEvent) {
            let d = Data(e.data.utf8), dec = JSONDecoder()
            switch e.event {
            case "entry": guard let v = try? dec.decode(Entry.self, from: d) else { return nil }; self = .entry(v)
            case "agent": guard let v = try? dec.decode(Agent.self, from: d) else { return nil }; self = .agent(v)
            case "activity": guard let v = try? dec.decode(LiveSync.Activity.self, from: d) else { return nil }; self = .activity(v)
            case "crews": guard let v = try? dec.decode(CrewsState.self, from: d) else { return nil }; self = .crews(v)
            case "crewfloor": guard let v = try? dec.decode(CrewFloor.self, from: d) else { return nil }; self = .crewfloor(v)
            case "voice": guard let v = try? dec.decode(VoiceSummary.self, from: d) else { return nil }; self = .voice(v)
            case "canvas": guard let v = try? dec.decode(CanvasPush.self, from: d) else { return nil }; self = .canvas(v)
            case "settings": guard let v = try? dec.decode(JSONValue.self, from: d) else { return nil }; self = .settings(v)
            default: return nil
            }
        }
    }

    private static let signposter = OSSignposter(subsystem: "app.boathouse", category: "perf")
    @ObservationIgnored private var pendingEntries: [Entry] = []
    @ObservationIgnored private var entryFlush: Task<Void, Never>?

    /// Streaming frames wait up to ~70 ms and land together (a token stream is ~15 invalidations/s, not hundreds);
    /// anything else flushes the queue first so order holds and finals show at once.
    private func queue(_ en: Entry) {
        pendingEntries.append(en)
        if case .assistantText(let m) = en.body, m.streaming == true {
            if entryFlush == nil {
                entryFlush = Task { [weak self] in
                    try? await Task.sleep(for: .milliseconds(70))
                    if !Task.isCancelled { self?.flushEntries() }
                }
            }
        } else { flushEntries() }
    }

    private func flushEntries() {
        entryFlush?.cancel(); entryFlush = nil
        guard !pendingEntries.isEmpty else { return }
        let batch = pendingEntries; pendingEntries = []
        let sp = Self.signposter.beginInterval("entry flush", "\(batch.count)")
        defer { Self.signposter.endInterval("entry flush", sp) }
        let haptic = batch.contains { en in ChatParity.wantsHaptic(en) && !(entries[en.agentId] ?? []).contains { $0.entryId == en.entryId } }
        for (id, list) in Dictionary(grouping: batch, by: \.agentId) { merge(list, into: id); dirty.insert(id) }
        for en in batch {
            var preview: String?
            switch en.body {
            case .approval(let a):
                Task { await refreshApprovals() }
                if a.status == .pending { Notify.approvalNeeded(a, botId: en.agentId, botName: name(of: en.agentId)) }
            case .taskEvent(let t) where t.event == "finished": Notify.finished(t, botId: en.agentId, botName: name(of: en.agentId))
            case .routineReport(let r) where r.done == true && r.name.localizedCaseInsensitiveContains("brief"): Notify.dailyBrief(r, botId: en.agentId, botName: name(of: en.agentId))
            case .widget(let w) where w.type == "core.notice" && w.state == "active":
                // A notice card (held send, reconnect, routine failure...) is a new message in that Bot's chat: unread until it is opened.
                if path.last != .chat(en.agentId) { unreadAgents.insert(en.agentId) }
            case .userMessage(let m) where !m.text.isEmpty: preview = String(m.text.prefix(400))
            case .assistantText(let m) where !(m.streaming == true ? NoReply.holdback(m.text) : NoReply.strip(m.text)).isEmpty && m.held != true:
                preview = String((m.streaming == true ? NoReply.holdback(m.text) : NoReply.strip(m.text)).prefix(400))
                if m.streaming != true, (agent(en.agentId)?.status ?? .idle) != .idle { scheduleStatusRefresh() }
            case .error where (agent(en.agentId)?.status ?? .idle) != .idle: scheduleStatusRefresh()
            default: break
            }
            if let preview, previews[en.agentId] != preview { previews[en.agentId] = preview }
        }
        if haptic { Haptics.nudge() }
        scheduleSave()
    }

    private func handle(_ f: Frame) {
        switch f {
        case .entry(let en): queue(en)
        case .agent(let a):
            if let i = agents.firstIndex(where: { $0.id == a.id }) { agents[i] = a } else { agents.append(a) }
            if a.status == .idle { activity[a.id] = nil }
            cache.saveAgents(agents)
        case .activity(let frame):
            let step = LiveSync.activity(frame.line)
            if step.idle {
                activity[frame.agentId] = nil
                if let i = agents.firstIndex(where: { $0.id == frame.agentId }) { agents[i].status = .idle }
            } else { activity[frame.agentId] = step.text }
        case .crews(let c): crews = c; cache.saveCrews(c)
        case .crewfloor(let f): crewFloors[f.crewId] = f
        case .voice(let v):
            if v.type == "summary", !v.text.isEmpty { voiceNote = ((voiceNote?.n ?? 0) + 1, v.agentId, v.text) }
        case .canvas(let c): canvasPush = CanvasPush(id: c.id, version: c.version, n: canvasPush.n + 1)
        case .settings(let s):
            halted = s["halted"]?.boolValue ?? false
            Appearance.apply(server: s) // theme/accent changed on the Mac or in the extension
        }
    }

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            if !Task.isCancelled { self?.flushSaves() }
        }
    }

    func flushSaves() {
        for id in dirty { cache.saveEntries(entries[id] ?? [], agentId: id) }
        dirty.removeAll()
    }

    // MARK: sending

    /// Online: upload documents, then sendPrompt. Offline or a dropped connection: the message goes to the outbox.
    func send(agentId: String, text: String, images: [ImageInput], files: [PendingFile], replyTo: String? = nil, mode: SendPromptRequest.Mode) async {
        let messageId = UUID().uuidString
        if let api, banner.canWrite {
            do {
                var ids: [String] = []
                for f in files { ids.append(try await api.uploadAttachment(agentId: agentId, fileURL: f.url, name: f.name, mime: f.mime).id) }
                try await api.sendPrompt(SendPromptRequest(agentId: agentId, messageId: messageId, text: text, images: images, attachments: ids, replyTo: replyTo, mode: mode))
                return
            } catch let e as APIError where !e.isTransient {
                if e == .unauthorized { unauthorized = true; recomputeBanner() }
                show(Visibility.surfaceError(e.localizedDescription))
                return
            } catch { /* fall through to the outbox */ }
        }
        await outboxStore.add(agentId: agentId, text: text, images: images, files: files.map { ($0.name, $0.mime, $0.url) }, messageId: messageId, replyTo: replyTo)
        outbox = await outboxStore.items()
    }

    func replayOutbox() async {
        guard let api else { return }
        _ = await outboxStore.replay(using: api)
        outbox = await outboxStore.items()
    }
    func retryOutbox(_ id: String) async { await outboxStore.retry(messageId: id); await replayOutbox() }
    func deleteOutbox(_ id: String) async { await outboxStore.remove(messageId: id); outbox = await outboxStore.items() }

    func interrupt(_ agentId: String, messageId: String? = nil) async {
        do { _ = try await api?.interrupt(agentId: agentId, messageId: messageId) } catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    func loadFloor(_ crewId: String) async {
        if let f = try? await api?.crewFloor(crewId) { crewFloors[crewId] = f }
    }

    /// Create a Bot or crew, refresh the lists, and open it. Returns an error message, or nil.
    func create(bot input: AgentPatch? = nil, crew: CrewCreate? = nil) async -> String? {
        do {
            var dest: NavDestination?
            if let input, let a = try await api?.createAgent(input) { dest = .chat(a.id) }
            if let crew, let c = try await api?.createCrew(crew) { dest = .crew(c.id) }
            await refresh()
            if let dest { path.append(dest) }
            return nil
        } catch { return Visibility.surfaceError(error.localizedDescription) }
    }

    // MARK: Bot row menu (same endpoints as the desktop sidebar menu)

    /// Run a row-menu action, then refresh the lists. Returns true on success.
    @discardableResult
    func rowAction(_ work: (BoathouseAPI) async throws -> String?) async -> Bool {
        guard let api else { return false }
        do { let msg = try await work(api); await refresh(); if let msg { show(msg) }; return true }
        catch { show(Visibility.surfaceError(error.localizedDescription)); return false }
    }

    func stopCrew(_ crewId: String) async {
        do { _ = try await api?.stopCrew(crewId); show("Crew stopped.") } catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    func stopAll() async {
        do { _ = try await api?.stopAll(); halted = true; show("Everything is stopped. Resume on your Mac.") } catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    func resolve(_ a: ApprovalBody, agentId: String, _ r: ApprovalResolution) async {
        guard let api, let h = a.actionHash else { return }
        do { try await api.resolveApproval(a.approvalId, r, actionHash: h); Haptics.nudge() }
        catch APIError.notFound { show("Already answered."); await loadTranscript(agentId) }
        catch APIError.server(409, _) { show("This card is out of date. Reopen it to see what will run."); await loadTranscript(agentId) }
        catch APIError.server(410, _) { show("This request expired; the action did not run."); await loadTranscript(agentId) }
        catch APIError.server(400, _) where r == .always { show("This can't be always allowed. Approve it once instead.") }
        catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    /// Approve or decline a pending approval from Home without opening its chat. False when it could not be answered here (no action hash, offline, out of date).
    func resolvePending(_ p: PendingApproval, _ r: ApprovalResolution) async -> Bool {
        guard let api, let h = p.actionHash else { open(agentId: p.botId); return false }
        do { try await api.resolveApproval(p.approvalId, r, actionHash: h); Haptics.nudge(); await refreshApprovals(); return true }
        catch APIError.notFound { show("Already answered."); await refreshApprovals() }
        catch APIError.server(409, _) { show("This card is out of date. Open the chat to see what will run."); await refreshApprovals() }
        catch APIError.server(410, _) { show("This request expired; the action did not run."); await refreshApprovals() }
        catch { show(Visibility.surfaceError(error.localizedDescription)) }
        return false
    }

    func makeRule(_ a: ApprovalBody, agentId: String) async {
        guard let api, let h = a.actionHash else { return }
        do { _ = try await api.makeRule(approvalId: a.approvalId, actionHash: h); show("Rule saved."); await loadTranscript(agentId) }
        catch APIError.notFound { show("Already answered."); await loadTranscript(agentId) }
        catch APIError.server(409, _) { show("This card is out of date. Reopen it to see what will run."); await loadTranscript(agentId) }
        catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    func show(_ message: String) {
        let message = Visibility.errorText(message)
        toast = message
        Task { try? await Task.sleep(nanoseconds: 3_000_000_000); if toast == message { toast = nil } }
    }

    // MARK: lookups

    func agent(_ id: String) -> Agent? { agents.first { $0.id == id } }
    /// Swap in an Agent the API just returned (the live "agent" frame does the same).
    func applyAgent(_ a: Agent) {
        if let i = agents.firstIndex(where: { $0.id == a.id }) { agents[i] = a } else { agents.append(a) }
        cache.saveAgents(agents)
    }
    func crew(_ id: String) -> Crew? { crews.crews.first { $0.id == id } }
    func name(of id: String) -> String { agent(id)?.name ?? crew(id)?.name ?? "Bot" }
    /// Shown entries only (simple mode).
    func shown(_ id: String) -> [Entry] { Visibility.feed(entries[id] ?? []) }

    /// A finished reply with no idle frame: ask the server, which is already idle.
    private func scheduleStatusRefresh() {
        statusRefresh?.cancel()
        statusRefresh = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            await self?.refresh()
        }
    }
    func pendingApprovals() -> Int {
        entries.values.reduce(0) { n, l in n + l.filter { if case .approval(let a) = $0.body { return a.status == .pending }; return false }.count }
    }
}
