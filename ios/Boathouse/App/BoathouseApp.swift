import SwiftUI

@main
struct BoathouseApp: App {
    @State private var state = AppState()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(state)
                .tint(Theme.accent)
                .onOpenURL { state.handle($0) }
                .task {
                    state.launch()
                    #if DEBUG
                    let args = ProcessInfo.processInfo.arguments
                    if args.contains("-uiPreviewFixtures") { state.seedFixtures() }
                    if args.contains("-uiPreviewChat") { state.path = [.chat("recruit")] }
                    if args.contains("-screen-preview") || args.contains("-talk-preview") {
                        state.phase = .ready
                        state.locked = false
                    }
                    if args.contains("-screen-preview") { state.screen = ScreenRoute(id: "preview") }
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
