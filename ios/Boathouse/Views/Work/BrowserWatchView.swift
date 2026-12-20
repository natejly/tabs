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

/// The simulator on the Mac, from the phone (P65): about one picture a second, tap and drag go back. Needs "Let a paired phone use devices" on the Mac.
/// It stops when it goes off screen, because the picture can show anything on the simulator.
struct DeviceWatchView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var sims: [DeviceSim] = []
    @State private var pick: String?
    @State private var png: UIImage?
    @State private var note: String?
    @State private var start: CGPoint?

    var body: some View {
        NavigationStack {
            VStack(spacing: 8) {
                if sims.count > 1 {
                    Picker("Simulator", selection: Binding(get: { pick ?? sims[0].udid }, set: { pick = $0 })) { ForEach(sims) { Text($0.name).tag($0.udid) } }.pickerStyle(.menu)
                }
                if let png {
                    GeometryReader { geo in
                        Image(uiImage: png).resizable().scaledToFit().frame(width: geo.size.width, height: geo.size.height)
                            .contentShape(Rectangle())
                            .gesture(DragGesture(minimumDistance: 0).onChanged { if start == nil { start = $0.startLocation } }.onEnded { v in
                                let a = start ?? v.startLocation; start = nil
                                send(a, v.location, in: geo.size, image: png.size)
                            })
                    }
                } else {
                    Spacer(); if let note { Text(note).foregroundStyle(Theme.warn).padding() } else { ProgressView() }; Spacer()
                }
                HStack { Button("Home") { if let u = pick ?? sims.first?.udid { Task { try? await state.api?.deviceInput(u, .home) } } } }.padding(.bottom, 6)
            }
            .navigationTitle(sims.first(where: { $0.udid == (pick ?? sims.first?.udid) })?.name ?? "Simulator").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
        .task {
            while !Task.isCancelled {
                guard let api = state.api else { return }
                do {
                    if sims.isEmpty { let r = try await api.deviceSims(); sims = r.sims; pick = pick ?? r.opened ?? r.sims.first?.udid; if sims.isEmpty { note = "No simulator is open on the Mac." } }
                    if let u = pick ?? sims.first?.udid, let d = try await api.deviceFrame(u).png, let img = UIImage(data: d) { png = img; note = nil }
                } catch { note = Visibility.errorText(error.localizedDescription) }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    /// The picture is letterboxed inside `box`; positions are turned into fractions of the picture itself.
    private func send(_ a: CGPoint, _ b: CGPoint, in box: CGSize, image: CGSize) {
        guard let u = pick ?? sims.first?.udid, image.width > 0, image.height > 0 else { return }
        let s = min(box.width / image.width, box.height / image.height), w = image.width * s, h = image.height * s
        let ox = (box.width - w) / 2, oy = (box.height - h) / 2
        func f(_ p: CGPoint) -> (Double, Double) { (Double((p.x - ox) / w), Double((p.y - oy) / h)) }
        let (fa, fb) = (f(a), f(b))
        let moved = hypot(fa.0 - fb.0, fa.1 - fb.1) > 0.03
        let input: DeviceInput = moved ? .swipe(from: fa, to: fb) : .tap(fb.0, fb.1)
        Task { try? await state.api?.deviceInput(u, input) }
    }
}

/// The device button above the composer: shown only while a simulator is open and the Mac lets this phone use devices (otherwise the call fails and nothing shows).
struct DeviceButton: View {
    @Environment(AppState.self) private var state
    @State private var available = false
    @State private var open = false

    var body: some View {
        Group {
            if available {
                Button { open = true } label: { Label("Simulator", systemImage: "iphone") }.font(.footnote.weight(.medium)).buttonStyle(.bordered).controlSize(.small)
                    .fullScreenCover(isPresented: $open) { DeviceWatchView() }
            }
        }
        .task { if let r = try? await state.api?.deviceSims() { available = !r.sims.isEmpty } }
    }
}
