import SwiftUI

@main
struct BoathouseApp: App {
    @State private var state = AppState()
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(Appearance.themeKey) private var themeRaw = Appearance.Mode.auto.rawValue

    init() {
        UIScrollView.appearance().showsVerticalScrollIndicator = false
        UIScrollView.appearance().showsHorizontalScrollIndicator = false
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .scrollIndicators(.hidden)
                .environment(state)
                .tint(Theme.accent)
                .preferredColorScheme(Appearance.Mode(rawValue: themeRaw)?.scheme)
                .onOpenURL { state.handle($0) }
                .task {
                    state.launch()
                    #if DEBUG
                    let args = ProcessInfo.processInfo.arguments
                    if args.contains("-uiPreviewFixtures") { state.seedFixtures() }
                    if let i = args.firstIndex(of: "-uiPreviewServer"), let u = URL(string: args[i + 1]) { state.debugUseServer(u) }
                    if args.contains("-uiPreviewChat") { state.path = [.chat("recruit")] }
                    if args.contains("-uiPreviewCrew") { state.path = [.crew("c1")] }
<<<<<<< HEAD
                    if args.contains("-screen-preview") || args.contains("-talk-preview") || args.contains("-terminal-preview") {
=======
                    if args.contains("-uiPreviewChatReady") { state.path = [.chat("recruit")] }
                    if args.contains("-screen-preview") || args.contains("-talk-preview") || args.contains("-uiPreviewCrew") || args.contains("-uiPreviewChatReady") {
>>>>>>> origin/build
                        state.phase = .ready
                        state.locked = false
                        state.showPairing = false
                    }
                    if args.contains("-screen-preview") { state.screen = ScreenRoute(id: "preview") }
                    if args.contains("-terminal-preview") { state.terminals = ScreenRoute(id: "preview") }
                    if args.contains("-talk-preview") { state.talk = TalkRoute(id: "preview") }
                    #endif
                }
                .onChange(of: scenePhase) { _, phase in
                    switch phase {
                    case .active:
                        if state.phase == .ready { state.foreground() }
                        if state.locked { Task { if await Lock.authenticate() { state.locked = false } } }
                    case .background:
                        state.background()
                        if state.lockEnabled && state.phase == .ready { state.locked = true }
                    default: break
                    }
                }
        }
    }
}
