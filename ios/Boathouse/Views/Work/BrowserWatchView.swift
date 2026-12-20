import BoathouseKit
import SwiftUI

/// Watch a Bot's browser tab from the phone (P05c), read only: one picture about every second and the address, no taps go back.
/// Needs "Let a paired phone watch Bot browsers" on the Mac. The picture can show a page the owner is signed in to, so the view stops when it goes off screen.
struct BrowserWatchListView: View {
    @Environment(AppState.self) private var state
    @State private var browsers: [BotBrowser] = []
    @State private var note: String?
    @State private var loaded = false

    var body: some View {
        List {
            if let note { Section { Text(note).font(.footnote).foregroundStyle(Theme.warn) } }
            ForEach(browsers) { b in
                NavigationLink { BrowserWatchView(browser: b) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(b.name.isEmpty ? "Bot" : b.name).font(.body.weight(.medium))
                        Text(b.title.isEmpty ? b.url : b.title).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
                    }
                }
            }
            if browsers.isEmpty && loaded && note == nil { Section { Text("No Bot has a browser open.").foregroundStyle(Theme.text3) } }
        }
        .navigationTitle("Bot browsers").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
    }
    private func load() async {
        guard let api = state.api else { return }
        defer { loaded = true }
        do { browsers = try await api.botBrowsers(); note = nil } catch { note = Visibility.errorText(error.localizedDescription) }
    }
}

struct BrowserWatchView: View {
    @Environment(AppState.self) private var state
    let browser: BotBrowser
    @State private var frame: BrowserFrame?
    @State private var note: String?

    var body: some View {
        VStack(spacing: 0) {
            Text(frame?.url ?? browser.url).font(.caption.monospaced()).foregroundStyle(Theme.text3).lineLimit(1).truncationMode(.middle)
                .padding(.horizontal, 12).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading).background(Theme.bg)
            if let d = frame?.jpeg, let img = UIImage(data: d) {
                Image(uiImage: img).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.black.opacity(0.05))
            } else {
                Spacer(); if let note { Text(note).foregroundStyle(Theme.warn).padding() } else { ProgressView() }; Spacer()
            }
            Text("Watching only. Take over from the Mac.").font(.caption2).foregroundStyle(Theme.text3).padding(6)
        }
        .navigationTitle(browser.name.isEmpty ? "Browser" : browser.name).navigationBarTitleDisplayMode(.inline)
        .task {
            while !Task.isCancelled {
                guard let api = state.api else { return }
                do { frame = try await api.botBrowserFrame(browser.agentId); note = nil } catch { note = Visibility.errorText(error.localizedDescription) }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }
}
