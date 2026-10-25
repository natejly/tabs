import BoathouseKit
import SwiftUI

/// The Bot's screen on the phone: JPEG frames, tap, scroll, and type. Take control pauses the Bot; Hand back can leave a note.
struct ScreenView: View {
    @Environment(AppState.self) private var state
    @Environment(\.scenePhase) private var scene
    let agentId: String
    @State private var info: DisplayInfo?
    @State private var image: UIImage?
    @State private var note = ""
    @State private var typed = ""
    @State private var err: String?
    @State private var password = false
    @State private var misses = 0
    #if DEBUG
    @State private var previewControl = false
    private var preview: Bool { agentId == "preview" }
    #else
    private var preview: Bool { false }
    #endif

    private var controlling: Bool {
        #if DEBUG
        if preview { return previewControl }
        #endif
        return info?.control == true
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                ZStack {
                    Theme.bg
                    if let image {
                        GeometryReader { geo in
                            Image(uiImage: image).resizable().scaledToFit()
                                .frame(width: geo.size.width, height: geo.size.height)
                                .contentShape(Rectangle())
                                .gesture(DragGesture(minimumDistance: 0).onEnded { g in
                                    guard controlling, let api = state.api else { return }
                                    let w = info?.width ?? 1280, h = info?.height ?? 800
                                    let dx = g.translation.width, dy = g.translation.height
                                    if let dir = ScreenScroll.direction(dx: dx, dy: dy),
                                       let p = TapPoint.map(viewX: g.startLocation.x, viewY: g.startLocation.y, viewW: geo.size.width, viewH: geo.size.height, screenW: w, screenH: h) {
                                        password = false
                                        Task { try? await api.displayInput(agentId, DisplayInputBody(type: "scroll", x: p.x, y: p.y, dir: dir, amount: ScreenScroll.amount(dx: dx, dy: dy))) }
                                        return
                                    }
                                    guard let p = TapPoint.map(viewX: g.location.x, viewY: g.location.y, viewW: geo.size.width, viewH: geo.size.height, screenW: w, screenH: h) else { return }
                                    password = false
                                    Task { try? await api.displayInput(agentId, DisplayInputBody(type: "click", x: p.x, y: p.y)) }
                                })
                        }
                    } else {
                        VStack(spacing: 8) {
                            ProgressView()
                            Text(info?.display == "asleep" ? "Asleep" : "Connecting…").font(.footnote).foregroundStyle(Theme.text3)
                            if let hint = info?.imageHint { Text(hint).font(.caption).foregroundStyle(Theme.text3).multilineTextAlignment(.center) }
                            if info?.display == "asleep" { Button("Wake") { Task { await wake() } }.buttonStyle(AccentButtonStyle()) }
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.black, in: RoundedRectangle(cornerRadius: 12))
                if controlling {
                    Text("You're in control. The Bot is paused.").font(.footnote).foregroundStyle(Theme.accent)
                    TextField("Note for the Bot (optional)", text: $note).textFieldStyle(.roundedBorder)
                    Button("Hand back") { Task { await setControl(false) } }.buttonStyle(AccentButtonStyle())
                    if password {
                        Text(PasswordType.refusal).font(.caption).foregroundStyle(Theme.warn)
                    }
                    HStack {
                        TextField("Type", text: $typed).textFieldStyle(.roundedBorder)
                            .accessibilityLabel("Type")
                            .disabled(password)
                        Button("Send") { Task { await sendKeys() } }.buttonStyle(AccentButtonStyle(filled: false))
                            .disabled(password)
                    }
                } else {
                    Button("Take control") { Task { await setControl(true) } }.buttonStyle(AccentButtonStyle())
                }
                if let err, !PasswordType.blocked(err) { Text(err).font(.caption).foregroundStyle(Theme.bad) }
            }
            .padding(16)
            .background(Theme.bg)
            .navigationTitle("Bot's computer")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { state.screen = nil } } }
        }
        .task(id: "\(scene)-\(state.cellular)") { await frames() }
        .task {
            if state.takeScreen { state.takeScreen = false; await setControl(true) }
        }
    }

    private func frames() async {
        guard scene == .active else { return }
        while !Task.isCancelled, scene == .active {
            guard let api = state.api, let pace = ScreenPace.pace(foreground: true, cellular: state.cellular) else { return }
            do {
                let d = try await api.display(agentId)
                info = d
                if d.display == "ready" {
                    let data = try await api.displayFrame(agentId, pace: pace)
                    if let jpeg = JpegFrames.latest(data), let img = UIImage(data: jpeg) { image = img; misses = 0; err = nil }
                    else { misses += 1; if misses >= 10 { err = "The Bot's computer isn't sending a picture. Try again, or reset it in Settings." } }
                }
            } catch { if !Task.isCancelled { err = error.localizedDescription } }
            try? await Task.sleep(nanoseconds: ScreenPace.intervalNs(cellular: state.cellular))
        }
    }

    private func wake() async {
        do { info = try await state.api?.wakeDisplay(agentId); err = nil } catch { err = error.localizedDescription }
    }

    private func setControl(_ on: Bool) async {
        #if DEBUG
        if preview { previewControl = on; return }
        #endif
        do {
            let n = note.trimmingCharacters(in: .whitespacesAndNewlines)
            let r = try await state.api?.setDisplayControl(agentId, on: on, note: on ? nil : (n.isEmpty ? nil : n))
            if !on { note = "" }
            if var d = info, let r { d.control = r.control; info = d }
            err = nil
        } catch { err = error.localizedDescription }
    }

    private func sendKeys() async {
        let text = typed
        guard !text.isEmpty, controlling, !password else { return }
        typed = ""
        do { try await state.api?.displayInput(agentId, DisplayInputBody(type: "type", text: text)) }
        catch {
            let message = error.localizedDescription
            if PasswordType.blocked(message) { password = true; typed = text }
            err = message
        }
    }
}
