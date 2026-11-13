import BoathouseKit
import SwiftUI

/// The floating call overlay, like the desktop voice widget: a five-bar wave, the thread behind a chat icon (last
/// four turns), live voice settings, mute and hang up. Turns go to the voice thread (`/api/voice/turn`), never the
/// main chat; only real work is handed off there by the Mac, and its summary comes back on the `voice` channel.
struct TalkView: View {
    @Environment(AppState.self) private var state
    let agentId: String
    @State private var hands = HandsFree()
    @State private var showSettings = false
    @State private var showThread = false
    @State private var info: VoiceInfo?
    @State private var picked = VoiceStore.picked
    @State private var wpm = Double(VoiceStore.wpm)
    @State private var pause = VoiceStore.pause
    @State private var turn: Task<Void, Never>?
    @State private var early: EarlyTurn<VoiceTurnResult>?
    @State private var notes: [String] = []

    var body: some View {
        // A ZStack (not a Group) so the lifecycle below belongs to the call, not to whichever layout is showing.
        ZStack {
            if state.talkMinimized { pill } else { callScreen }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("voice-overlay")
        .onAppear {
            hands.speakAudio = { text, voice, speed in
                state.api?.speakAudio(text: text, voice: voice, speed: speed) ?? AsyncThrowingStream { $0.finish(throwing: APIError.transport("offline")) }
            }
            if let api = state.api {
                let id = agentId
                let h = hands
                early = EarlyTurn { text, onDelta in
                    let barge = await MainActor.run { h.bargedIn }
                    return try await api.voiceTurn(agentId: id, text: text, barge: barge, onDelta: onDelta)
                }
            }
            hands.onSpeculate = { early?.note($0) }
            hands.onInterrupt = { early?.stop(); turn?.cancel(); turn = nil }
            hands.onEnd = end
            hands.onTranscript = { text, barge in turn = Task { await run(text, barge: barge) } }
        }
        .task {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-talk-state") { return } // design check: no mic prompt
            #endif
            guard let api = state.api else { hands.setProblem(.offline); return }
            await api.voiceLive(agentId: agentId, on: true)
            hands.liveSource = (api.baseURL, api.token, agentId)
            await hands.start()
        }
        .task { info = try? await state.api?.voiceInfo() }
        .onChange(of: state.voiceNote?.n) { _, _ in
            if let n = state.voiceNote, n.agentId == agentId { notes.append(n.text); flushNotes() }
        }
        .onChange(of: hands.machine.phase) { _, _ in flushNotes() }
        .onChange(of: hands.machine.phase == .speaking) { _, on in SpeakingNow.shared.agentId = on ? agentId : nil }
        .onDisappear {
            SpeakingNow.shared.agentId = nil
            turn?.cancel()
            early?.stop()
            hands.stop()
            let api = state.api, id = agentId
            Task { await api?.voiceLive(agentId: id, on: false) }
        }
    }

    private var pill: some View {
        VStack(alignment: .leading, spacing: 10) {
            bar
            if let p = hands.problem { problem(p) }
            if showSettings { settings }
            if showThread { thread }
            if hands.ptt, hands.problem == nil { holdButton }
        }
        .padding(10)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.border, lineWidth: 1))
        .shadow(color: .black.opacity(0.18), radius: 16, y: 6)
        .frame(maxWidth: 440)
        .padding(.horizontal, 12)
        .animation(.easeInOut(duration: 0.18), value: showThread)
        .animation(.easeInOut(duration: 0.18), value: showSettings)
    }

    // MARK: full call screen (iOS-Voice mockup)

    private enum Look { case listening, thinking, speaking, muted, waiting, ending }
    private var look: Look {
        #if DEBUG
        // `-talk-state listening|thinking|speaking|muted` pins the call screen for design checks.
        let a = ProcessInfo.processInfo.arguments
        if let i = a.firstIndex(of: "-talk-state"), i + 1 < a.count {
            switch a[i + 1] { case "thinking": return .thinking; case "speaking": return .speaking; case "muted": return .muted; default: return .listening }
        }
        #endif
        if hands.muted { return .muted }
        switch hands.machine.phase {
        case .listening: return .listening
        case .thinking: return .thinking
        case .speaking: return .speaking
        case .waiting: return .waiting
        case .ending: return .ending
        }
    }
    private var callMood: MateMood {
        switch look { case .listening: .idle; case .thinking: .thinking; case .speaking: .happy; case .muted, .ending: .sleepy; case .waiting: .waiting }
    }
    private var botName: String { state.agent(agentId)?.name ?? "Bot" }
    private var label: String {
        switch look { case .listening: "Listening"; case .thinking: "Coming forward"; case .speaking: "Speaking"; case .muted: "Muted"; case .waiting: "Hold water"; case .ending: "Easy oar" }
    }
    private var caption: String {
        switch look {
        case .listening: return hands.heardNow.isEmpty ? (hands.ptt ? "Hold to talk." : "Go ahead, I am here.") : hands.heardNow
        case .thinking: return "\(botName) is working on it."
        case .speaking: return hands.lines.last { $0.who == .bot }?.text ?? ""
        case .muted: return "\(botName) cannot hear you. Tap the mic to talk again."
        case .waiting: return "Waiting for your OK on screen."
        case .ending: return "Ending our call."
        }
    }

    private var callScreen: some View {
        let mate = Color(mateOf: state.agent(agentId))
        return VStack(spacing: 0) {
            HStack(spacing: 4) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(botName).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.text)
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text("Voice call · \(TalkMachine.elapsed(ctx.date.timeIntervalSince(hands.started)))").font(.system(size: 12)).foregroundStyle(Theme.text3).monospacedDigit()
                    }
                }
                Spacer(minLength: 0)
                iconButton("gearshape", "Voice settings", on: showSettings) { showSettings.toggle() }
                iconButton("chevron.down", "Minimize call", on: false) { state.talkMinimized = true }
            }
            .padding(.leading, 20).padding(.trailing, 8).frame(height: 48)
            ScrollView {
                VStack(spacing: 0) {
                    if let p = hands.problem { problem(p).padding(.horizontal, 16).padding(.bottom, 8) }
                    ZStack {
                        CallRings(hands: hands, color: mate, mode: look == .listening ? .listening : look == .speaking ? .speaking : look == .thinking ? .thinking : .still)
                        BotCrewmate(agent: state.agent(agentId), size: 220, fixed: callMood)
                    }
                    .frame(height: 320)
                    .onTapGesture { if look == .speaking { hands.interrupt() } }
                    VStack(spacing: 6) {
                        Text(label).font(.system(size: 30, weight: .bold, design: .rounded)).foregroundStyle(Theme.text)
                        Text(caption).font(.system(size: 15)).foregroundStyle(Theme.text3).multilineTextAlignment(.center).lineLimit(3)
                            .frame(minHeight: 46, alignment: .top)
                    }
                    .padding(.horizontal, 24).accessibilityElement(children: .combine)
                    transcriptPeek.padding(.horizontal, 16).padding(.top, 14)
                    if hands.ptt, hands.problem == nil { holdButton.padding(.horizontal, 16).padding(.top, 12) }
                    controls.padding(.top, 18).padding(.bottom, 16)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.page.ignoresSafeArea())
        .sheet(isPresented: $showSettings) {
            ScrollView { settings.padding(16) }.presentationDetents([.medium, .large]).background(Theme.page)
                .environment(state).preferredColorScheme(Appearance.scheme(Appearance.theme))
        }
    }

    private var transcriptPeek: some View {
        let shown = VoiceThread.visible(hands.lines).filter { $0.who != .status }
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("TRANSCRIPT").font(.system(size: 11, weight: .semibold)).tracking(1.3).foregroundStyle(Theme.text3)
                Spacer()
                Button(showThread ? "Close" : "Open") { showThread.toggle() }
                    .font(.system(size: 13, weight: .medium)).foregroundStyle(Color(mateOf: state.agent(agentId))).frame(minHeight: 32)
                    .accessibilityLabel(showThread ? "Close full transcript" : "Open full transcript")
            }
            if showThread { thread } else {
                if shown.isEmpty { Text("Nothing said yet").font(.system(size: 13)).foregroundStyle(Theme.text3) }
                ForEach(shown.suffix(2)) { l in
                    (Text(l.who == .user ? "You " : "\(botName) ").font(.system(size: 13, weight: .medium)).foregroundColor(l.who == .user ? Theme.text : Color(mateOf: state.agent(agentId)))
                     + Text(l.text).font(.system(size: 13)).foregroundColor(Theme.text3))
                        .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.border, lineWidth: 1))
        .animation(.easeInOut(duration: 0.18), value: showThread)
    }

    private var controls: some View {
        HStack(alignment: .center, spacing: 28) {
            control(hands.muted ? "mic.slash.fill" : "mic.fill", hands.muted ? "Unmute" : "Mute", on: hands.muted) { Haptics.nudge(); hands.muted.toggle() }
            VStack(spacing: 6) {
                Button { end() } label: {
                    Image(systemName: "phone.down.fill").font(.system(size: 28)).foregroundStyle(.white)
                        .frame(width: 72, height: 72).background(Theme.bad, in: Circle())
                }
                .accessibilityLabel("End call")
                Text("End").font(.system(size: 12)).foregroundStyle(Theme.text3)
            }
            control(hands.speaker ? "speaker.wave.3.fill" : "speaker.fill", hands.speaker ? "Speaker" : "Phone", on: hands.speaker) { Haptics.nudge(); hands.toggleSpeaker() }
        }
    }

    private func control(_ icon: String, _ text: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        VStack(spacing: 6) {
            Button(action: action) {
                Image(systemName: icon).font(.system(size: 24)).foregroundStyle(on ? Theme.page : Theme.text)
                    .frame(width: 64, height: 64)
                    .background(on ? Theme.text : Theme.card, in: Circle())
                    .overlay(Circle().strokeBorder(on ? Theme.text : Theme.border, lineWidth: 1))
            }
            .accessibilityLabel(text).accessibilityAddTraits(on ? .isSelected : [])
            Text(text).font(.system(size: 12)).foregroundStyle(Theme.text3)
        }
    }

    /// One voice-thread turn: speak what it said, hang up when it decides the call is over.
    private func run(_ text: String, barge: Bool) async {
        if await state.api?.voiceEnding(text) == true {
            early?.stop()
            hands.send(.botBusy(false))
            hands.speak("Bye.")
            try? await Task.sleep(for: .seconds(1))
            end()
            return
        }
        let gen = hands.openReply()
        let feed = SpokenFeed()
        do {
            guard let api = state.api else { throw APIError.transport("offline") }
            let r: VoiceTurnResult
            // Adopt the answer started at the first quiet moment when the final text matches; otherwise start now.
            if let pre = early?.take(text, onDelta: { delta in self.hands.enqueueSpeech(feed.push(delta), gen: gen) }) {
                r = try await withTaskCancellationHandler { try await pre.value } onCancel: { pre.cancel() }
            } else {
                r = try await api.voiceTurn(agentId: agentId, text: text, barge: barge) { delta in
                    let parts = feed.push(delta)
                    await MainActor.run { self.hands.enqueueSpeech(parts, gen: gen) }
                }
            }
            guard !Task.isCancelled, gen == hands.replyGen else { return }
            let tail = feed.finish()
            hands.enqueueSpeech(tail.chunks, gen: gen)
            hands.send(.botBusy(false))
            if !tail.line.isEmpty { hands.reveal(tail.line) }
            if r.end { try? await Task.sleep(for: .seconds(1.5)); end() }
        } catch {
            guard !Task.isCancelled else { return }
            hands.stopSpeaking()
            hands.send(.botBusy(false))
            hands.speak("Sorry, I couldn't reach your Mac.")
        }
    }

    /// Main-chat summaries wait for a pause: never over the owner or over another reply.
    private func flushNotes() {
        guard !notes.isEmpty, hands.machine.phase == .listening, hands.heardNow.isEmpty, !hands.holding else { return }
        hands.speak(notes.removeFirst())
    }

    private var bar: some View {
        HStack(spacing: 4) {
            Button { hands.interrupt() } label: {
                HStack(spacing: 10) {
                    Wave(hands: hands)
                    VStack(alignment: .leading, spacing: 1) {
                        TimelineView(.periodic(from: .now, by: 1)) { ctx in
                            Text("\(state.agent(agentId)?.name ?? "Bot") · \(TalkMachine.elapsed(ctx.date.timeIntervalSince(hands.started)))")
                                .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).monospacedDigit()
                        }
                        if let line = statusLine { Text(line).font(.caption).foregroundStyle(Theme.text3).lineLimit(1) }
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Stop speaking")
            iconButton("arrow.up.left.and.arrow.down.right", "Open call screen", on: false) { state.talkMinimized = false }
            iconButton("bubble.left.and.bubble.right", showThread ? "Hide voice thread" : "Show voice thread", on: showThread) { showThread.toggle() }
            iconButton("gearshape", "Voice settings", on: showSettings) { showSettings.toggle() }
            iconButton(hands.muted ? "mic.slash.fill" : "mic.fill", hands.muted ? "Unmute" : "Mute", on: hands.muted) { Haptics.nudge(); hands.muted.toggle() }
            Button { end() } label: {
                Image(systemName: "phone.down.fill").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.accentFg)
                    .frame(width: 44, height: 44).background(Theme.bad, in: Circle())
            }
            .accessibilityLabel("End call")
        }
    }

    private func iconButton(_ icon: String, _ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 16)).foregroundStyle(on ? Theme.accent : Theme.text2)
                .frame(width: 44, height: 44).background(on ? Theme.accentSoft : Color.clear, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    /// No idle "listening" text: the wave shows who is talking. Only what was heard, or a state worth naming.
    private var statusLine: String? {
        if hands.muted { return "Muted" }
        switch hands.machine.phase {
        case .listening: return hands.heardNow.isEmpty ? (hands.ptt ? "Hold to talk" : nil) : hands.heardNow
        case .thinking: return "Thinking"
        case .speaking: return "Tap to stop"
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
                    .buttonStyle(AccentButtonStyle()).frame(minHeight: 44)
            }
        }
        .padding(10).background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
    }

    private var settings: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text("Speed").foregroundStyle(Theme.text2)
                    Spacer()
                    Text("\(Int(wpm)) words/min").font(.caption).foregroundStyle(Theme.text3).monospacedDigit()
                }
                Slider(value: $wpm, in: 120...220, step: 5) { Text("Voice speed") }
                    .tint(Theme.accent)
                    .onChange(of: wpm) { _, v in VoiceStore.wpm = Int(v) }
            }
            LabeledContent("Voice") {
                Picker("Voice", selection: $picked) {
                    Text("System").tag("device:")
                    ForEach(VoiceStore.deviceVoices, id: \.identifier) { v in Text(v.name).tag("device:\(v.identifier)") }
                    ForEach(info?.openaiVoices ?? [], id: \.self) { v in Text(v).tag("openai:\(v)") }
                }
                .onChange(of: picked) { _, v in VoiceStore.picked = v }
            }
            .frame(minHeight: 44)
            LabeledContent("Pause before I finish") {
                Picker("Pause before I finish", selection: $pause) {
                    ForEach(TalkMachine.pauses, id: \.self) { Text("\($0.formatted())s").tag($0) }
                }
                .onChange(of: pause) { _, v in VoiceStore.pause = v }
            }
            .frame(minHeight: 44)
            Toggle("Push to talk", isOn: Bindable(hands).ptt).tint(Theme.accent).frame(minHeight: 44)
        }
        .font(.subheadline).foregroundStyle(Theme.text).tint(Theme.accent)
        .padding(10).background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
    }

    /// The voice thread: the last four turns, scrolls inside, follows the newest line.
    private var thread: some View {
        let shown = VoiceThread.visible(hands.lines)
        return ScrollViewReader { proxy in
            ScrollView(showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 6) {
                    if shown.isEmpty { Text("Nothing said yet").font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity) }
                    ForEach(shown) { l in
                        switch l.who {
                        case .status: Text(l.text).font(.caption).foregroundStyle(Theme.text3).frame(maxWidth: .infinity).id(l.id)
                        case .user: bubble(l.text, user: true).id(l.id)
                        case .bot: bubble(l.text, user: false).id(l.id)
                        }
                    }
                }
            }
            .frame(maxHeight: 200)
            .fixedSize(horizontal: false, vertical: true)
            .onAppear { if let last = shown.last { proxy.scrollTo(last.id, anchor: .bottom) } }
            .onChange(of: hands.lines.count) { _, _ in if let last = hands.lines.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } } }
        }
        .accessibilityIdentifier("voice-thread")
    }

    private func bubble(_ text: String, user: Bool) -> some View {
        Text(text).font(.footnote).foregroundStyle(Theme.text)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(user ? Theme.userBubble : Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusLg))
            .frame(maxWidth: .infinity, alignment: user ? .trailing : .leading)
    }

    private var holdButton: some View {
        Text(hands.holding ? "Listening…" : "Hold to talk")
            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.accentFg)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(hands.holding ? Theme.bad : Theme.accent, in: Capsule())
            .opacity(hands.muted ? 0.4 : 1)
            .gesture(DragGesture(minimumDistance: 0).onChanged { _ in hands.holdBegan() }.onEnded { _ in hands.holdEnded() })
            .accessibilityLabel("Hold to talk")
    }

    private func end() {
        Haptics.nudge()
        turn?.cancel()
        hands.stop()
        state.talk = nil
        state.talkMinimized = false
    }
}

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
                        .frame(width: 3, height: 20 * (0.2 + 0.8 * history.values[i]))
                }
            }
            .frame(width: 26, height: 20)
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

/// The level ring behind the call Crewmate: it swells with the mic while listening and with the reply while speaking,
/// spins an arc while thinking, and sits dim when muted. One still frame under Reduce Motion.
private struct CallRings: View {
    enum Mode { case listening, speaking, thinking, still }
    let hands: HandsFree
    let color: Color
    let mode: Mode
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduce || mode == .still)) { ctx in
            let t = reduce ? 0 : ctx.date.timeIntervalSinceReferenceDate
            let level = reduce ? 0 : TalkWave.bar(mode == .listening ? hands.micLevel : mode == .speaking ? hands.outLevel : 0)
            let breathe = mode == .listening || mode == .speaking ? 0.03 * (1 + sin(t * 2.6)) : 0
            ZStack {
                switch mode {
                case .thinking:
                    Circle().stroke(color.opacity(0.2), lineWidth: 2).frame(width: 268, height: 268)
                    Circle().trim(from: 0, to: 0.25).stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round)).frame(width: 268, height: 268)
                        .rotationEffect(.degrees(t.truncatingRemainder(dividingBy: 3) / 3 * 360))
                case .still:
                    Circle().stroke(Theme.borderStrong, lineWidth: 2).frame(width: 268, height: 268).opacity(0.6)
                    Circle().stroke(Theme.borderStrong.opacity(0.35), lineWidth: 1).frame(width: 292, height: 292)
                default:
                    Circle().stroke(color, lineWidth: 2).frame(width: 268, height: 268)
                        .scaleEffect(1 + breathe + 0.07 * level).opacity(0.55 + 0.45 * level)
                    Circle().stroke(color.opacity(0.35), lineWidth: 1).frame(width: 292, height: 292)
                        .scaleEffect(1 + breathe * 1.2 + 0.1 * level).opacity(0.4 + 0.6 * level)
                }
            }
        }
        .accessibilityHidden(true)
    }
}
