import BoathouseKit
import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var state

    var body: some View {
        @Bindable var s = state
        ZStack {
            Theme.bg.ignoresSafeArea()
            switch state.phase {
            case .unpaired:
                PairingView()
            case .ready:
                NavigationStack(path: $s.path) {
                    SidebarView()
                        .navigationDestination(for: NavDestination.self) { DestinationView(dest: $0) }
                }
                .safeAreaInset(edge: .top, spacing: 0) { ConnectionBannerView() }
                .sheet(item: $s.screen) { route in ScreenView(agentId: route.id) }
                .sheet(item: $s.talk) { route in TalkView(agentId: route.id) }
                .sheet(isPresented: $s.showPairing) { PairingView(asSheet: true) }
            }
            if state.locked && state.phase == .ready { LockView() }
        }
        .overlay(alignment: .bottom) {
            if let t = state.toast {
                Text(t).font(.footnote.weight(.medium)).padding(.horizontal, 14).padding(.vertical, 10)
                    .card(Theme.surface2, radius: 20).padding(.bottom, 90)
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: state.toast)
    }
}

struct ConnectionBannerView: View {
    @Environment(AppState.self) private var state
    var body: some View {
        if let m = state.banner.message {
            HStack(spacing: 8) {
                Image(systemName: state.banner == .unpaired ? "link.badge.plus" : "wifi.exclamationmark")
                Text(m).font(.footnote.weight(.medium))
                Spacer()
                if state.banner == .unpaired { Button("Pair again") { state.showPairing = true }.font(.footnote.weight(.semibold)) }
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            .foregroundStyle(Theme.warn)
            .background(Theme.warn.opacity(0.14))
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
                Image(systemName: "lock.fill").font(.largeTitle).foregroundStyle(Theme.text3)
                Text("Boathouse is locked").font(.headline)
                Button("Unlock") { Task { if await Lock.authenticate() { state.locked = false } } }.buttonStyle(AccentButtonStyle())
            }
        }
        .task { if await Lock.authenticate() { state.locked = false } }
    }
}
