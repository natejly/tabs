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
                    PendingStrip()
                    NavigationSplitView(columnVisibility: $columns) {
                        SidebarView().navigationSplitViewColumnWidth(min: 280, ideal: 320, max: 400)
                    } detail: {
                        NavigationStack(path: $s.path) {
                            VStack(spacing: 12) {
                                Image(systemName: "person.crop.circle").font(.largeTitle).foregroundStyle(Theme.text3)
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
                        PendingStrip()
                        NavigationStack(path: $s.path) {
                            SidebarView()
                                .navigationDestination(for: NavDestination.self) { DestinationView(dest: $0) }
                        }
                    }
                }
            }
            .onAppear { state.split = split }
            .onChange(of: split) { _, v in state.split = v }
            .fullScreenCover(item: $s.screen) { route in ScreenView(agentId: route.id) }
            .sheet(item: $s.terminals) { route in
                if let source = terminalSource(route.id) {
                    TerminalsPanel(agentId: route.id, source: source, limited: state.limited) { state.terminals = nil }
                }
            }
            .sheet(isPresented: $s.showPairing) { PairingView() }
            .sheet(isPresented: $s.showQueue) { PendingQueueSheet() }
            .alert("Pair this phone?", isPresented: Binding(get: { state.pendingLink != nil && !state.locked && !state.showPairing }, set: { if !$0 { state.cancelPendingLink() } })) {
                Button("Pair") { state.confirmPendingLink() }
                Button("Cancel", role: .cancel) { state.cancelPendingLink() }
            } message: { Text(Self.pairMessage(state.pendingLink)) }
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
        .confirmationDialog("Start a call?", isPresented: Binding(get: { state.askTalk && !state.locked }, set: { if !$0 { state.askTalk = false } }), titleVisibility: .visible) {
            Button("Start call") { state.confirmTalk() }
            Button("Cancel", role: .cancel) { state.dropPendingTalk() }
        } message: {
            Text("A link asked to open the microphone and talk to your Bot.")
        }
        .overlay(alignment: .bottom) { ToastView(text: state.toast) }
        .onChange(of: state.toast) { _, t in if let t { UIAccessibility.post(notification: .announcement, argument: t) } }
    }

    /// Names every server a link would pair with, so the owner sees where this phone's name and messages would go.
    static func pairMessage(_ link: DeepLink?) -> String {
        let targets = link?.pairingTargets ?? []
        let rows = targets.prefix(5).map { t in t.name.map { n in "\(n) (\(t.host))" } ?? t.host }.joined(separator: "\n")
        return "A link asks to pair this phone with:\n\(rows)\(targets.count > 5 ? "\nand \(targets.count - 5) more" : "")\nOnly continue if you started this from your own computer."
    }

    private func terminalSource(_ id: String) -> TerminalSource? {
        #if DEBUG
        if id == "preview" { return PreviewTerminalSource() }
        #endif
        return state.api
    }
}

/// The one-line notice over every screen. Its fade is its own: on the root it would animate whatever else changed at that moment.
struct ToastView: View {
    let text: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        ZStack {
            if let text {
                Text(text).font(.footnote.weight(.medium)).padding(.horizontal, 16).padding(.vertical, 8)
                    .card(Theme.surface2, radius: Theme.radiusLg).padding(.bottom, 90)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : Motion.easeOut(Motion.snap), value: text)
    }
}

/// "N need you" on every screen but Home (Home shows the waiting Bots itself): its own row under the banner, opens the whole queue.
struct PendingStrip: View {
    @Environment(AppState.self) private var state
    var body: some View {
        if state.phase == .ready, state.approvalBadge > 0, !state.path.isEmpty {
            Button { state.showQueue = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "hand.raised.fill")
                    Text("\(state.approvalBadge) need\(state.approvalBadge == 1 ? "s" : "") you").font(.footnote.weight(.semibold))
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold))
                }
                .padding(.horizontal, Metrics.gutter).frame(minHeight: Metrics.tap).foregroundStyle(Theme.warn)
                .background(Theme.warn.opacity(Theme.statusTint)).overlay(alignment: .bottom) { Rectangle().fill(Theme.border).frame(height: 0.5) }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityLabel("\(state.approvalBadge) approvals waiting. Open the queue.")
        }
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
                    Text(m ?? "").font(.caption.weight(.medium)).lineLimit(2)
                    Spacer(minLength: 4)
                    if pair { Button { state.showPairing = true } label: { Text(state.creds == nil ? "Pair" : "Pair again").tapTarget() }.font(.footnote.weight(.semibold)) }
                    if state.banner.isUnreachable {
                        Button { state.retryNow() } label: { Text("Retry now").tapTarget() }.font(.caption.weight(.semibold)).fixedSize().layoutPriority(1)
                        if !others.isEmpty {
                            Menu { Section("Switch backend") { ForEach(others, id: \.url) { c in Button(c.displayName) { state.switchServer(to: c) } } } } label: { Image(systemName: "arrow.left.arrow.right").tapTarget() }.accessibilityLabel("Switch backend")
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 4).frame(minHeight: Metrics.tap)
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
                Image(systemName: "lock.fill").font(.largeTitle).foregroundStyle(Theme.text3)
                Text("Boathouse is locked").font(.headline)
                Button("Unlock") { Task { if await Lock.authenticate() { state.locked = false } } }.buttonStyle(AccentButtonStyle())
            }
        }
        .task { if await Lock.authenticate() { state.locked = false } }
    }
}
