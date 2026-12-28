import TabsKit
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
    /// Settings.messageBubbles: the texting UI (Bot replies as bubbles, owner bubbles tinted). On unless the setting says off.
    var bubbles = true
    /// Global autonomy level ("careful" / "balanced" / "high"); a chat without its own step shows this one.
    var autonomy = "high"
    /// GET /api/approvals: the source for the "needs your OK" pill, the Bot-row mark and the app icon badge.
    var pendingList: [PendingApproval] = []
    /// Today's spend, for the widgets (refreshed with the Bots).
    var todaySpend: Double?
    /// Agent-made Home Screen widgets, mirrored from the server (empty while that plugin is off).
    var homeWidgets: [HomeWidget] = []
    /// Claude and Codex plan limits for the usage widget (`GET /api/usage/limits`).
    var planUsage: [PlanUsage] = []
    var approvalBadge: Int { ApprovalBadge.count(pending: pendingList) }
    var approvalBotIds: Set<String> { ApprovalBadge.botIds(pendingList) }
    /// Latest `canvas` push (a file, doc or canvas got a new version); open viewers watch it.
    var canvasPush = CanvasPush()
    var unreadAgents: Set<String> = []
    /// Newest message text per Bot (home list preview line).
    var previews: [String: String] = [:]
    var banner: ConnectionBanner = .none
    /// When the next health check runs after a failure (drives "Retrying in Ns").
    var retryAt: Date?
    /// This phone's token acts as the owner (paired with `pnpm pair --owner --phone`); false = limited device (some routes refuse).
    var isOwner = false
    /// The server said this token is a limited device's: controls it always refuses are not offered. False until it has answered.
    var limited = false
    /// GET /api/instance of the active backend, and the paired devices/computers, for machine names.
    var instance: InstanceInfo?
    var devices: [Device] = []
    /// nil = not probed yet; false = the last check failed.
    var backendOK: Bool? { healthOK }
    var serverName: String { creds?.displayName ?? "" }
    /// Initials on the Home avatar: the name set in Settings, else this phone's pairing label ("Nate's iPhone" gives "N").
    var ownerInitials: String {
        let name = UserDefaults.standard.string(forKey: "owner-name") ?? ""
        let words = (name.isEmpty ? (myLabel ?? "") : name).split(whereSeparator: { !$0.isLetter }).map(String.init).filter { !["iphone", "ipad", "s", "my"].contains($0.lowercased()) }
        let i = words.prefix(2).compactMap { $0.first.map { String($0).uppercased() } }.joined()
        return i.isEmpty ? "•" : i
    }
    var myLabel: String?
    /// Which Bot's composer to focus when its chat opens (a Home row tap), so the owner can type at once.
    var composerFocus: String?
    /// Home row tap: open the Bot's chat. A Bot that is waiting on the owner lands on its approval card; any other opens at the newest message with the composer ready.
    func openFromHome(agentId: String) {
        if let p = pendingList.first(where: { $0.botId == agentId }) {
            func cardId() -> String? { entries[agentId]?.first { if case .approval(let a) = $0.body { return a.approvalId == p.approvalId }; return false }?.entryId }
            open(agentId: agentId, entry: cardId())
            if focusEntry == nil { Task { await loadTranscript(agentId); if path.last == .chat(agentId), let e = cardId() { focusEntry = e } } }
        } else {
            open(agentId: agentId)
            composerFocus = agentId
        }
    }
    func machineName(_ id: String?) -> String { MachineNames.name(for: id, machines: [], devices: devices, instance: instance) }
    var outbox: [OutboxItem] = []
    /// Message ids with a request in flight (the bubble says "Sending" only for these).
    var outboxSending: Set<String> = []
    @ObservationIgnored private var outboxVersion = -1
    @ObservationIgnored private var outboxToken = UUID()
    /// Per chat, bumped the moment the owner sends (before any upload or network), so the chat jumps to the bottom at once.
    var sends: [String: Int] = [:]
    var toast: String?
    /// Routines a "Run now" tap is following. Here, not in the card: the run outlives the page it was started from.
    var runningRoutines: Set<String> = []
    /// How the last followed run of each routine went, for whichever card shows it now.
    var routineNotes: [String: RunNote] = [:]
    var locked = false { didSet { if oldValue && !locked { openPendingTalk(); runPendingWidgetPress(); Task { await drainShares() } } } }
    var path: [NavDestination] = []
    /// iPad regular width: sidebar + detail. The detail stack's root is the empty state, so path.first is the open chat.
    var split = false
    var showNewBot = false
    /// The pending-approval queue sheet (the badge on every screen opens it).
    var showQueue = false
    /// Top-level selection from the sidebar or a shortcut: replaces the detail in split, pushes on the phone.
    func open(_ d: NavDestination) { if split { path = [d] } else { path.append(d) } }
    /// Bot ids in sidebar order (main, pinned, recent), for ⌘1–9 and ⌘[ ⌘].
    var orderedBotIds: [String] {
        let r = Rail.model(agents: agents, crewsState: crews, unread: [], nowMs: Date().timeIntervalSince1970 * 1000)
        var seen = Set<String>()
        let main = agents.first(where: { $0.isMain == true }).map(\.id)
        return (Array(main.map { [$0] } ?? []) + r.pinned + r.recent).filter { seen.insert($0).inserted }
    }
    /// The Bot whose screen is open. A handoff push sets this.
    var screen: ScreenRoute?
    /// The coding-terminal panel (Claude Code sessions on the Mac) for this Bot.
    var terminals: ScreenRoute?
    /// Hands-free talk with this Bot. A Siri Shortcut, the Action button, Control Center or `boathouse://talk` sets it.
    var talk: TalkRoute?
    /// The call shrunk to its top pill; the full call screen is the default.
    var talkMinimized = false
    /// A `boathouse://talk` link (from Safari or any app) asks first: it must never open the microphone by itself. Siri, the Action button and Control Center are the owner's own gestures and start at once.
    var askTalk = false
    @ObservationIgnored var talkAskAgent: String?
    @ObservationIgnored private var pendingTalk = false
    @ObservationIgnored private var pendingTalkAgent: String?
    /// Open the screen already holding control (the handoff card's Take control).
    var takeScreen = false
    /// Set by a deep link; the chat scrolls to this entry once it is on screen.
    var focusEntry: String?
    /// Cellular uses the smaller, slower screen stream.
    var cellular = false
    var loadingOlder = Set<String>()

    var lockEnabled: Bool {
        get { UserDefaults.standard.object(forKey: "lockEnabled") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "lockEnabled") }
    }

    // MARK: plumbing
    private(set) var api: TabsAPI?
    #if DEBUG
    func debugUseServer(_ u: URL) { api = TabsAPI(baseURL: u, token: "debug"); creds = Credentials(url: u, token: "debug"); hostReachable = true; healthOK = true; recomputeBanner() }
    /// Screenshot aid: an unreachable backend with a long hostname.
    func debugUnreachable() {
        let c = Credentials(url: URL(string: "https://nates-macbook-pro.tail912433.ts.net")!, token: "x")
        let o = Credentials(url: URL(string: "http://100.99.2.50:4000")!, token: "x", alias: "sliger-ubuntu")
        saved = SavedServers(active: c.url, servers: [c, o]); creds = c; phase = .ready; locked = false; showPairing = false
        hostReachable = false; healthOK = false; retryAt = Date().addingTimeInterval(12); recomputeBanner()
    }
    #endif
    private var cache: Cache
    private var outboxStore: Outbox
    private let baseDir: URL
    private var monitorStarted = false
    private var streamDropped = false
    private var probeNow: CheckedContinuation<Void, Never>?
    private var probeWake: Task<Void, Never>?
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
    /// Where the live stream resumes. Moved only by applied stream frames, never by a REST transcript page.
    private var cursor = StreamCursor()
    /// Chats whose cached transcript may have a hole (after a `resync`): their next page replaces the cache.
    private var staleChats = StaleChats()
    private var lastPath: NetworkPath?
    private var outboxTimer: Task<Void, Never>?
    private var lastResync = Date.distantPast
    /// Cache and cursor writes run here, off the main actor.
    @ObservationIgnored private let ioQueue = DispatchQueue(label: "boathouse.cache", qos: .utility)
    private static let log = Logger(subsystem: "app.boathouse", category: "connection")

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Boathouse", isDirectory: true)
        baseDir = base
        var loaded = Keychain.load()
        // A default server, when set and still saved, is what launch opens instead of the last active one.
        loaded.active = ServerBook.launchURL(active: loaded.active, defaultURL: loaded.defaultURL, saved: loaded.servers.map(\.url))
        // One cache and outbox per backend. The single-server folders from before are moved under the active one.
        let first = loaded.activeCreds?.url ?? URL(string: "about:none")!
        let dir = base.appendingPathComponent("servers/" + BackendKey.id(first), isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let legacyOutbox = base.appendingPathComponent("outbox"), newOutbox = dir.appendingPathComponent("outbox")
        if FileManager.default.fileExists(atPath: legacyOutbox.path) {
            if loaded.activeCreds != nil, !FileManager.default.fileExists(atPath: newOutbox.path) { try? FileManager.default.moveItem(at: legacyOutbox, to: newOutbox) }
            else { try? FileManager.default.removeItem(at: legacyOutbox) }
        }
        try? FileManager.default.removeItem(at: base.appendingPathComponent("cache"))
        cache = Cache(directory: dir.appendingPathComponent("cache"))
        outboxStore = Outbox(directory: newOutbox)
        saved = loaded
        if let c = saved.activeCreds {
            creds = c
            phase = .ready
            locked = lockEnabled
            api = TabsAPI(baseURL: c.url, token: c.token)
        }
        NotificationCenter.default.addObserver(forName: .tabsTalk, object: nil, queue: .main) { [weak self] note in
            let id = note.userInfo?["agentId"] as? String
            MainActor.assumeIsolated { TalkIntent.pending = false }
            Task { @MainActor in self?.beginTalk(agentId: id) }
        }
        if TalkIntent.pending { TalkIntent.pending = false; pendingTalk = true }  // cold launch from the Action button
        watchOutbox()
        if Keychain.unreadable { toast = Self.keychainSaveFailure }
    }

    // MARK: lifecycle

    /// Takes a snapshot only if it is from the current store and newer than what is shown, so late deliveries cannot go backwards.
    private func applyOutbox(_ s: OutboxSnapshot, token: UUID) {
        guard token == outboxToken, s.version > outboxVersion else { return }
        outboxVersion = s.version
        if outbox != s.items { outbox = s.items }
        if outboxSending != s.sending { outboxSending = s.sending }
    }

    /// Reads the store and applies it; the token is taken before the await so a server switch in between discards the result.
    private func refreshOutbox() async {
        let token = outboxToken, store = outboxStore
        applyOutbox(await store.snapshot(), token: token)
    }

    /// Follows the current outbox store; call again whenever the store is re-created.
    private func watchOutbox() {
        let token = UUID()
        outboxToken = token
        outboxVersion = -1
        let store = outboxStore
        Task { await store.observe { [weak self] snap in Task { @MainActor in self?.applyOutbox(snap, token: token) } } }
    }

    /// The server stores an owner message under its message id, so any copy (stream, REST page, cache) clears it from the outbox.
    private func reconcileOutbox(_ entries: [Entry]) {
        let users = entries.filter { if case .userMessage = $0.body { return true }; return false }
        if users.isEmpty { return }
        let store = outboxStore
        Task { await store.reconcile(with: users) }
    }

    func launch() {
        Notify.install(self)
        monitor.pathUpdateHandler = { [weak self] p in
            let kinds: [(NWInterface.InterfaceType, String)] = [(.wifi, "wifi"), (.cellular, "cellular"), (.wiredEthernet, "wired"), (.other, "other")]
            let np = NetworkPath(online: p.status == .satisfied, interfaces: kinds.filter { p.usesInterfaceType($0.0) }.map(\.1), expensive: p.isExpensive)
            let cell = p.usesInterfaceType(.cellular)
            Task { @MainActor in self?.pathChanged(np, cellular: cell) }
        }
        if !monitorStarted { monitorStarted = true; monitor.start(queue: DispatchQueue(label: "boathouse.path")) }
        if phase == .unpaired { showPairing = true }
        guard phase == .ready, let url = creds?.url else { return }
        let dir = storeDir(url), cache = self.cache
        cursor = StreamCursor.load(from: dir)
        sinceSnapshot = cursor.value
        Task {
            // Read the offline copy off the main actor: many Bots on slow storage must not hitch the first frame.
            let snap = await Task.detached(priority: .userInitiated) { () -> ([Agent], CrewsState?, [String: [Entry]]) in
                let agents = cache.agents()
                var e: [String: [Entry]] = [:]
                for a in agents { let l = cache.entries(agentId: a.id); if !l.isEmpty { e[a.id] = l } }
                return (agents, cache.crews(), e)
            }.value
            guard creds?.url == url else { return } // switched server while reading
            if agents.isEmpty { agents = snap.0 }
            if let c = snap.1, crews.crews.isEmpty { crews = c }
            for (id, list) in snap.2 { entries[id] = upsertEntries(list, entries[id] ?? []) }
            if snap.0.isEmpty { cursor.reset(); sinceSnapshot = 0 } // no offline copy to be contiguous with
            reconcileOutbox(snap.2.values.flatMap { $0 })
            if let r = await outboxStore.recovery() {
                Self.log.error("outbox.json was damaged: kept \(r.recovered), lost \(r.lost), backup \(r.backup.lastPathComponent)")
                show("Some unsent messages could not be read. A copy was saved on this phone.")
            }
            foreground()
        }
    }

    /// Every path update. The first only records where we are; after that a lost path just shows the banner, a restored one
    /// restarts everything, and a switch (Wi-Fi to cellular, Tailscale interface change) replaces the socket that was on the old route.
    private func pathChanged(_ np: NetworkPath, cellular: Bool) {
        let old = lastPath
        lastPath = np
        pathOK = np.online
        self.cellular = cellular
        recomputeBanner()
        guard let old else { return }
        switch NetworkPath.change(from: old, to: np) {
        case .restored: foreground()
        case .switched: restartStream(); Task { await replayOutbox() }
        case .lost, .none: break
        }
    }

    private func restartStream() {
        guard phase == .ready, !unauthorized, api?.token.isEmpty == false else { return }
        if let stream { stream.reconnectNow() } else { startStream() } // the old socket may sit on a dead route: drop it and connect now, no backoff wait
    }

    func foreground() {
        guard let api, phase == .ready else { return }
        Task {
            let url = creds?.url
            if api.token.isEmpty { unauthorized = true; recomputeBanner(); return } // token was cleared as dead; nothing to validate
            // The stream, the token check and the data refresh start together: on a link that swallows packets each
            // would otherwise wait out its own timeout in turn. A revoked phone still gets its clear message (tokenDied
            // stops the stream the moment `me` answers 401).
            let running = stream != nil
            startStream()
            if running, !streamConnected { stream?.reconnectNow() } // already running but not connected (waiting out a backoff): the app is in front again, go now
            async let checked: Void = validate(api, url)
            async let loaded: Void = refresh()
            _ = await (checked, loaded)
            recomputeBanner()
            if !unauthorized { await refreshTokenIfDue(); await replayOutbox(); await syncMeshIfDue(); openPendingTalk() }
        }
        startHealthLoop()
    }

    private func validate(_ api: TabsAPI, _ url: URL?) async {
        do { let me = try await api.me(); unauthorized = false; healthOK = true; hostReachable = true; isOwner = me.isOwner; limited = !me.isOwner; myLabel = me.label; noteExpiry(me.expiresAt, for: url); Task { await loadInstance() } }
        catch APIError.unauthorized { tokenDied(url) }
        catch { noteFailure(error) }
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
            // The server answers a repeat of this call (old token, new one not yet used) with the same successor, so a lost
            // response is simply asked again, here and at the next foreground, until the new token is stored.
            guard let r = try await Retry.run(attempts: 3, { _ in try await api.refreshDevice() }) else { return }
            guard creds?.url == c.url else { return }  // switched server while waiting
            var n = c
            n.token = r.deviceToken; n.lastRefreshed = Date(); n.expiresAt = r.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) }
            var next = saved
            next.servers = next.servers.map { $0.url == c.url ? n : $0 }
            guard Keychain.save(next) else { return }  // keep the old token: it stays valid until the new one is used, and the next refresh returns the same successor
            saved = next; creds = n
            stream?.stop(); stream = nil; streamConnected = false  // sockets captured the old token
            self.api = TabsAPI(baseURL: n.url, token: n.token)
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
        streamDropped = false
        stream?.stop(); stream = nil; streamConnected = false
        healthTask?.cancel(); healthTask = nil; wakeProbe()
        flushEntries(); flushSaves(sync: true)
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
        case .connected: streamDropped = false; streamConnected = true; healthOK = true; hostReachable = true; unauthorized = false
            Task { async let r: Void = refresh(); async let o: Void = replayOutbox(); _ = await (r, o) }
        case .unauthorized: streamConnected = false; unauthorized = true
        case .connecting, .disconnected: streamConnected = false; if s == .disconnected { streamDropped = true; Task { await probe() } }
        }
        recomputeBanner()
    }

    /// While unreachable or reconnecting: probe /health after 2 s doubling to 30 s plus jitter. "Retry now" skips the wait.
    private func startHealthLoop() {
        healthTask?.cancel()
        healthTask = Task { [weak self] in
            var attempt = 0
            while !Task.isCancelled {
                guard let self else { return }
                if self.banner == .none && self.streamConnected {
                    attempt = 0; self.retryAt = nil
                    try? await Task.sleep(nanoseconds: 10_000_000_000)
                    continue
                }
                let wait = Backoff.delay(attempt: attempt, base: 2, cap: 30)
                self.retryAt = Date().addingTimeInterval(wait)
                await self.sleepOrRetryNow(wait)
                if Task.isCancelled { return }
                attempt += 1
                await self.probe()
            }
        }
    }

    private func sleepOrRetryNow(_ seconds: TimeInterval) async {
        await withCheckedContinuation { (k: CheckedContinuation<Void, Never>) in
            probeNow = k
            probeWake = Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                self?.wakeProbe()
            }
        }
    }
    private func wakeProbe() { probeWake?.cancel(); probeWake = nil; let k = probeNow; probeNow = nil; k?.resume() }
    /// The banner's "Retry now".
    func retryNow() { wakeProbe() }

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
        if hostReachable == false { tryAlternates() }
    }

    // MARK: mesh

    private var lastMeshSync: Date?
    private var meshSyncing = false
    private var failingOver = false
    /// One fallback attempt per failure streak; recomputeBanner clears it once the host answers again.
    private var failoverTried = false

    /// Foreground hook: at most once an hour per launch.
    private func syncMeshIfDue() async {
        if let t = lastMeshSync, Date().timeIntervalSince(t) < 3600 { return }
        await syncMesh()
    }

    /// Asks the server this phone paired with for a token on every linked server and saves them. Best effort: "no mesh" answers (404, 400, 409) and network errors are silent.
    func syncMesh() async {
        guard !meshSyncing else { return }
        let origin = saved.servers.first { $0.meshOrigin == true && !$0.token.isEmpty } ?? saved.activeCreds.flatMap { $0.token.isEmpty ? nil : $0 }
        guard let origin else { return }
        meshSyncing = true; defer { meshSyncing = false }
        lastMeshSync = Date()
        let resp: MeshJoinResponse
        do { resp = try await TabsAPI(baseURL: origin.url, token: origin.token).meshJoin() }
        catch { Self.log.debug("mesh join: no mesh or unreachable"); return }
        var next = saved   // merge into the list as it is now: the owner may have switched or removed servers while this ran
        var tombstones = next.removed ?? []
        func date(_ ms: Double?) -> Date? { ms.map { Date(timeIntervalSince1970: $0 / 1000) } }
        for r in resp.servers {
            let s = r.server
            let addrs = MeshPlan.addresses(for: s)
            if s.isSelf {
                guard let i = next.servers.firstIndex(where: { $0.url == origin.url }) else { continue }
                next.servers[i].serverId = resp.serverId
                next.servers[i].alternates = addrs.filter { $0 != origin.url }
                next.servers[i].main = s.main
                if next.servers[i].instanceName == nil { next.servers[i].instanceName = s.name }
                tombstones = ServerBook.clearing(url: origin.url, serverId: resp.serverId, from: tombstones)
                continue
            }
            guard let token = r.deviceToken, !token.isEmpty, let primary = addrs.first else { continue }
            if ServerBook.isRemoved(serverId: s.id, urls: addrs, in: tombstones) { continue }
            let idx = next.servers.firstIndex(where: { $0.serverId == s.id }) ?? next.servers.firstIndex(where: { addrs.contains($0.url) })
            if let i = idx {
                // The active server's sockets hold its current token: keep that one, refresh only what describes it.
                if next.servers[i].url != next.active {
                    next.servers[i].token = token
                    next.servers[i].expiresAt = date(r.expiresAt)
                    next.servers[i].lastRefreshed = Date()
                }
                next.servers[i].serverId = s.id
                next.servers[i].main = s.main
                next.servers[i].alternates = addrs.filter { $0 != next.servers[i].url }
                if next.servers[i].instanceName == nil { next.servers[i].instanceName = s.name }
            } else {
                var c = Credentials(url: primary, token: token, lastRefreshed: Date(), expiresAt: date(r.expiresAt), instanceName: s.name)
                c.serverId = s.id; c.main = s.main; c.alternates = addrs.filter { $0 != primary }
                next.servers.append(c)
            }
        }
        next.removed = tombstones.isEmpty ? nil : tombstones
        guard next != saved, Keychain.save(next) else { return }
        saved = next
        if let u = creds?.url, let c = next.servers.first(where: { $0.url == u }) { creds = c }
    }

    /// The host did not answer: try this server's other addresses and move to the first one that accepts this phone's token.
    private func tryAlternates() {
        guard !failingOver, !failoverTried, pathOK, let c = creds, !c.token.isEmpty, let alts = c.alternates, !alts.isEmpty else { return }
        failingOver = true; failoverTried = true
        Task {
            defer { failingOver = false }
            for u in MeshPlan.fallbackOrder(current: c.url, alternates: alts) {
                guard creds?.url == c.url else { return }   // switched while trying
                guard !saved.servers.contains(where: { $0.url == u }) else { continue }
                guard (try? await TabsAPI(baseURL: u, token: c.token).me(timeout: 4)) != nil else { continue }
                guard creds?.url == c.url else { return }
                try? moveActive(c, to: u, alternates: ([c.url] + alts).filter { $0 != u })
                return
            }
        }
    }

    private func recomputeBanner() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-uiPreviewOnline") { banner = .none; return } // screenshots against a mock server that answers only some routes
        #endif
        if hostReachable != false { failoverTried = false }
        banner = Connection.banner(pathOK: pathOK, hostReachable: hostReachable, healthOK: healthOK, unauthorized: unauthorized, reconnecting: streamDropped && phase == .ready)
    }

    // MARK: pairing

    /// `makeActive: false` (adding a backend by hand) leaves the current server active, unless there is none.
    func pair(url: URL, code: String, makeActive: Bool = true) async throws {
        let label = UIDevice.current.name
        let r = try await TabsAPI.pairComplete(baseURL: url, code: code.trimmingCharacters(in: .whitespacesAndNewlines), label: label)
        var c = Credentials(url: url, token: r.deviceToken, lastRefreshed: Date(), expiresAt: r.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) })
        c.meshOrigin = true   // paired directly: this server vouches for the rest of the mesh
        var next = saved
        if let prior = next.servers.first(where: { $0.url == url }) { c.alias = prior.alias; c.instanceName = prior.instanceName; c.serverId = prior.serverId; c.alternates = prior.alternates; c.main = prior.main }
        next.removed = ServerBook.clearing(url: url, serverId: c.serverId, from: next.removed ?? [])
        next.servers.removeAll { $0.url == url }
        next.servers.append(c)
        let becomeActive = makeActive || saved.activeCreds == nil || creds?.url == url
        if becomeActive { next.active = url }
        guard Keychain.save(next) else { throw APIError.transport(Self.keychainSaveFailure) }
        if becomeActive { activate(c, next, keepData: creds?.url == url); showPairing = false } else { saved = next }
        Task { await syncMesh() }
    }

    /// What joining one node of a join link came to: nil error = paired.
    struct JoinOutcome: Identifiable { let id = UUID(); let name: String; let error: String? }

    /// Pairs with every node in a join link, one after another. Each paired node is added to the list (the same URL updates its token); the first node that paired, the one scanned from, becomes active.
    func join(_ nodes: [JoinNode]) async -> [JoinOutcome] {
        var outcomes: [JoinOutcome] = [], paired: [Credentials] = []
        for n in nodes {
            do {
                let r = try await TabsAPI.pairComplete(baseURL: n.url, code: n.code, label: UIDevice.current.name)
                var c = Credentials(url: n.url, token: r.deviceToken, lastRefreshed: Date(), expiresAt: r.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) })
                if let prior = saved.servers.first(where: { $0.url == n.url }) { c.alias = prior.alias; c.instanceName = prior.instanceName; c.serverId = prior.serverId; c.alternates = prior.alternates; c.main = prior.main; c.meshOrigin = prior.meshOrigin } // scanned again: keep what the owner named it
                paired.append(c)
                outcomes.append(JoinOutcome(name: n.name, error: nil))
            } catch { outcomes.append(JoinOutcome(name: n.name, error: Visibility.errorText(error.localizedDescription))) }
        }
        guard let first = paired.first else { return outcomes }
        var next = saved
        for c in paired {
            next.removed = ServerBook.clearing(url: c.url, serverId: next.servers.first(where: { $0.url == c.url })?.serverId, from: next.removed ?? [])
            next.servers.removeAll { $0.url == c.url }; next.servers.append(c)
        }
        next.active = first.url
        guard Keychain.save(next) else { return outcomes.map { $0.error == nil ? JoinOutcome(name: $0.name, error: Self.keychainSaveFailure) : $0 } }
        activate(first, next, keepData: creds?.url == first.url) // showPairing stays up: the sheet shows the per-node results
        return outcomes
    }

    private func storeDir(_ url: URL) -> URL { baseDir.appendingPathComponent("servers/" + BackendKey.id(url), isDirectory: true) }

    /// Points the cache and unsent-message store at this backend's own folder.
    private func openStores(for url: URL?) {
        let dir = storeDir(url ?? URL(string: "about:none")!)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        cache = Cache(directory: dir.appendingPathComponent("cache"))
        outboxStore = Outbox(directory: dir.appendingPathComponent("outbox"))
        watchOutbox()
    }

    /// Makes `c` the active server (nil = none). Each backend keeps its own cache and unsent messages, so switching discards nothing; `keepData` (same server) also keeps what is on screen.
    private func activate(_ c: Credentials?, _ list: SavedServers, keepData: Bool = false) {
        background()
        if !keepData {
            agents = []; crews = CrewsState(); crewFloors = [:]; entries = [:]; activity = [:]; outbox = []; outboxSending = []; pendingList = []; previews = [:]
            instance = nil; devices = []; isOwner = false; limited = false
            cursor.reset(); sinceSnapshot = 0; staleChats.clear()
            path = []
            openStores(for: c?.url)
        }
        saved = list
        creds = c
        api = c.map { TabsAPI(baseURL: $0.url, token: $0.token) }
        unauthorized = false; healthOK = nil; hostReachable = nil; retryAt = nil
        recomputeBanner()
        if c == nil { phase = .unpaired; showPairing = true; return }
        phase = .ready
        locked = false
        launch()
    }

    /// Names a backend on this phone; blank goes back to the server's own name.
    func rename(_ c: Credentials, to name: String) {
        let t = name.trimmingCharacters(in: .whitespacesAndNewlines)
        update(c.url) { $0.alias = t.isEmpty ? nil : t }
    }

    private func update(_ url: URL, _ f: (inout Credentials) -> Void) {
        guard var c = saved.servers.first(where: { $0.url == url }) else { return }
        let before = c; f(&c)
        guard c != before else { return }
        var next = saved
        next.servers = next.servers.map { $0.url == url ? c : $0 }
        guard Keychain.save(next) else { return }
        saved = next
        if creds?.url == url { creds = c }
    }

    /// The active backend's own name and the computers paired with it ("sliger-ubuntu", "Nate's Mac").
    func loadInstance() async {
        guard let api, let url = creds?.url else { return }
        if let i = try? await api.instance() {
            guard creds?.url == url else { return }
            instance = i
            update(url) { $0.instanceName = i.displayName }
        }
        if let d = try? await api.devices(), creds?.url == url { devices = d }
    }

    /// A refused write as a toast: a limited phone token gets the "pair with an owner code" message.
    func fail(_ e: Error, doing what: String = "do that") {
        if case APIError.unauthorized = e { unauthorized = true; recomputeBanner(); return }
        show(OwnerOnly.text(e, doing: what))
    }

    func switchServer(to c: Credentials) {
        guard c.url != creds?.url else { return }
        var next = saved; next.active = c.url
        guard Keychain.save(next) else { toast = "Could not save to the Keychain."; return }
        activate(c, next)
    }

    /// Removes a server and its token from this phone, and asks the server to revoke it (best effort).
    /// `revoke: false` = the caller already asked the server. `switchTo` (with `useChecked`) is the reachable server chosen to replace a removed active one; nil then means show pairing. `notice` is shown first in the toast.
    func forget(_ c: Credentials, discardUnsent: Bool = false, revoke: Bool = true, useChecked: Bool = false, switchTo: Credentials? = nil, notice: String? = nil) {
        if revoke { Task { await TabsAPI(baseURL: c.url, token: c.token).forgetMe() } }
        let unsent = unsentCount(for: c)
        var next = saved
        next.servers.removeAll { $0.url == c.url }
        // Tombstone it so the mesh sync never brings it back; a default that points at it is cleared.
        next.removed = ServerBook.removing(BookEntry(url: c.url, serverId: c.serverId), addresses: c.alternates ?? [], from: next.removed ?? [])
        next.defaultURL = ServerBook.defaultAfterRemoving(c.url, current: next.defaultURL)
        let wasActive = c.url == creds?.url
        let to = wasActive ? (useChecked ? switchTo : next.servers.first) : creds
        next.active = to?.url
        Keychain.save(next)
        if wasActive { activate(to, next) } else { saved = next }
        let dir = storeDir(c.url)
        if unsent > 0, !discardUnsent {
            // Unsent messages are the owner's words: keep them (and their files) in the server's folder. The offline copy goes.
            for name in ["cache", "stream-cursor.json"] { try? FileManager.default.removeItem(at: dir.appendingPathComponent(name)) }
            let kept = unsent == 1 ? "1 unsent message was kept. It goes out if you pair this server again." : "\(unsent) unsent messages were kept. They go out if you pair this server again."
            show(notice.map { $0 + " " + kept } ?? kept)
        } else {
            try? FileManager.default.removeItem(at: dir)
            if let notice { show(notice) }
        }
    }

    /// Swipe-to-remove: asks the server to revoke this phone's token (short timeout), removes it here either way, and moves to the next reachable backend (or pairing) when it was the active one.
    func remove(_ c: Credentials, discardUnsent: Bool = false) async {
        var notice: String?
        if !c.token.isEmpty {
            do { try await TabsAPI(baseURL: c.url, token: c.token).revokeSelf(timeout: 4) }
            catch APIError.unauthorized {}   // already revoked there
            catch { notice = "Removed here, but \(c.displayName) could not be reached, so its token was not revoked there." }
        }
        let wasActive = c.url == creds?.url
        var target: Credentials?
        if wasActive {
            for u in ServerBook.nextCandidates(afterRemoving: c.url, in: saved.servers.map(\.url)) {
                guard let cand = saved.servers.first(where: { $0.url == u }), !cand.token.isEmpty else { continue }
                if (try? await TabsAPI(baseURL: cand.url, token: cand.token).me(timeout: 4)) != nil { target = cand; break }
            }
        }
        forget(c, discardUnsent: discardUnsent, revoke: false, useChecked: wasActive, switchTo: target, notice: notice)
    }

    /// The server launch opens (nil = the last active one).
    func setDefault(_ c: Credentials?) {
        var next = saved; next.defaultURL = c?.url
        if Keychain.save(next) { saved = next }
    }

    /// Messages typed for this server that never reached it.
    func unsentCount(for c: Credentials) -> Int {
        if c.url == creds?.url { return outbox.count }
        return Outbox.pendingCount(in: storeDir(c.url).appendingPathComponent("outbox"))
    }

    func unpair(discardUnsent: Bool = false) { if let c = creds { forget(c, discardUnsent: discardUnsent) } }

    /// Moves the active server to a new address after checking this phone's token works there.
    func editServerURL(_ url: URL) async throws {
        guard let old = creds, url != old.url else { return }
        if saved.servers.contains(where: { $0.url == url }) { throw APIError.server(status: 409, message: "That server is already saved.") }
        do { _ = try await TabsAPI(baseURL: url, token: old.token).me() }
        catch APIError.unauthorized { throw APIError.server(status: 401, message: "That server does not know this phone. Pair with it instead.") }
        try moveActive(old, to: url)
    }

    /// Re-points the active server at a new address, keeping its cache and unsent messages (shared by Edit address and the mesh fallback).
    private func moveActive(_ old: Credentials, to url: URL, alternates: [URL]? = nil) throws {
        var c = old; c.url = url
        if let alternates { c.alternates = alternates }
        var next = saved
        next.servers = next.servers.map { $0.url == old.url ? c : $0 }
        next.active = url
        if next.defaultURL == old.url { next.defaultURL = url }
        guard Keychain.save(next) else { throw APIError.transport("Could not save to the Keychain.") }
        try? FileManager.default.removeItem(at: storeDir(url))
        try? FileManager.default.moveItem(at: storeDir(old.url), to: storeDir(url))
        openStores(for: url)
        activate(c, next, keepData: true)
    }

    func handle(_ url: URL) {
        guard let parsed = DeepLink.parse(url), let link = linkGate.receive(parsed) else { return } // pair and join links wait for the owner's yes
        switch link {
        case .chat(let id, let entry): open(agentId: id, entry: entry)
        case .screen(let id):
            open(agentId: id)
            screen = ScreenRoute(id: id)
        case .talk(let id): talkAskAgent = id; askTalk = true
        case .newBot: showNewBot = true
        case .widgetPress(let id, let el, let idx):
            // Fires a server action as the owner: never while the app is locked (it waits for the unlock).
            guard !locked else { pendingWidgetPress = (id, el, idx); return }
            Task { await pressHomeWidget(id: id, element: el, index: idx) }
        case .connect: open(.settings)
        case .code(let agentId, _): open(.coding(agentId))
        case .mainChat:
            if let main = agents.first(where: { $0.isMain == true }) ?? agents.first { open(agentId: main.id) }
        case .pair, .join: break // held by the gate
        }
    }
    /// A pair or join link anyone can send or show: nothing is stored or sent until the owner says yes (the alert in RootView and PairingView names the server and host).
    var linkGate = LinkGate()
    var pendingLink: DeepLink? { linkGate.pending }
    func cancelPendingLink() { linkGate.cancel() }
    func confirmPendingLink() {
        switch linkGate.confirm() {
        case .pair(let u, let code)?: pendingPair = (u, code); showPairing = true
        case .join(let nodes)?: pendingJoin = nodes; showPairing = true
        default: break
        }
    }
    @ObservationIgnored private var pendingWidgetPress: (String, Int, Int?)?
    func dropPendingWidgetPress() { pendingWidgetPress = nil }
    private func runPendingWidgetPress() {
        guard let p = pendingWidgetPress else { return }
        pendingWidgetPress = nil
        Task { await pressHomeWidget(id: p.0, element: p.1, index: p.2) }
    }

    /// The saved list was unreadable at launch (phone locked, Keychain denied); try again, and never write over it meanwhile.
    func retryKeychain() {
        guard Keychain.unreadable else { return }
        var l = Keychain.load()
        guard !Keychain.unreadable else { return }
        l.active = ServerBook.launchURL(active: l.active, defaultURL: l.defaultURL, saved: l.servers.map(\.url))
        if let c = l.activeCreds { activate(c, l, keepData: false); locked = lockEnabled } else { saved = l }
    }
    static var keychainSaveFailure: String {
        Keychain.unreadable ? "Could not read the saved servers from the Keychain. Unlock the phone and try again." : "Could not save the pairing to the Keychain."
    }
    /// A pairing QR/link received while unpaired; PairingView picks it up.
    var pendingPair: (URL, String)?
    /// A join link (every node of the network) received by link; PairingView picks it up.
    var pendingJoin: [JoinNode]?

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

    func openPendingTalk() {
        guard pendingTalk else { return }
        beginTalk()
    }

    /// A stale request must not fire on a later open.
    func dropPendingTalk() { pendingTalk = false; pendingTalkAgent = nil; askTalk = false; talkAskAgent = nil }

    /// The owner tapped Start on the "Start a call?" question.
    func confirmTalk() {
        let id = talkAskAgent
        askTalk = false; talkAskAgent = nil
        beginTalk(agentId: id)
    }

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
            bubbles = Bubbles.on(settings["messageBubbles"]?.stringValue)
            autonomy = settings["autonomy"]?.stringValue ?? "high"
            Appearance.apply(server: settings) // theme/accent picked on the Mac or here
            persistAgents(); persistCrews()
            Task { await refreshApprovals(); await refreshSpend(); await syncHomeWidgets(); publishActivity() }
            if let p = try? await api.agentPreviews() { previews = p }
            healthOK = true; hostReachable = true; unauthorized = false
        } catch APIError.unauthorized { unauthorized = true }
        catch { noteFailure(error) }
        recomputeBanner()
    }

    /// Re-read the pending approvals (also when an approval card changes, so resolving clears the count) and mirror the count on the app icon.
    /// False when the server could not be asked; the old list stays.
    @discardableResult func refreshApprovals(timeout: TimeInterval = 30) async -> Bool {
        guard let api, let p = try? await api.pendingApprovals(timeout: timeout) else { return false }
        pendingList = p
        let n = approvalBadge
        let c = UNUserNotificationCenter.current()
        // One prompt: badge, banners and sound (needs-you notifications), asked once, at the first pending approval.
        if n > 0, !UserDefaults.standard.bool(forKey: "badge-asked") {
            UserDefaults.standard.set(true, forKey: "badge-asked")
            _ = try? await c.requestAuthorization(options: [.badge, .alert, .sound])
        }
        try? await c.setBadgeCount(n)
        return true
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
            // After a resync the cached list may have a hole; the fresh page then replaces what is not contiguous with it.
            if staleChats.consume(id) { entries[id] = TranscriptSync.reload(existing: entries[id] ?? [], page: page) } else { merge(page, into: id) }
            dirty.insert(id); scheduleSave()
            reconcileOutbox(page)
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
        if let page = try? await api.transcript(id, before: first, limit: 100) { merge(page, into: id); reconcileOutbox(page) }
    }

    /// Applies entries to a chat. Does NOT move the stream cursor: a REST page for one Bot says nothing about what the
    /// others missed while the stream was down. Only `flushEntries` (frames the stream delivered) advances it.
    private func merge(_ new: [Entry], into id: String) {
        entries[id] = upsertEntries(entries[id] ?? [], new)
    }

    /// An SSE event decoded off the main actor (the pump task), so the main actor only applies it.
    private enum Frame: Sendable {
        case entry(Entry), agent(Agent), activity(LiveSync.Activity), crews(CrewsState), crewfloor(CrewFloor), canvas(CanvasPush), settings(JSONValue)
        /// The server dropped rows older than its replay cap (`since` was too old): refetch instead of trusting the stream.
        case resync
        /// A frame of a kind we know that would not decode: the stream may have skipped something, so treat it like a resync.
        case undecodable(String)

        init?(_ e: SSEEvent) {
            if e.event == StreamEvent.resync { self = .resync; return }
            if StreamEvent.isIgnorable(e.event) { return nil } // heartbeats and events from a newer server
            guard let f = Frame.decode(e) else { self = .undecodable(e.event); return }
            self = f
        }

        private static func decode(_ e: SSEEvent) -> Frame? {
            let d = Data(e.data.utf8), dec = JSONDecoder()
            switch e.event {
            case "entry": return (try? dec.decode(Entry.self, from: d)).map(Frame.entry)
            case "agent": return (try? dec.decode(Agent.self, from: d)).map(Frame.agent)
            case "activity": return (try? dec.decode(LiveSync.Activity.self, from: d)).map(Frame.activity)
            case "crews": return (try? dec.decode(CrewsState.self, from: d)).map(Frame.crews)
            case "crewfloor": return (try? dec.decode(CrewFloor.self, from: d)).map(Frame.crewfloor)
            case "canvas": return (try? dec.decode(CanvasPush.self, from: d)).map(Frame.canvas)
            case "settings": return (try? dec.decode(JSONValue.self, from: d)).map(Frame.settings)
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
        // These came from the stream and are applied: resume after them. (Only here, never from a REST page.)
        if cursor.advance(toAtLeast: batch.map(\.updatedSeq).max() ?? 0) { sinceSnapshot = cursor.value }
        // A user message the server now holds is no longer "unsent": its entry id is the message id.
        reconcileOutbox(batch)
        for en in batch {
            var preview: String?
            switch en.body {
            case .approval(let a):
                // Folded cards too: a coding session's card is folded, and it waits on the owner like any other.
                Task {
                    let bg = BackgroundTask.begin("approval notice")
                    defer { bg.end() }
                    await refreshApprovals(timeout: 6)
                    if a.status == .pending { await Notify.approvalNeeded(a, pending: pendingList.first { $0.approvalId == a.approvalId }, botId: en.agentId, botName: name(of: en.agentId)) }
                }
            case .taskEvent(let t) where t.event == "finished": Notify.finished(t, botId: en.agentId, botName: name(of: en.agentId))
            case .routineReport(let r) where r.done == true && r.name.localizedCaseInsensitiveContains("brief"): Notify.dailyBrief(r, botId: en.agentId, botName: name(of: en.agentId))
            case .widget(let w) where w.type == "core.notice" && w.state == "active" && !Visibility.isHiddenNotice(w):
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
        case .resync: resync("server asked")
        case .undecodable(let name): resync("undecodable \(name) frame")
        case .agent(let a):
            if let i = agents.firstIndex(where: { $0.id == a.id }) { agents[i] = a } else { agents.append(a) }
            if a.status == .idle { activity[a.id] = nil }
            persistAgents()
        case .activity(let frame):
            let step = LiveSync.activity(frame.line)
            if step.idle {
                activity[frame.agentId] = nil
                if let i = agents.firstIndex(where: { $0.id == frame.agentId }) { agents[i].status = .idle }
            } else { activity[frame.agentId] = step.text }
        case .crews(let c): crews = c; persistCrews()
        case .crewfloor(let f): crewFloors[f.crewId] = f
        case .canvas(let c): canvasPush = CanvasPush(id: c.id, version: c.version, n: canvasPush.n + 1)
        case .settings(let s):
            halted = s["halted"]?.boolValue ?? false
            if let b = s["messageBubbles"] { bubbles = Bubbles.on(b.stringValue) }
            Appearance.apply(server: s) // theme/accent changed on the Mac
        }
    }

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            if !Task.isCancelled { self?.flushSaves() }
        }
    }

    /// Writes the dirty chats, then the stream cursor (so the cursor never runs ahead of what is on disk). Off the main actor
    /// unless the app is about to be suspended (`sync`).
    func flushSaves(sync: Bool = false) {
        guard let url = creds?.url else { dirty.removeAll(); return }
        let work = dirty.map { ($0, entries[$0] ?? []) }, cache = self.cache, cur = cursor, dir = storeDir(url)
        dirty.removeAll()
        let write = { for (id, list) in work { cache.saveEntries(list, agentId: id) }; if cur.value > 0 { cur.save(to: dir) } }
        if sync { ioQueue.sync(execute: write) } else { ioQueue.async(execute: write) }
    }

    private func persistAgents() { let c = cache, a = agents; ioQueue.async { c.saveAgents(a) } }
    private func persistCrews() { let c = cache, v = crews; ioQueue.async { c.saveCrews(v) } }

    /// The stream cannot be trusted to be contiguous (the server truncated its replay, or a frame would not decode):
    /// every cached chat is marked, the lists reload, and the chats on screen refetch now; the rest on next open.
    private func resync(_ why: String) {
        guard Date().timeIntervalSince(lastResync) > 5 else { return } // a burst of bad frames is one resync
        lastResync = Date()
        Self.log.notice("resync: \(why, privacy: .public)")
        staleChats.markAll(entries.keys)
        Task {
            await refresh()
            for d in path { switch d { case .chat(let id), .crew(let id): await loadTranscript(id); default: break } }
        }
    }

    // MARK: sending

    /// Every message is written to the Outbox first, then sent through it, so a kill, crash or dead link at any moment loses
    /// nothing (the message id makes a repeat harmless on the server), and a new message goes out after the ones queued before it.
    /// false = the server refused it (bad file, halted): the caller puts the draft back so nothing typed or picked is lost.
    @discardableResult
    func send(agentId: String, text: String, images: [ImageInput], files: [PendingFile], replyTo: String? = nil, mode: SendPromptRequest.Mode) async -> Bool {
        let messageId = UUID().uuidString
        sends[agentId, default: 0] += 1
        // Ask iOS for a little time if the owner leaves the app mid-request.
        let bg = BackgroundTask.begin("boathouse.send")
        defer { bg.end() }
        await outboxStore.add(agentId: agentId, text: text, images: images, files: files.map { ($0.name, $0.mime, $0.url) }, messageId: messageId, replyTo: replyTo, mode: mode)
        await refreshOutbox()
        defer { kickOutboxTimer() }
        guard let api, banner.canWrite else { return true } // offline: it waits in the outbox and goes out when the link is back
        switch await outboxStore.deliver(messageId: messageId, using: api) {
        case .sent, .queued: break
        case .unauthorized: unauthorized = true; recomputeBanner()
        case .refused(let why):
            await refreshOutbox()
            show(why) // the server's own sentence ("That file type isn't supported...", "Image is too large..."), not a bare "Something went wrong"
            return false
        }
        await refreshOutbox()
        return true
    }

    /// Sends what is queued, in order. `respectBackoff` is the retry timer's: skip messages that are not due yet.
    func replayOutbox(respectBackoff: Bool = false) async {
        await runOutbox(respectBackoff: respectBackoff)
        kickOutboxTimer()
    }

    private func runOutbox(respectBackoff: Bool) async {
        guard let api else { return }
        // Unstructured on purpose: cancelling the timer task must not cancel a request that is already on the wire.
        let report = await Task { await outboxStore.run(using: api, respectBackoff: respectBackoff) }.value
        await refreshOutbox()
        if report.unauthorized { unauthorized = true; recomputeBanner() }
    }

    /// Wakes when the next queued message is due (backoff with jitter), tries it, and goes back to sleep; it ends when nothing waits.
    /// A reconnect, a path change, the foreground and the Retry button replay at once instead of waiting for it.
    private func kickOutboxTimer() {
        outboxTimer?.cancel()
        outboxTimer = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, let due = await self.outboxStore.nextDue() else { return }
                let ready = self.pathOK && !self.unauthorized && self.api != nil
                let wait = ready ? min(max(due.timeIntervalSinceNow, 0.5), 30) : 10
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
                if Task.isCancelled { return }
                if self.pathOK && !self.unauthorized { await self.runOutbox(respectBackoff: true) }
            }
        }
    }

    func retryOutbox(_ id: String) async { await outboxStore.retry(messageId: id); await replayOutbox() }
    func deleteOutbox(_ id: String) async { await outboxStore.remove(messageId: id); await refreshOutbox(); kickOutboxTimer() }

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
    func rowAction(_ work: (TabsAPI) async throws -> String?) async -> Bool {
        guard let api else { return false }
        do { let msg = try await work(api); await refresh(); if let msg { show(msg) }; return true }
        catch { show(Visibility.surfaceError(error.localizedDescription)); return false }
    }

    /// One request of work that outlives its page: sent with the token the app holds now, and only while it is still on `server` (else `CancellationError`).
    func call<T>(on server: Credentials, _ request: (TabsAPI) async throws -> T) async throws -> T {
        guard let current = api, let c = creds, c.isSameServer(as: server) else { throw CancellationError() }
        do { return try await request(current) }
        catch APIError.unauthorized where api !== current { throw APIError.transport("This phone's token was just renewed. Try again.") }
    }

    func stopCrew(_ crewId: String) async {
        do { _ = try await api?.stopCrew(crewId); show("Crew stopped.") } catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    func stopAll() async {
        do { _ = try await api?.stopAll(); halted = true; show("Everything is stopped. Resume on \(serverName.isEmpty ? "the server" : serverName).") } catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    /// True when the server took the answer.
    @discardableResult func resolve(_ a: ApprovalBody, agentId: String, _ r: ApprovalResolution) async -> Bool {
        guard let api, let h = a.actionHash else { return false }
        // Every grant path ends here: a card with part of the action hidden can only be declined.
        if r != .deny, !ApprovalDetail.canApprove(a) { show(ApprovalDetail.cutNote); return false }
        do { try await resolveWithRetry(api, a.approvalId, r, h); Haptics.nudge(); return true }
        catch APIError.unauthorized { unauthorized = true; recomputeBanner() }
        catch APIError.notFound { show("Already answered."); await loadTranscript(agentId) }
        catch APIError.server(409, _) { show("This card is out of date. Reopen it to see what will run."); await loadTranscript(agentId) }
        catch APIError.server(410, _) { show("This request expired; the action did not run."); await loadTranscript(agentId) }
        catch APIError.server(400, _) where r == .always { show("This can't be always allowed. Approve it once instead.") }
        catch { show(OwnerOnly.text(error, doing: "answer this")) } // says "Is Tailscale on?" for a dead link, not a bare "Something went wrong"
        return false
    }

    /// An answer lost on the way is asked once more. Safe: if the first one did arrive, the second gets 404 ("Already answered"),
    /// which after a retry means ours went through.
    private func resolveWithRetry(_ api: TabsAPI, _ id: String, _ r: ApprovalResolution, _ hash: String) async throws {
        var retried = false
        do {
            try await Retry.run(attempts: 2, delay: { _ in 1 }) { n in retried = n > 0; try await api.resolveApproval(id, r, actionHash: hash) }
        } catch APIError.notFound where retried { return }
    }

    /// Approve or decline a pending approval from Home without opening its chat. False when it could not be answered here (no action hash, offline, out of date).
    func resolvePending(_ p: PendingApproval, _ r: ApprovalResolution) async -> Bool {
        guard let why = await answerPending(p, r) else { return true }
        show(why)
        if p.actionHash == nil || (r != .deny && !p.canApprove) { open(agentId: p.botId) }
        return false
    }

    /// Nil when the server took the answer, else the line that says why not (a lock-screen answer has no toast to show it in).
    func answerPending(_ p: PendingApproval, _ r: ApprovalResolution) async -> String? {
        guard let api, let h = p.actionHash else { return "It can't be answered from here." }
        // A card the list cut is Deny-only here, whatever button or notification action asked.
        if r != .deny && !p.canApprove { return ApprovalDetail.cutNote }
        do { try await resolveWithRetry(api, p.approvalId, r, h); Haptics.nudge(); await refreshApprovals(); return nil }
        catch APIError.unauthorized { unauthorized = true; recomputeBanner(); return "This phone is not paired any more." }
        catch APIError.notFound { await refreshApprovals(); return "Already answered." }
        catch APIError.server(409, _) { await refreshApprovals(); return "This card is out of date. Open the chat to see what will run." }
        catch APIError.server(410, _) { await refreshApprovals(); return "This request expired; the action did not run." }
        catch { return OwnerOnly.text(error, doing: "answer this") }
    }

    func makeRule(_ a: ApprovalBody, agentId: String) async {
        guard let api, let h = a.actionHash, ApprovalDetail.canApprove(a) else { return }
        do { _ = try await api.makeRule(approvalId: a.approvalId, actionHash: h); show("Rule saved."); await loadTranscript(agentId) }
        catch APIError.notFound { show("Already answered."); await loadTranscript(agentId) }
        catch APIError.server(409, _) { show("This card is out of date. Reopen it to see what will run."); await loadTranscript(agentId) }
        catch { show(Visibility.surfaceError(error.localizedDescription)) }
    }

    func show(_ message: String) {
        let message = Visibility.errorText(message)
        toast = message
        let seconds = max(3, Double(message.count) / 20) // long enough to read
        Task { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)); if toast == message { toast = nil } }
    }

    // MARK: lookups

    func agent(_ id: String) -> Agent? { agents.first { $0.id == id } }
    /// Swap in an Agent the API just returned (the live "agent" frame does the same).
    func applyAgent(_ a: Agent) {
        if let i = agents.firstIndex(where: { $0.id == a.id }) { agents[i] = a } else { agents.append(a) }
        persistAgents()
    }
    func crew(_ id: String) -> Crew? { crews.crews.first { $0.id == id } }
    func name(of id: String) -> String { agent(id)?.name ?? crew(id)?.name ?? "Bot" }
    /// Shown entries only (simple mode), from the newest Start fresh divider on unless the owner revealed the rest.
    func shown(_ id: String) -> [Entry] { Visibility.feed(FreshCut.visible(entries[id] ?? [], revealed: revealedFresh[id] ?? 0).entries) }
    /// Per chat: the fresh divider seq whose earlier messages the owner chose to show (session only, like desktop).
    var revealedFresh: [String: Int] = [:]
    func earlierHidden(_ id: String) -> Bool { FreshCut.visible(entries[id] ?? [], revealed: revealedFresh[id] ?? 0).hidden }
    func freshBlank(_ id: String) -> Bool { FreshCut.blank(entries[id] ?? [], revealed: revealedFresh[id] ?? 0) }
    func revealEarlier(_ id: String) { revealedFresh[id] = FreshCut.dividerSeq(entries[id] ?? []) }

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

/// A short grace period from iOS when the owner leaves the app while a message is on its way.
@MainActor
final class BackgroundTask {
    private var id = UIBackgroundTaskIdentifier.invalid
    static func begin(_ name: String) -> BackgroundTask {
        let t = BackgroundTask()
        t.id = UIApplication.shared.beginBackgroundTask(withName: name) { t.end() }
        return t
    }
    func end() {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
