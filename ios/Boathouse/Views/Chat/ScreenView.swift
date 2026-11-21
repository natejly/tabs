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
    @State private var full = false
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
                        ZoomablePicture(image: image, onGesture: gesture)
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
                .background(Color.black, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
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
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { state.screen = nil } }
                if image != nil {
                    ToolbarItem(placement: .primaryAction) {
                        Button { full = true } label: { Image(systemName: "arrow.up.left.and.arrow.down.right") }
                            .accessibilityLabel("Full screen")
                    }
                }
            }
        }
        .fullScreenCover(isPresented: $full) {
            ZStack(alignment: .topTrailing) {
                Color.black.ignoresSafeArea()
                if let image { ZoomablePicture(image: image, onGesture: gesture) }
                Button { full = false } label: { Image(systemName: "arrow.down.right.and.arrow.up.left").padding(12).background(.ultraThinMaterial, in: Circle()) }
                    .accessibilityLabel("Exit full screen").padding(16)
            }
        }
        .task(id: "\(scene)-\(state.cellular)") { await frames() }
        .task {
            if state.takeScreen { state.takeScreen = false; await setControl(true) }
        }
    }

    /// A drag on the picture, already mapped back to unzoomed view space: scroll if it travelled, else click.
    private func gesture(start: CGPoint, end: CGPoint, size: CGSize) {
        guard controlling, let api = state.api else { return }
        let w = info?.width ?? 1280, h = info?.height ?? 800
        let dx = end.x - start.x, dy = end.y - start.y
        if let dir = ScreenScroll.direction(dx: dx, dy: dy),
           let p = TapPoint.map(viewX: start.x, viewY: start.y, viewW: size.width, viewH: size.height, screenW: w, screenH: h) {
            password = false
            Task { try? await api.displayInput(agentId, DisplayInputBody(type: "scroll", x: p.x, y: p.y, dir: dir, amount: ScreenScroll.amount(dx: dx, dy: dy))) }
            return
        }
        guard let p = TapPoint.map(viewX: end.x, viewY: end.y, viewW: size.width, viewH: size.height, screenW: w, screenH: h) else { return }
        password = false
        Task { try? await api.displayInput(agentId, DisplayInputBody(type: "click", x: p.x, y: p.y)) }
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
                    if let img = await Task.detached(priority: .userInitiated, operation: { JpegFrames.latest(data).flatMap { UIImage(data: $0)?.preparingForDisplay() } }).value { image = img; misses = 0; err = nil }
                    else { misses += 1; if misses >= 10 { err = "The Bot's computer isn't sending a picture. Try again, or reset it in Settings." } }
                }
            } catch { if !Task.isCancelled { err = Visibility.errorText(error.localizedDescription) } }
            try? await Task.sleep(nanoseconds: ScreenPace.intervalNs(cellular: state.cellular))
        }
    }

    private func wake() async {
        do { info = try await state.api?.wakeDisplay(agentId); err = nil } catch { err = Visibility.errorText(error.localizedDescription) }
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
        } catch { err = Visibility.errorText(error.localizedDescription) }
    }

    private func sendKeys() async {
        let text = typed
        guard !text.isEmpty, controlling, !password else { return }
        typed = ""
        do { try await state.api?.displayInput(agentId, DisplayInputBody(type: "type", text: text)) }
        catch {
            let message = error.localizedDescription
            if PasswordType.blocked(message) { password = true; typed = text }
            err = Visibility.errorText(message)
        }
    }
}

/// The frame with pinch-zoom (1x-5x) and one-finger pan while zoomed. Taps and swipes come back through `onGesture`
/// mapped to the unzoomed fit-view space, so `TapPoint.map` stays correct at any zoom or pan.
private struct ZoomablePicture: View {
    let image: UIImage
    let onGesture: (_ start: CGPoint, _ end: CGPoint, _ size: CGSize) -> Void
    @State private var scale: CGFloat = 1
    @State private var base: CGFloat = 1
    @State private var pan: CGSize = .zero
    @State private var panBase: CGSize = .zero

    private func clamp(_ o: CGSize, _ s: CGFloat, _ size: CGSize) -> CGSize {
        let mx = size.width * (s - 1) / 2, my = size.height * (s - 1) / 2
        return CGSize(width: min(mx, max(-mx, o.width)), height: min(my, max(-my, o.height)))
    }
    /// Inverse of scaleEffect(scale, center) + offset(pan).
    private func unzoom(_ p: CGPoint, _ size: CGSize) -> CGPoint {
        let c = CGPoint(x: size.width / 2, y: size.height / 2)
        return CGPoint(x: (p.x - c.x - pan.width) / scale + c.x, y: (p.y - c.y - pan.height) / scale + c.y)
    }

    var body: some View {
        GeometryReader { geo in
            let size = geo.size
            Image(uiImage: image).resizable().scaledToFit()
                .frame(width: size.width, height: size.height)
                .scaleEffect(scale).offset(pan)
                .frame(width: size.width, height: size.height)
                .clipped()
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 0)
                    .onChanged { g in
                        if scale > 1, hypot(g.translation.width, g.translation.height) > 10 {
                            pan = clamp(CGSize(width: panBase.width + g.translation.width, height: panBase.height + g.translation.height), scale, size)
                        }
                    }
                    .onEnded { g in
                        if scale > 1, hypot(g.translation.width, g.translation.height) > 10 { panBase = pan; return }
                        onGesture(unzoom(g.startLocation, size), unzoom(g.location, size), size)
                    })
                .simultaneousGesture(MagnifyGesture()
                    .onChanged { v in
                        scale = min(5, max(1, base * v.magnification))
                        pan = clamp(pan, scale, size)
                    }
                    .onEnded { _ in
                        base = scale; pan = clamp(pan, scale, size); panBase = pan
                    })
        }
    }
}
