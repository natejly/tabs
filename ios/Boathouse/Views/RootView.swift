import BoathouseKit
import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var state
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var columns = NavigationSplitViewVisibility.all
    @AppStorage("ipad-inspector") private var inspector = false
    /// Split only on iPad: Pro Max/Plus iPhones are regular width in landscape.
    private var split: Bool { UIDevice.current.userInterfaceIdiom == .pad && sizeClass == .regular }
    private var files: String? { if case .chat(let id)? = state.path.first { return id } else { return nil } }

    var body: some View {
        @Bindable var s = state
        ZStack {
            Theme.bg.ignoresSafeArea()
            Group {
                // Regular width = iPad full screen / wide Stage Manager window; Slide Over and iPhone keep the plain stack.
                if split {
                    // safeAreaInset doesn't reach NavigationSplitView's columns, so stack the banner above it.
                    VStack(spacing: 0) {
                    ConnectionBannerView()
                    NavigationSplitView(columnVisibility: $columns) {
                        SidebarView().navigationSplitViewColumnWidth(min: 280, ideal: 320, max: 400)
                    } detail: {
                        NavigationStack(path: $s.path) {
                            VStack(spacing: 12) {
                                BHIcon(name: "user", size: 44).foregroundStyle(Theme.text3)
                                Text("Pick a Bot").font(.title3.weight(.medium)).foregroundStyle(Theme.text2)
                            }
                            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
                            .toolbar(.hidden, for: .navigationBar)
                            .navigationDestination(for: NavDestination.self) { DestinationView(dest: $0) }
                        }
                        // Files for the open Bot chat; on the stack (not ChatView) so the pane survives chat switches.
                        .inspector(isPresented: Binding(get: { files != nil && inspector }, set: { inspector = $0 })) {
                            Group { if let files { FilesView(agentId: files) } }.inspectorColumnWidth(min: 280, ideal: 340, max: 420)
                        }
                    }
                    }
                } else {
                    NavigationStack(path: $s.path) {
                        SidebarView()
                            .navigationDestination(for: NavDestination.self) { DestinationView(dest: $0) }
                    }
                    .safeAreaInset(edge: .top, spacing: 0) { ConnectionBannerView() }
                }
            }
            .onAppear { state.split = split }
            .onChange(of: split) { _, v in state.split = v }
            .sheet(item: $s.screen) { route in ScreenView(agentId: route.id) }
            .sheet(item: $s.terminals) { route in
                if let source = terminalSource(route.id) {
                    TerminalsPanel(agentId: route.id, source: source) { state.terminals = nil }
                }
            }
            .sheet(isPresented: $s.showPairing) { PairingView() }
            FloatingWindow(shown: state.talk != nil && !state.locked, full: !state.talkMinimized) {
                if let t = state.talk {
                    TalkView(agentId: t.id).id(t.id)
                        .padding(.top, state.talkMinimized ? 4 : 0)
                        .environment(state)
                        .preferredColorScheme(Appearance.scheme(Appearance.theme))
                }
            }
            .frame(width: 0, height: 0)
            if state.locked && state.phase == .ready { LockView() }
        }
        .overlay(alignment: .bottom) {
            if let t = state.toast {
                Text(t).font(.footnote.weight(.medium)).padding(.horizontal, 16).padding(.vertical, 8)
                    .card(Theme.surface2, radius: Theme.radiusLg).padding(.bottom, 90)
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: state.toast)
        .animation(.easeInOut(duration: 0.2), value: state.talk)
    }

    private func terminalSource(_ id: String) -> TerminalSource? {
        #if DEBUG
        if id == "preview" { return PreviewTerminalSource() }
        #endif
        return state.api
    }
}

struct ConnectionBannerView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        if let m = state.creds == nil ? "Not connected" : state.banner.message {
            let pair = state.creds == nil || state.banner == .unpaired
            HStack(spacing: 8) {
                Image(systemName: pair ? "link.badge.plus" : "wifi.exclamationmark")
                Text(m).font(.footnote.weight(.medium))
                Spacer()
                if pair { Button(state.creds == nil ? "Pair" : "Pair again") { state.showPairing = true }.font(.footnote.weight(.semibold)) }
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            .foregroundStyle(Theme.warn)
            .background(Theme.warn.opacity(Theme.statusTint))
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.border).frame(height: 0.5) }
        }
    }
}

struct LockView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            VStack(spacing: 16) {
                BHIcon(name: "lock", size: 44).foregroundStyle(Theme.text3)
                Text("Boathouse is locked").font(.headline)
                Button("Unlock") { Task { if await Lock.authenticate() { state.locked = false } } }.buttonStyle(AccentButtonStyle())
            }
        }
        .task { if await Lock.authenticate() { state.locked = false } }
    }
}
