import BoathouseKit
import SwiftUI

/// The Bot's screen on the phone: JPEG frames, tap, and type. Take control pauses the Bot; Hand back can leave a note.
struct ScreenView: View {
    @Environment(AppState.self) private var state
    @Environment(\.scenePhase) private var scene
    let agentId: String
    @State private var info: DisplayInfo?
    @State private var image: UIImage?
    @State private var note = ""
    @State private var typed = ""
    @State private var err: String?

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
                                    guard info?.control == true, let api = state.api else { return }
                                    let w = info?.width ?? 1280, h = info?.height ?? 800
                                    guard let p = TapPoint.map(viewX: g.location.x, viewY: g.location.y, viewW: geo.size.width, viewH: geo.size.height, screenW: w, screenH: h) else { return }
                                    Task { try? await api.displayInput(agentId, DisplayInputBody(type: "click", x: p.x, y: p.y)) }
                                })
                        }
                    } else {
                        VStack(spacing: 8) {
                            ProgressView()
                            Text(info?.display == "asleep" ? "Asleep" : "Connecting…").font(.footnote).foregroundStyle(Theme.text3)
                            if info?.display == "asleep" { Button("Wake") { Task { await wake() } }.buttonStyle(AccentButtonStyle()) }
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.black, in: RoundedRectangle(cornerRadius: 12))
                if info?.control == true {
                    Text("You're in control. The Bot is paused.").font(.footnote).foregroundStyle(Theme.accent)
                    TextField("Note for the Bot (optional)", text: $note).textFieldStyle(.roundedBorder)
                    Button("Hand back") { Task { await setControl(false) } }.buttonStyle(AccentButtonStyle())
                    HStack {
                        TextField("Type", text: $typed).textFieldStyle(.roundedBorder)
                        Button("Send") { Task { await sendKeys() } }.buttonStyle(AccentButtonStyle(filled: false))
                    }
                } else {
                    Button("Take control") { Task { await setControl(true) } }.buttonStyle(AccentButtonStyle())
                }
                if let err { Text(err).font(.caption).foregroundStyle(Theme.bad) }
            }
            .padding(16)
            .background(Theme.bg)
            .navigationTitle("Screen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { state.screen = nil } } }
        }
        .task(id: scene) { await frames() }
        .task {
            if state.takeScreen { state.takeScreen = false; await setControl(true) }
        }
    }

    private func frames() async {
        while !Task.isCancelled {
            guard let api = state.api else { return }
            let slow = scene != .active
            do {
                let d = try await api.display(agentId)
                info = d
                if d.display == "ready" {
                    let data = try await api.displayFrame(agentId, slow: slow)
                    if let jpeg = JpegFrames.split(data).last, let img = UIImage(data: jpeg) { image = img }
                    err = nil
                }
            } catch { if !Task.isCancelled { err = error.localizedDescription } }
            try? await Task.sleep(nanoseconds: slow ? 2_000_000_000 : 500_000_000)
        }
    }

    private func wake() async {
        do { info = try await state.api?.wakeDisplay(agentId); err = nil } catch { err = error.localizedDescription }
    }

    private func setControl(_ on: Bool) async {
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
        guard !text.isEmpty, info?.control == true else { return }
        typed = ""
        do { try await state.api?.displayInput(agentId, DisplayInputBody(type: "type", text: text)) } catch { err = error.localizedDescription }
    }
}
