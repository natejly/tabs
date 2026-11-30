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
                    // Its own row above the stack (not a safeAreaInset: Home's header inset drew over it). The stack, and every screen in it, starts below.
                    VStack(spacing: 0) {
                        ConnectionBannerView()
                        NavigationStack(path: $s.path) {
                            SidebarView()
                                .navigationDestination(for: NavDestination.self) { DestinationView(dest: $0) }
                        }
                    }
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
            .sheet(isPresented: $s.showQueue) { PendingQueueSheet() }
            if state.locked && state.phase == .ready { LockView() }
        }
        .overlay(alignment: .topTrailing) {
            // Reachable from anywhere: the Home screen shows the cards itself, every other screen gets this badge.
            if state.phase == .ready, state.approvalBadge > 0, !state.path.isEmpty || state.split {
                Button { state.showQueue = true } label: {
                    Label("\(state.approvalBadge) need\(state.approvalBadge == 1 ? "s" : "") you", systemImage: "hand.raised.fill")
                        .font(.footnote.weight(.semibold)).padding(.horizontal, 12).padding(.vertical, 7)
                        .background(Theme.warn, in: Capsule()).foregroundStyle(Theme.onMate)
                }
                .padding(.top, 56).padding(.trailing, 12)
                .accessibilityLabel("\(state.approvalBadge) approvals waiting. Open the queue.")
            }
        }
        .overlay(alignment: .bottom) {
            if let t = state.toast {
                Text(t).font(.footnote.weight(.medium)).padding(.horizontal, 16).padding(.vertical, 8)
                    .card(Theme.surface2, radius: Theme.radiusLg).padding(.bottom, 90)
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: state.toast)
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
        if state.creds == nil || state.banner != .none {
            let pair = state.creds == nil || state.banner == .unpaired
            let others = state.servers.filter { $0.url != state.creds?.url }
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                let left = state.retryAt.map { Int(ceil($0.timeIntervalSince(ctx.date))) }
                let m = state.creds == nil ? "Not connected" : state.banner.message(server: state.serverName, retryIn: left)
                HStack(spacing: 8) {
                    Image(systemName: pair ? "link.badge.plus" : "wifi.exclamationmark")
                    Text(m ?? "").font(.caption.weight(.medium)).lineLimit(1).minimumScaleFactor(0.7).truncationMode(.tail)
                    Spacer(minLength: 4)
                    if pair { Button(state.creds == nil ? "Pair" : "Pair again") { state.showPairing = true }.font(.footnote.weight(.semibold)) }
                    if state.banner.isUnreachable {
                        Button("Retry now") { state.retryNow() }.font(.caption.weight(.semibold)).fixedSize().layoutPriority(1)
                        if !others.isEmpty {
                            Menu { Section("Switch backend") { ForEach(others, id: \.url) { c in Button(c.displayName) { state.switchServer(to: c) } } } } label: { Image(systemName: "arrow.left.arrow.right").frame(width: 32, height: 28) }.accessibilityLabel("Switch backend")
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
                .foregroundStyle(Theme.warn)
                .background(Theme.warn.opacity(Theme.statusTint), ignoresSafeAreaEdges: .top)
                .background(Theme.bg, ignoresSafeAreaEdges: .top)
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.border).frame(height: 0.5) }
            }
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
