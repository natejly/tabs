import BoathouseKit
import SwiftUI

/// Hands-free talk with this Bot. Words are transcribed on the phone, then this chat answers. Foreground only.
struct TalkView: View {
    @Environment(AppState.self) private var state
    @Environment(\.scenePhase) private var scene
    let agentId: String
    @State private var hands = HandsFree()
    @State private var baseline: Set<String> = []

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Image(systemName: hands.playing ? "speaker.wave.2.fill" : "waveform")
                    .font(.largeTitle).foregroundStyle(Theme.accent)
                Text(hands.status).font(.subheadline).foregroundStyle(Theme.text2)
                Text("Foreground only. Your words go to this chat.").font(.caption).foregroundStyle(Theme.text3)
                    .multilineTextAlignment(.center)
                Button("End") { end() }.buttonStyle(AccentButtonStyle())
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bg)
            .navigationTitle("Talking")
            .navigationBarTitleDisplayMode(.inline)
        }
        .accessibilityIdentifier("talk-sheet")
        .onAppear {
            baseline = Set((state.entries[agentId] ?? []).map(\.entryId))
            hands.onTranscript = { text in
                Task {
                    if await state.api?.voiceEnding(text) == true {
                        hands.speak("Bye!")
                        try? await Task.sleep(for: .seconds(1))
                        end()
                        return
                    }
                    await state.send(agentId: agentId, text: text, images: [], files: [], mode: .send)
                }
            }
        }
        .task {
            guard scene == .active, state.api != nil else { hands.status = "Not connected"; return }
            await hands.start()
        }
        .onChange(of: scene) { _, phase in if phase != .active { end() } }
        .onChange(of: reply) { _, text in if let text { hands.speak(text) } }
        .onChange(of: busy) { _, b in hands.botBusy = b }
        .onDisappear { hands.stop() }
    }

    private var busy: Bool { (state.agent(agentId)?.status ?? .idle) != .idle }

    private var reply: String? {
        let items = (state.entries[agentId] ?? []).compactMap { e -> TalkReplyItem? in
            guard case .assistantText(let m) = e.body else { return nil }
            return TalkReplyItem(id: e.entryId, text: m.text, streaming: m.streaming == true, proactive: m.proactive != nil)
        }
        return TalkReply.next(items, baseline: baseline, already: hands.spoken)
    }

    private func end() {
        hands.stop()
        state.talk = nil
    }
}
