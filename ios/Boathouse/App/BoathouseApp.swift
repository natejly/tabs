import BoathouseKit
import SwiftUI

@main
struct BoathouseApp: App {
    @UIApplicationDelegateAdaptor(ShortcutDelegate.self) private var shortcutDelegate
    @State private var state = AppState()
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(Appearance.themeKey) private var themeRaw = ThemeSync.fallback

    init() {
        UIScrollView.appearance().showsVerticalScrollIndicator = false
        UIScrollView.appearance().showsHorizontalScrollIndicator = false
        CrashReports.shared.start()
    }

    @ViewBuilder private var root: some View {
        #if DEBUG
        if CommandLine.arguments.contains("-avatarGallery") { AvatarGallery() } else { RootView() }
        #else
        RootView()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            root
                .scrollIndicators(.hidden)
                .environment(state)
                .tint(Theme.accent)
                .preferredColorScheme(Appearance.scheme(themeRaw))
                .onOpenURL { state.handle($0) }
                // Universal links (https .../open?agent=): unverified, needs the Associated Domains capability on a paid team.
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { if let u = $0.webpageURL { state.handle(u) } }
                .task {
                    state.launch()
                    ShortcutRouter.handler = { state.handle($0) }
                    #if DEBUG
                    let args = ProcessInfo.processInfo.arguments
                    if args.contains("-uiPreviewHomeSample") { state.seedHomeSample() }
                    else if args.contains("-uiPreviewFixtures") { state.seedFixtures() }
                    if let i = args.firstIndex(of: "-uiPreviewServer"), let u = URL(string: args[i + 1]) { state.debugUseServer(u) }
                    // Pairing diagnostics: `-probeHealth <url>` runs GET /health through the app's API client and logs the NSURLError.
                    if let i = args.firstIndex(of: "-probeHealth"), let u = URL(string: args[i + 1]) {
                        Task {
                            do { try await BoathouseAPI(baseURL: u, token: "").health(); NSLog("PROBE ok %@", u.absoluteString) }
                            catch { NSLog("PROBE fail %@ -> %@", u.absoluteString, "\(error)") }
                        }
                    }
                    if let i = args.firstIndex(of: "-uiPreviewOpenRow") { state.openFromHome(agentId: args[i + 1]) } // same call a Home row tap makes
                    if args.contains("-uiPreviewUnreachable") { state.debugUnreachable() }
                    if args.contains("-uiPreviewWork") { state.path = [.coding(nil)] }
                    if args.contains("-uiPreviewBackends") { state.path = [.backends] }
                    if args.contains("-uiPreviewChat") { state.path = [.chat("recruit")] }
                    if args.contains("-uiPreviewCrew") { state.path = [.crew("c1")] }
                    if args.contains("-uiPreviewSettings") { state.path = [.settings] }
                    if args.contains("-uiPreviewLibrary") { state.path = [.library] }
                    if args.contains("-uiPreviewApproval") { state.path = [.chat("recruit")] }
                    if args.contains("-uiPreviewChatReady") { state.path = [.chat("recruit")] }
                    if args.contains("-screen-preview") || args.contains("-talk-preview") || args.contains("-terminal-preview") || args.contains("-uiPreviewCrew") || args.contains("-uiPreviewChatReady") || args.contains("-uiPreviewHome") || args.contains("-uiPreviewHomeSample") || args.contains("-uiPreviewSettings") || args.contains("-uiPreviewLibrary") || args.contains("-uiPreviewWork") || args.contains("-uiPreviewApproval") {
                        state.phase = .ready
                        state.locked = false
                        state.showPairing = false
                    }
                    if args.contains("-screen-preview") { state.screen = ScreenRoute(id: "preview") }
                    if args.contains("-talk-preview") { state.talk = TalkRoute(id: args.contains("-uiPreviewFixtures") ? "recruit" : "preview") }
                    if args.contains("-terminal-preview") { state.terminals = ScreenRoute(id: "preview") }
                    #endif
                }
                .onChange(of: scenePhase) { _, phase in
                    switch phase {
                    case .active:
                        state.retryKeychain()
                        if state.phase == .ready { state.foreground(); Task { await state.drainShares() } }
                        if state.locked { Task { if await Lock.authenticate() { state.locked = false } } }
                    case .background:
                        state.background()
                        if state.lockEnabled && state.phase == .ready { state.locked = true; state.talk = nil }
                        state.dropPendingTalk(); state.dropPendingWidgetPress()
                    default: break
                    }
                }
        }
        .commands {
            CommandMenu("Bots") {
                Button("New Bot") { state.showNewBot = true }.keyboardShortcut("n")
                ForEach(Array(state.orderedBotIds.prefix(9).enumerated()), id: \.offset) { i, id in
                    Button(state.name(of: id)) { state.open(.chat(id)) }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")))
                }
                Button("Previous Bot") { step(-1) }.keyboardShortcut("[")
                Button("Next Bot") { step(1) }.keyboardShortcut("]")
                Button("Toggle Files") { inspector.toggle() }.keyboardShortcut("i", modifiers: [.command, .option])
            }
        }
    }

    @AppStorage("ipad-inspector") private var inspector = false

    private func step(_ d: Int) {
        let ids = state.orderedBotIds
        guard !ids.isEmpty else { return }
        let cur: String? = { if case .chat(let id)? = state.path.last { return id } else { return nil } }()
        let i = cur.flatMap { ids.firstIndex(of: $0) }.map { ($0 + d + ids.count) % ids.count } ?? (d > 0 ? 0 : ids.count - 1)
        state.open(.chat(ids[i]))
    }
}
