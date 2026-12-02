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
    /// This phone's token acts as the owner (paired with `pnpm pair --owner`); false = limited device (some routes refuse).
    var isOwner = false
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
    /// Per chat, bumped the moment the owner sends (before any upload or network), so the chat jumps to the bottom at once.
    var sends: [String: Int] = [:]
    var toast: String?
    var locked = false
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
    private(set) var api: BoathouseAPI?
    #if DEBUG
    func debugUseServer(_ u: URL) { api = BoathouseAPI(baseURL: u, token: "debug"); creds = Credentials(url: u, token: "debug"); hostReachable = true; healthOK = true; recomputeBanner() }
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
    private var maxSeq = 0

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Boathouse", isDirectory: true)
        baseDir = base
        let loaded = Keychain.load()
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
        if !monitorStarted { monitorStarted = true; monitor.start(queue: DispatchQueue(label: "boathouse.path")) }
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
                do { let me = try await api.me(); unauthorized = false; healthOK = true; hostReachable = true; isOwner = me.isOwner; myLabel = me.label; noteExpiry(me.expiresAt, for: url); Task { await loadInstance() } }
                catch APIError.unauthorized { tokenDied(url) }
                catch { noteFailure(error) }
            }
            recomputeBanner()
            if !unauthorized { await refreshTokenIfDue(); await refresh(); startStream(); await replayOutbox() }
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
        streamDropped = false
        stream?.stop(); stream = nil; streamConnected = false
        healthTask?.cancel(); healthTask = nil; wakeProbe()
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
        case .connected: streamDropped = false; streamConnected = true; healthOK = true; hostReachable = true; unauthorized = false
            Task { await refresh(); await replayOutbox() }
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
    }

    private func recomputeBanner() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-uiPreviewOnline") { banner = .none; return } // screenshots against a mock server that answers only some routes
        #endif
        banner = Connection.banner(pathOK: pathOK, hostReachable: hostReachable, healthOK: healthOK, unauthorized: unauthorized, reconnecting: streamDropped && phase == .ready)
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

    /// What joining one node of a join link came to: nil error = paired.
    struct JoinOutcome: Identifiable { let id = UUID(); let name: String; let error: String? }

    /// Pairs with every node in a join link, one after another. Each paired node is added to the list (the same URL updates its token); the first node that paired, the one scanned from, becomes active.
    func join(_ nodes: [JoinNode]) async -> [JoinOutcome] {
        var outcomes: [JoinOutcome] = [], paired: [Credentials] = []
        for n in nodes {
            do {
                let r = try await BoathouseAPI.pairComplete(baseURL: n.url, code: n.code, label: UIDevice.current.name)
                paired.append(Credentials(url: n.url, token: r.deviceToken, lastRefreshed: Date(), expiresAt: r.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) }))
                outcomes.append(JoinOutcome(name: n.name, error: nil))
            } catch { outcomes.append(JoinOutcome(name: n.name, error: Visibility.errorText(error.localizedDescription))) }
        }
        guard let first = paired.first else { return outcomes }
        var next = saved
        for c in paired { next.servers.removeAll { $0.url == c.url }; next.servers.append(c) }
        next.active = first.url
        guard Keychain.save(next) else { return outcomes.map { $0.error == nil ? JoinOutcome(name: $0.name, error: "Could not save the pairing to the Keychain.") : $0 } }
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
    }

    /// Makes `c` the active server (nil = none). Each backend keeps its own cache and unsent messages, so switching discards nothing; `keepData` (same server) also keeps what is on screen.
    private func activate(_ c: Credentials?, _ list: SavedServers, keepData: Bool = false) {
        background()
        if !keepData {
            agents = []; crews = CrewsState(); crewFloors = [:]; entries = [:]; activity = [:]; outbox = []; pendingList = []; previews = [:]
            instance = nil; devices = []; isOwner = false
            maxSeq = 0; sinceSnapshot = 0
            path = []
            openStores(for: c?.url)
        }
        saved = list
        creds = c
        api = c.map { BoathouseAPI(baseURL: $0.url, token: $0.token) }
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
    func forget(_ c: Credentials) {
        Task { await BoathouseAPI(baseURL: c.url, token: c.token).forgetMe() }
        var next = saved
        next.servers.removeAll { $0.url == c.url }
        let wasActive = c.url == creds?.url
        let to = wasActive ? next.servers.first : creds
        next.active = to?.url
        Keychain.save(next)
        if wasActive { activate(to, next) } else { saved = next }
        try? FileManager.default.removeItem(at: storeDir(c.url))
    }

    func unpair() { if let c = creds { forget(c) } }

    /// Moves the active server to a new address after checking this phone's token works there.
    func editServerURL(_ url: URL) async throws {
        guard let old = creds, url != old.url else { return }
        if saved.servers.contains(where: { $0.url == url }) { throw APIError.server(status: 409, message: "That server is already saved.") }
        do { _ = try await BoathouseAPI(baseURL: url, token: old.token).me() }
        catch APIError.unauthorized { throw APIError.server(status: 401, message: "That server does not know this phone. Pair with it instead.") }
        var c = old; c.url = url
        var next = saved
        next.servers = next.servers.map { $0.url == old.url ? c : $0 }
        next.active = url
        guard Keychain.save(next) else { throw APIError.transport("Could not save to the Keychain.") }
        try? FileManager.default.removeItem(at: storeDir(url))
        try? FileManager.default.moveItem(at: storeDir(old.url), to: storeDir(url))
        openStores(for: url)
        activate(c, next, keepData: true)
    }

    func handle(_ url: URL) {
        guard let link = DeepLink.parse(url) else { return }
        switch link {
        case .chat(let id, let entry): open(agentId: id, entry: entry)
        case .screen(let id):
            open(agentId: id)
            screen = ScreenRoute(id: id)
        case .mainChat:
            if let main = agents.first(where: { $0.isMain == true }) ?? agents.first { open(agentId: main.id) }
        case .pair(let u, let code):
            pendingPair = (u, code)
            showPairing = true
        case .join(let nodes):
            pendingJoin = nodes
            showPairing = true
        }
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
        case entry(Entry), agent(Agent), activity(LiveSync.Activity), crews(CrewsState), crewfloor(CrewFloor), canvas(CanvasPush), settings(JSONValue)

        init?(_ e: SSEEvent) {
            let d = Data(e.data.utf8), dec = JSONDecoder()
            switch e.event {
            case "entry": guard let v = try? dec.decode(Entry.self, from: d) else { return nil }; self = .entry(v)
            case "agent": guard let v = try? dec.decode(Agent.self, from: d) else { return nil }; self = .agent(v)
            case "activity": guard let v = try? dec.decode(LiveSync.Activity.self, from: d) else { return nil }; self = .activity(v)
            case "crews": guard let v = try? dec.decode(CrewsState.self, from: d) else { return nil }; self = .crews(v)
            case "crewfloor": guard let v = try? dec.decode(CrewFloor.self, from: d) else { return nil }; self = .crewfloor(v)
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

    func flushSaves() {
        for id in dirty { cache.saveEntries(entries[id] ?? [], agentId: id) }
        dirty.removeAll()
    }

    // MARK: sending

    /// Online: upload documents, then sendPrompt. Offline or a dropped connection: the message goes to the outbox.
    /// false = the server refused it (bad file, halted, unpaired): the caller puts the draft back so nothing typed or picked is lost.
    @discardableResult
    func send(agentId: String, text: String, images: [ImageInput], files: [PendingFile], replyTo: String? = nil, mode: SendPromptRequest.Mode) async -> Bool {
        let messageId = UUID().uuidString
        sends[agentId, default: 0] += 1
        if let api, banner.canWrite {
            var uploading: String?
            do {
                var ids: [String] = []
                for f in files {
                    uploading = f.name
                    ids.append(try await api.uploadAttachment(agentId: agentId, fileURL: f.url, name: f.name, mime: f.mime).id)
                }
                uploading = nil
                try await api.sendPrompt(SendPromptRequest(agentId: agentId, messageId: messageId, text: text, images: images, attachments: ids, replyTo: replyTo, mode: mode))
                return true
            } catch let e as APIError where !e.isTransient {
                if e == .unauthorized { unauthorized = true; recomputeBanner(); return false }
                // The server's own sentence ("That file type isn't supported…", "Image is too large…"), not a bare "Something went wrong".
                let why = OwnerOnly.text(e, doing: uploading == nil ? "send messages" : "attach files")
                show(uploading.map { "\($0): \(why)" } ?? why)
                return false
            } catch { /* fall through to the outbox */ }
        }
        await outboxStore.add(agentId: agentId, text: text, images: images, files: files.map { ($0.name, $0.mime, $0.url) }, messageId: messageId, replyTo: replyTo)
        outbox = await outboxStore.items()
        return true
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
        do { _ = try await api?.stopAll(); halted = true; show("Everything is stopped. Resume on \(serverName.isEmpty ? "the server" : serverName).") } catch { show(Visibility.surfaceError(error.localizedDescription)) }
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
