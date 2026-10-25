import BoathouseKit
import SwiftUI

/// Live call with this Bot, mirroring the desktop voice panel. Words are transcribed on the phone, then this chat answers.
struct TalkView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    @State private var hands = HandsFree()
    @State private var baseline: Set<String> = []
    @State private var seenApprovals: Set<String> = []
    @State private var showSettings = false
    @State private var showThread = false
    @State private var info: VoiceInfo?
    @State private var picked = VoiceStore.picked
    @State private var wpm = Double(VoiceStore.wpm)
    @State private var pause = VoiceStore.pause

    var body: some View {
        VStack(spacing: 12) {
            top
            if let p = hands.problem { problem(p) }
            if showSettings { settings }
            if showThread { thread } else { Spacer(minLength: 0) }
            if hands.ptt, hands.problem == nil { holdButton }
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg)
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("talk-sheet")
        .onAppear {
            baseline = Set((state.entries[agentId] ?? []).map(\.entryId))
            hands.serverAudio = { text, voice in try? await state.api?.speak(text: text, voice: voice) }
            hands.onInterrupt = { Task { await state.interrupt(agentId) } }
            hands.onEnd = end
            hands.onTranscript = { text in
                Task {
                    if await state.api?.voiceEnding(text) == true {
                        hands.speak("Bye!", log: false)
                        try? await Task.sleep(for: .seconds(1))
                        end()
                        return
                    }
                    await state.send(agentId: agentId, text: text, images: [], files: [], mode: .send)
                }
            }
        }
        .task {
            guard state.api != nil else { hands.setProblem(.offline); return }
            await hands.start()
        }
        .task { info = try? await state.api?.voiceInfo() }
        .onChange(of: reply) { _, text in if let text { hands.speak(text) } }
        .onChange(of: busy) { _, b in hands.send(.botBusy(b)) }
        .onChange(of: pendingApprovals, initial: true) { _, now in
            for id in now.subtracting(seenApprovals) { hands.send(.approvalPending(id)) }
            for id in seenApprovals.subtracting(now) { hands.send(.approvalResolved(id)) }
            seenApprovals = now
        }
        .onDisappear { hands.stop() }
    }

    private var top: some View {
        HStack(spacing: 12) {
            Button { hands.interrupt() } label: { Orb(agent: state.agent(agentId), phase: hands.machine.phase, muted: hands.muted) }
                .buttonStyle(.plain).accessibilityLabel("Stop speaking")
            VStack(alignment: .leading, spacing: 2) {
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    Text(TalkMachine.pill(bot: state.agent(agentId)?.name ?? "Bot", seconds: ctx.date.timeIntervalSince(hands.started)))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                }
                HStack(spacing: 6) {
                    Text(statusLine).font(.caption).foregroundStyle(Theme.text3)
                    Wave(hands: hands)
                }
            }
            Spacer(minLength: 0)
            toolbarButton("gearshape", "Settings", on: showSettings) { showSettings.toggle() }
            toolbarButton("bubble.left.and.bubble.right", "Voice thread", on: showThread) { showThread.toggle() }
            toolbarButton(hands.muted ? "mic.slash.fill" : "mic.fill", hands.muted ? "Unmute" : "Mute", on: hands.muted) { Haptics.nudge(); hands.muted.toggle() }
            Button { end() } label: {
                Image(systemName: "phone.down.fill").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.accentFg)
                    .frame(width: 40, height: 40).background(Theme.bad, in: Circle())
            }
            .accessibilityLabel("End call")
        }
    }

    private func toolbarButton(_ icon: String, _ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 15)).foregroundStyle(on ? Theme.accent : Theme.text2)
                .frame(width: 36, height: 36).background(Theme.surface2, in: Circle())
        }
        .accessibilityLabel(label)
    }

    private var statusLine: String {
        if hands.muted { return "Muted" }
        switch hands.machine.phase {
        case .listening: return hands.heardNow.isEmpty ? (hands.ptt ? "Push to talk" : "Listening") : hands.heardNow
        case .thinking: return "Thinking…"
        case .speaking: return "Speaking · tap to stop"
        case .waiting: return "Waiting for your OK on screen"
        case .ending: return "Ending our call"
        }
    }

    private func problem(_ p: TalkProblem) -> some View {
        HStack {
            Text(p.message).font(.footnote).foregroundStyle(Theme.text2)
            Spacer(minLength: 8)
            if p.needsSettings {
                Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }
                    .buttonStyle(AccentButtonStyle())
            }
        }
        .padding(12).background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12))
    }

    private var settings: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("Mode", selection: Bindable(hands).ptt) {
                Text("Always listening").tag(false)
                Text("Push to talk").tag(true)
            }.pickerStyle(.segmented)
            VStack(alignment: .leading, spacing: 2) {
                Text("Speed").font(.footnote).foregroundStyle(Theme.text2)
                Slider(value: $wpm, in: 120...220, step: 5) { Text("Voice speed") }
                    .onChange(of: wpm) { _, v in VoiceStore.wpm = Int(v) }
                Text("\(Int(wpm)) words per minute").font(.caption).foregroundStyle(Theme.text3)
            }
            LabeledContent("Voice") {
                Picker("Voice", selection: $picked) {
                    Text("System").tag("device:")
                    ForEach(VoiceStore.deviceVoices, id: \.identifier) { v in Text(v.name).tag("device:\(v.identifier)") }
                    ForEach(info?.openaiVoices ?? [], id: \.self) { v in Text(v).tag("openai:\(v)") }
                }
                .onChange(of: picked) { _, v in VoiceStore.picked = v }
            }
            LabeledContent("Pause before I finish") {
                Picker("Pause before I finish", selection: $pause) {
                    ForEach(TalkMachine.pauses, id: \.self) { Text("\($0.formatted())s").tag($0) }
                }
                .onChange(of: pause) { _, v in VoiceStore.pause = v }
            }
        }
        .font(.subheadline)
        .padding(12).background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12))
    }

    /// The voice thread. Follows the newest line.
    private var thread: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(hands.lines) { l in
                        switch l.who {
                        case .status: Text(l.text).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity)
                        case .user: bubble(l.text, user: true)
                        case .bot: bubble(l.text, user: false)
                        }
                    }
                }
            }
            .onChange(of: hands.lines.count) { _, _ in if let last = hands.lines.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } } }
        }
    }

    private func bubble(_ text: String, user: Bool) -> some View {
        Text(text).font(.subheadline).foregroundStyle(user ? Theme.accentFg : Theme.text)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(user ? Theme.accent : Theme.surface2, in: RoundedRectangle(cornerRadius: 16))
            .frame(maxWidth: .infinity, alignment: user ? .trailing : .leading)
    }

    private var holdButton: some View {
        Text(hands.holding ? "Listening…" : "Hold to talk")
            .font(.headline).foregroundStyle(Theme.accentFg)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(hands.holding ? Theme.bad : Theme.accent, in: Capsule())
            .opacity(hands.muted ? 0.4 : 1)
            .gesture(DragGesture(minimumDistance: 0).onChanged { _ in hands.holdBegan() }.onEnded { _ in hands.holdEnded() })
            .accessibilityLabel("Hold to talk")
    }

    private var busy: Bool { (state.agent(agentId)?.status ?? .idle) != .idle }

    private var pendingApprovals: Set<String> {
        Set((state.entries[agentId] ?? []).compactMap { e in
            if case .approval(let a) = e.body, a.status == .pending { return a.approvalId }
            return nil
        })
    }

    private var reply: String? {
        let items = (state.entries[agentId] ?? []).compactMap { e -> TalkReplyItem? in
            guard case .assistantText(let m) = e.body else { return nil }
            return TalkReplyItem(id: e.entryId, text: m.text, streaming: m.streaming == true, proactive: m.proactive != nil)
        }
        return TalkReply.next(items, baseline: baseline, already: hands.spoken)
    }

    private func end() {
        Haptics.nudge()
        hands.stop()
        state.talk = nil
    }
}

/// The Bot's avatar with a ring that breathes while it listens and pulses while it speaks.
private struct Orb: View {
    let agent: Agent?
    let phase: TalkPhase
    let muted: Bool
    @State private var pulse = false

    var body: some View {
        BotAvatar(agent: agent, size: 44)
            .padding(8)
            .overlay(Circle().strokeBorder(muted ? Theme.text3 : Theme.accent, lineWidth: 2).opacity(phase == .speaking ? 0.9 : 0.35))
            .scaleEffect(pulse && !muted ? (phase == .speaking ? 1.1 : phase == .thinking ? 1.04 : 1.02) : 1)
            .animation(.easeInOut(duration: phase == .speaking ? 0.5 : 1.2).repeatForever(autoreverses: true), value: pulse)
            .onAppear { pulse = true }
    }
}

/// Five bars of recent loudness: the Bot in green while it speaks, you in the accent color, flat grey when quiet.
private struct Wave: View {
    let hands: HandsFree
    @State private var history = WaveHistory()

    var body: some View {
        TimelineView(.animation(minimumInterval: 0.08)) { ctx in
            let out = hands.outLevel, mic = hands.micLevel
            let src = TalkWave.source(mic: mic, out: out)
            let _ = history.push(src == .agent ? out : src == .user ? mic : 0, at: ctx.date)
            HStack(alignment: .bottom, spacing: 2) {
                ForEach(0..<TalkWave.bars, id: \.self) { i in
                    Capsule().fill(src == .agent ? Theme.ok : src == .user ? Theme.accent : Theme.text3)
                        .frame(width: 2.4, height: 14 * (0.2 + 0.8 * history.values[i]))
                }
            }
            .frame(width: 22, height: 14, alignment: .bottom)
        }
        .accessibilityHidden(true)
    }
}

private final class WaveHistory {
    var values = [Double](repeating: 0, count: TalkWave.bars)
    private var last = Date.distantPast
    func push(_ level: Double, at date: Date) {
        guard date != last else { return }
        last = date
        values = Array((values + [TalkWave.bar(level)]).suffix(TalkWave.bars))
    }
}
