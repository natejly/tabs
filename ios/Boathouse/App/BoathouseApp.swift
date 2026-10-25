import SwiftUI
import UIKit

@main
struct BoathouseApp: App {
    @State private var state = AppState()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Hide scroll bars app-wide (sheets and UIKit-backed lists too); scrolling still works.
        UIScrollView.appearance().showsVerticalScrollIndicator = false
        UIScrollView.appearance().showsHorizontalScrollIndicator = false
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(state)
                .tint(Theme.accent)
                .scrollIndicators(.hidden)
                .onOpenURL { state.handle($0) }
                .task {
                    state.launch()
                    #if DEBUG
                    let args = ProcessInfo.processInfo.arguments
                    if args.contains("-uiPreviewFixtures") { state.seedFixtures() }
                    if let i = args.firstIndex(of: "-uiPreviewServer"), let u = URL(string: args[i + 1]) { state.debugUseServer(u) }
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
