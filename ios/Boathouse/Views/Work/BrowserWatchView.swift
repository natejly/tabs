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

/// One Bot's browser, live (P77): the screencast over a websocket, with Take control (needs "Let a paired phone take control of Bot browsers" on the Mac): taps, scrolling,
/// typing, the address bar, page dialogs, native select options, file chooser and "page copied text". Without control it only watches. Page text is shown as text only.
struct BrowserWatchView: View {
    @Environment(AppState.self) private var state
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let browser: BotBrowser
    @State private var socket: BrowserSocket?
    @State private var page = BrowserPageState()
    /// The server has said how the browser stands: before that, "not running" only means "not heard yet".
    @State private var heard = false
    @State private var frame: (w: Int, h: Int, image: UIImage)?
    @State private var linked = true
    @State private var dialog: (kind: BrowserDialogKind, message: String, prompt: String)?
    @State private var promptText = ""
    @State private var select: (multiple: Bool, options: [BrowserSelectOption])?
    @State private var picked: Set<Int> = []
    @State private var chooser: Bool?
    @State private var pickFiles = false
    @State private var typed = ""
    @State private var address = ""
    @State private var toast: String?
    @State private var note: String?
    @State private var asked = false

    private func send(_ m: BrowserClientMsg) { Task { await socket?.send(m) } }

    /// The ZStack stays while the notice comes and goes, so there is something to animate the fade.
    private var copiedNotice: some View {
        ZStack {
            if let toast { Text(toast).font(.footnote).padding(8).background(.thinMaterial, in: Capsule()).padding(.top, 48).transition(.opacity) }
        }
        .animation(reduceMotion ? nil : Motion.easeOut(Motion.snap), value: toast)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button { send(.nav("back", url: nil)) } label: { Image(systemName: "chevron.left") }.disabled(!page.held || !page.canBack)
                Button { send(.nav("forward", url: nil)) } label: { Image(systemName: "chevron.right") }.disabled(!page.held || !page.canForward)
                Button { send(.nav("reload", url: nil)) } label: { Image(systemName: "arrow.clockwise") }.disabled(!page.held)
                if page.held {
                    TextField("Address", text: $address).textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled().font(.caption.monospaced())
                        .onSubmit { send(.nav("go", url: address)) }
                } else {
                    Text(page.url.isEmpty ? browser.url : page.url).font(.caption.monospaced()).foregroundStyle(Theme.text3).lineLimit(1).truncationMode(.middle).frame(maxWidth: .infinity, alignment: .leading)
                }
                Button(page.held ? "Hand back" : "Take control") { asked = !page.held; note = nil; send(.control(on: !page.held)) }.font(.caption.weight(.semibold)).disabled(!page.running)
            }
            .padding(.horizontal, 12).padding(.vertical, 6).background(Theme.bg)
            GeometryReader { geo in
                ZStack {
                    Color.black.opacity(0.05)
                    if page.running, let f = frame {
                        Image(uiImage: f.image).resizable().scaledToFit().frame(width: geo.size.width, height: geo.size.height)
                            .contentShape(Rectangle())
                            .gesture(SpatialTapGesture().onEnded { t in
                                guard page.held, let p = BrowserFit.page(t.location, box: geo.size, page: CGSize(width: f.w, height: f.h)) else { return }
                                send(.tap(x: Double(p.x), y: Double(p.y), clicks: 1))
                            })
                            .gesture(DragGesture(minimumDistance: 12).onChanged { v in
                                guard page.held, let p = BrowserFit.page(v.startLocation, box: geo.size, page: CGSize(width: f.w, height: f.h)) else { return }
                                send(.wheel(x: Double(p.x), y: Double(p.y), dx: 0, dy: Double(-v.velocity.height / 20)))
                            })
                    } else if let note { Text(note).foregroundStyle(Theme.warn).padding() }
                    else if heard, !page.running { Text("This Bot has no browser open.").foregroundStyle(Theme.text3).padding() } // no picture will come: not a spinner
                    else { ProgressView() }
                }
            }
            if page.held {
                HStack {
                    TextField("Type into the page", text: $typed).textInputAutocapitalization(.never).autocorrectionDisabled().onSubmit { send(.text(typed)); send(.key("Enter", vk: 13)); typed = "" }
                    Button("Send") { send(.text(typed)); typed = "" }.disabled(typed.isEmpty)
                }.padding(.horizontal, 12).padding(.vertical, 6)
            }
            Text(footer).font(.caption2).foregroundStyle(Theme.text3).padding(6)
        }
        .overlay(alignment: .top) { copiedNotice }
        .navigationTitle(browser.name.isEmpty ? "Browser" : browser.name).navigationBarTitleDisplayMode(.inline)
        .alert(dialog?.kind == .beforeunload ? "Leave this page?" : "The page says", isPresented: Binding(get: { dialog != nil }, set: { _ in })) {
            if dialog?.kind == .prompt { TextField("", text: $promptText) }
            Button(dialog?.kind == .alert ? "OK" : "Accept") { send(.dialog(accept: true, text: dialog?.kind == .prompt ? promptText : nil)) }
            if dialog?.kind != .alert { Button("Cancel", role: .cancel) { send(.dialog(accept: false, text: nil)) } }
        } message: { Text(dialog?.message ?? "") }
        .sheet(isPresented: Binding(get: { select != nil }, set: { if !$0 { select = nil } })) {
            NavigationStack {
                List(Array((select?.options ?? []).enumerated()), id: \.offset) { i, o in
                    Button { if select?.multiple == true { if picked.contains(i) { picked.remove(i) } else { picked.insert(i) } } else { send(.pick([i])); select = nil } } label: {
                        HStack { Text(o.label); Spacer(); if picked.contains(i) { Image(systemName: "checkmark") } }
                    }.disabled(o.disabled)
                }
                .navigationTitle("Choose").navigationBarTitleDisplayMode(.inline)
                .toolbar { if select?.multiple == true { ToolbarItem(placement: .confirmationAction) { Button("Done") { send(.pick(picked.sorted())); select = nil } } } }
            }.presentationDetents([.medium])
        }
        .fileImporter(isPresented: $pickFiles, allowedContentTypes: [.item], allowsMultipleSelection: chooser == true) { r in
            guard case .success(let urls) = r, let api = state.api else { return send(.chooserCancel) }
            Task {
                for (i, u) in urls.prefix(20).enumerated() {
                    let ok = u.startAccessingSecurityScopedResource(); defer { if ok { u.stopAccessingSecurityScopedResource() } }
                    guard let d = try? Data(contentsOf: u) else { continue }
                    do { try await api.browserChooserFile(browser.agentId, name: u.lastPathComponent, data: d, last: i == min(urls.count, 20) - 1) } catch { note = Visibility.errorText(error.localizedDescription) }
                }
            }
        }
        .onAppear(perform: begin)
        .onDisappear { socket?.stop(); socket = nil } // the picture can show a signed-in page: nothing streams off screen
    }

    private var footer: String {
        if !linked { return "Reconnecting..." }
        if page.held { return "You are driving this browser. The Bot waits until you hand it back." }
        return note ?? "Watching. Take control to tap and type (needs the phone-control switch in Browser settings on the Mac)."
    }

    private func begin() {
        guard socket == nil, let api = state.api else { return }
        let s = BrowserSocket(open: { api.browserSocket(browser.agentId) }, onMsg: handle, onLink: { linked = $0 })
        socket = s
        s.start()
    }

    private func handle(_ m: BrowserServerMsg) {
        switch m {
        case .state(let p):
            page = p; heard = true
            if !p.held, asked { note = "The Mac did not hand over the browser. Turn on \"Let a paired phone take control of Bot browsers\"." } else { note = nil }
            if p.held { asked = false }
            if !address.contains("://") || !p.held { address = p.url }
        case .frame(let w, let h, let d): if let img = UIImage(data: d) { frame = (w, h, img) }
        case .dialog(let open, let kind, let message, let prompt): dialog = open ? (kind, message, prompt) : nil; promptText = prompt
        case .select(let multiple, let options): picked = Set(options.enumerated().filter { $0.element.selected }.map(\.offset)); select = (multiple, options)
        case .chooser(let open, let multiple): chooser = open ? multiple : nil; pickFiles = open
        case .copied(let t): UIPasteboard.general.string = t; toast = "Page copied text"; Task { try? await Task.sleep(for: .seconds(2)); toast = nil }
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
