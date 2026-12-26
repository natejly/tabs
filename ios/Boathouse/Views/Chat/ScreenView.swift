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
            picture
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.black.ignoresSafeArea()) // the viewer's surround, in every theme
                .safeAreaInset(edge: .bottom, spacing: 0) { controls }
                .navigationTitle("Bot's computer")
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(Color.black, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
                .toolbarColorScheme(.dark, for: .navigationBar)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button { state.screen = nil } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
                    }
                    ToolbarItem(placement: .principal) {
                        HStack(spacing: Metrics.gap) {
                            BotCrewmate(agent: state.agent(agentId), size: Metrics.headerAvatar, still: true).accessibilityHidden(true)
                            Text(state.name(of: agentId)).font(.headline).lineLimit(1)
                        }
                    }
                }
        }
        .task(id: "\(scene)-\(state.cellular)") { await frames() }
        .task {
            if state.takeScreen { state.takeScreen = false; await setControl(true) }
        }
    }

    @ViewBuilder private var picture: some View {
        if let image {
            ZoomablePicture(image: image, onGesture: gesture)
        } else {
            VStack(spacing: Metrics.gap) {
                // "unavailable" stays so until something changes on the server: say so (the hint below has the reason), do not spin.
                if info?.display != "unavailable" { ProgressView().tint(.white) }
                Text(info?.display == "asleep" ? "Asleep" : info?.display == "unavailable" ? "This Bot's screen is not available." : "Connecting…").font(.footnote).foregroundStyle(Color.white.opacity(0.7))
                if let hint = info?.imageHint { Text(hint).font(.caption).foregroundStyle(Color.white.opacity(0.7)).multilineTextAlignment(.center) }
                // White on the black surround: a light theme's accent would vanish into it.
                if info?.display == "asleep" { Button("Wake") { Task { await wake() } }.buttonStyle(AccentButtonStyle(tone: .white, fg: .black)) }
            }
            .padding(Metrics.gutter)
        }
    }

    private var controls: some View {
        VStack(spacing: Metrics.inner) {
            if controlling {
                Text("You're in control. The Bot is paused.").font(.footnote).foregroundStyle(Theme.text)
                TextField("Note for the Bot (optional)", text: $note).modifier(ScreenField())
                Button { Task { await setControl(false) } } label: { Text("Hand back").frame(maxWidth: .infinity) }
                    .buttonStyle(AccentButtonStyle())
                if password {
                    Text(PasswordType.refusal).font(.caption).foregroundStyle(Theme.warn)
                }
                HStack(spacing: Metrics.gap) {
                    TextField("Type", text: $typed).modifier(ScreenField())
                        .accessibilityLabel("Type")
                        .disabled(password)
                    Button("Send") { Task { await sendKeys() } }.buttonStyle(AccentButtonStyle(filled: false))
                        .disabled(password)
                }
            } else {
                Button { Task { await setControl(true) } } label: { Text("Take control").frame(maxWidth: .infinity) }
                    .buttonStyle(AccentButtonStyle())
            }
            if let err, !PasswordType.blocked(err) { Text(err).font(.caption).foregroundStyle(Theme.bad) }
        }
        .padding(Metrics.gutter)
        .frame(maxWidth: .infinity)
        .background(.regularMaterial)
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

private struct ScreenField: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(.horizontal, Metrics.inner).frame(minHeight: Metrics.tap).card(Theme.surface, radius: Metrics.inner)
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
