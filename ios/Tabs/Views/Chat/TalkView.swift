import TabsKit
import SwiftUI

/// The floating call screen, like the desktop call card: a five-bar wave, the last few spoken lines, live voice
/// settings, mute and hang up. Like the desktop's Talk mode, your words go into the Bot's own chat and its reply is
/// read aloud a sentence at a time as it streams in.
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
    @State private var feed = ReplyFeed()
    @State private var asked: Set<String> = []
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Very large text needs the room the picture and buttons take.
    private var large: Bool { typeSize.isAccessibilitySize }
    private var shrink: CGFloat { large ? 0.65 : 1 }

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
            hands.onInterrupt = {
                feed.expecting = false
                Task { await state.interrupt(agentId) }
            }
            hands.onEnd = end
            hands.onTranscript = { text, _ in Task { await run(text) } }
            feed.baseline = Set((state.entries[agentId] ?? []).map(\.entryId))
            syncApprovals()
        }
        .task {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-talk-state") { return } // design check: no mic prompt
            #endif
            guard let api = state.api else { hands.setProblem(.offline); return }
            _ = api
            await hands.start()
        }
        .task {
            info = try? await state.api?.voiceInfo()
            // Apple on-device speech is the default; the socket opens only when the Mac says live transcription is on and usable.
            if SttRoute.choice(info) == .live, let api = state.api { hands.liveSocket = { LiveTranscriber(base: api.baseURL, token: api.token, agentId: agentId) } }
        }
        .onChange(of: state.entries[agentId]?.last { if case .assistantText = $0.body { return true }; return false }) { _, e in follow(e) }
        .onChange(of: state.agent(agentId)?.status) { _, st in if st == .idle { turnOver() } else if feed.expecting { feed.sawBusy = true } }
        .onChange(of: state.pendingList.filter { $0.botId == agentId }.map(\.approvalId)) { _, _ in syncApprovals() }
        .onChange(of: hands.machine.phase == .speaking) { _, on in SpeakingNow.shared.agentId = on ? agentId : nil }
        .onDisappear {
            SpeakingNow.shared.agentId = nil
            feed.expecting = false
            hands.stop()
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
        .animation(reduceMotion ? nil : Motion.easeOut(Motion.snap), value: showThread)
        .animation(reduceMotion ? nil : Motion.easeOut(Motion.snap), value: showSettings)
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
        switch look { case .listening: "Listening"; case .thinking: "Thinking"; case .speaking: "Speaking"; case .muted: "Muted"; case .waiting: "Needs you"; case .ending: "Ready" }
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
                    Text(botName).font(.headline).foregroundStyle(Theme.text)
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text("Voice call · \(TalkMachine.elapsed(ctx.date.timeIntervalSince(hands.started)))").font(.caption).foregroundStyle(Theme.text3).monospacedDigit()
                    }
                }
                Spacer(minLength: 0)
                iconButton("gearshape", "Voice settings", on: showSettings) { showSettings.toggle() }
                iconButton("chevron.down", "Minimize call", on: false) { state.talkMinimized = true }
            }
            .padding(.leading, 20).padding(.trailing, 8).frame(minHeight: 48)
            ScrollView {
                VStack(spacing: 0) {
                    if let p = hands.problem { problem(p).padding(.horizontal, 16).padding(.bottom, 8) }
                    ZStack {
                        CallRings(hands: hands, color: mate, mode: look == .listening ? .listening : look == .speaking ? .speaking : look == .thinking ? .thinking : .still)
                        BotCrewmate(agent: state.agent(agentId), size: 220, fixed: callMood)
                    }
                    .scaleEffect(shrink)
                    .frame(height: 320 * shrink)
                    .onTapGesture { if look == .speaking { hands.interrupt() } }
                    VStack(spacing: 6) {
                        Text(label).font(.title.bold()).foregroundStyle(Theme.text)
                        Text(caption).font(.subheadline).foregroundStyle(Theme.text3).multilineTextAlignment(.center).lineLimit(3)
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
        .background(Theme.bg.ignoresSafeArea())
        .sheet(isPresented: $showSettings) {
            ScrollView { settings.padding(16) }.presentationDetents([.medium, .large]).background(Theme.bg)
                .environment(state).preferredColorScheme(Appearance.scheme(Appearance.theme))
        }
    }

    private var transcriptPeek: some View {
        let shown = VoiceThread.visible(hands.lines).filter { $0.who != .status }
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("TRANSCRIPT").font(.caption.weight(.semibold)).tracking(1.3).foregroundStyle(Theme.text3)
                Spacer()
                Button { showThread.toggle() } label: { Text(showThread ? "Close" : "Open").tapTarget() }
                    .font(.footnote.weight(.medium)).foregroundStyle(Color(mateOf: state.agent(agentId)))
                    .accessibilityLabel(showThread ? "Close full transcript" : "Open full transcript")
            }
            if showThread { thread } else {
                if shown.isEmpty { Text("Nothing said yet").font(.footnote).foregroundStyle(Theme.text3) }
                ForEach(shown.suffix(2)) { l in
                    (Text(l.who == .user ? "You " : "\(botName) ").font(.footnote.weight(.medium)).foregroundColor(l.who == .user ? Theme.text : Color(mateOf: state.agent(agentId)))
                     + Text(l.text).font(.footnote).foregroundColor(Theme.text3))
                        .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.border, lineWidth: 1))
        .animation(reduceMotion ? nil : Motion.easeOut(Motion.snap), value: showThread)
    }

    private var controls: some View {
        HStack(alignment: .center, spacing: large ? Metrics.gutter : 28) {
            control(hands.muted ? "mic.slash.fill" : "mic.fill", hands.muted ? "Unmute" : "Mute", on: hands.muted) { Haptics.nudge(); hands.muted.toggle() }
            VStack(spacing: 6) {
                Button { end() } label: {
                    Image(systemName: "phone.down.fill").font(.title).foregroundStyle(Theme.bg)
                        .frame(width: large ? 64 : 72, height: large ? 64 : 72).background(Theme.bad, in: Circle())
                }
                .accessibilityLabel("End call")
                Text("End").font(.caption).foregroundStyle(Theme.text3)
            }
            control(hands.speaker ? "speaker.wave.3.fill" : "speaker.fill", hands.speaker ? "Speaker" : "Phone", on: hands.speaker) { Haptics.nudge(); hands.toggleSpeaker() }
        }
    }

    private func control(_ icon: String, _ text: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        VStack(spacing: 6) {
            Button(action: action) {
                Image(systemName: icon).font(.title2).foregroundStyle(on ? Theme.bg : Theme.text)
                    .frame(width: large ? 56 : 64, height: large ? 56 : 64)
                    .background(on ? Theme.text : Theme.card, in: Circle())
                    .overlay(Circle().strokeBorder(on ? Theme.text : Theme.border, lineWidth: 1))
            }
            .accessibilityLabel(text).accessibilityAddTraits(on ? .isSelected : [])
            Text(text).font(.caption).foregroundStyle(Theme.text3)
        }
    }

    /// One spoken turn: it goes into the Bot's own chat; `follow` reads the reply as it streams in.
    private func run(_ text: String) async {
        if TalkReply.isGoodbye(text) {
            hands.send(.botBusy(false))
            hands.speak("Bye.")
            try? await Task.sleep(for: .seconds(1))
            end()
            return
        }
        feed.begin(baseline: Set((state.entries[agentId] ?? []).map(\.entryId)), gen: hands.openReply())
        let sent = await state.send(agentId: agentId, text: text, images: [], files: [], mode: .send)
        guard sent else {
            feed.expecting = false
            hands.stopSpeaking()
            hands.send(.botBusy(false))
            hands.speak("Sorry, I couldn't send that.")
            return
        }
        // No run started (the send was dropped or the Bot answered nothing): do not leave the call "thinking".
        try? await Task.sleep(for: .seconds(10))
        if feed.expecting, !feed.sawBusy { turnOver(force: true) }
    }

    /// The newest reply of this turn: speak what is new in it, and flush its tail when it stops streaming.
    private func follow(_ e: Entry?) {
        guard feed.expecting, let e, case .assistantText(let b) = e.body, !feed.baseline.contains(e.entryId), b.proactive == nil else { return }
        if feed.currentId != e.entryId {
            flushCurrent()
            feed.start(e.entryId)
        }
        let parts = feed.delta(b.text)
        if !parts.isEmpty { hands.enqueueSpeech(parts, gen: feed.gen) }
        if b.streaming != true { flushCurrent() }
    }

    private func flushCurrent() {
        guard feed.currentId != nil else { return }
        let tail = feed.finish()
        hands.enqueueSpeech(tail.chunks, gen: feed.gen)
        if !tail.line.isEmpty { hands.reveal(tail.line) }
    }

    /// The Bot is idle again: the turn is done.
    private func turnOver(force: Bool = false) {
        guard feed.expecting, feed.sawBusy || force else { return }
        if let e = state.entries[agentId]?.last(where: { if case .assistantText = $0.body { return true }; return false }) { follow(e) }
        flushCurrent()
        feed.expecting = false
        hands.send(.botBusy(false))
        if !feed.heard, TalkReply.onlyReacted(state.entries[agentId] ?? []) { hands.speak("Okay.") } // a reaction cannot be heard: a spoken "thanks" must not meet silence
    }

    /// Approvals on screen pause the call (the machine will not send while one is open) and say so once.
    private func syncApprovals() {
        let now = Set(state.pendingList.filter { $0.botId == agentId }.map(\.approvalId))
        for id in now.subtracting(asked) { hands.send(.approvalPending(id)) }
        for id in asked.subtracting(now) { hands.send(.approvalResolved(id)) }
        asked = now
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
                Image(systemName: "phone.down.fill").font(.body.weight(.semibold)).foregroundStyle(Theme.bg)
                    .frame(width: 44, height: 44).background(Theme.bad, in: Circle())
            }
            .accessibilityLabel("End call")
        }
    }

    private func iconButton(_ icon: String, _ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.body).foregroundStyle(on ? Theme.accent : Theme.text2)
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
            .onChange(of: hands.lines.count) { _, _ in if let last = hands.lines.last { proxy.scrollTo(last.id, anchor: .bottom) } }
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
        feed.expecting = false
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


/// Which reply of the current turn is being read, and how much of it has gone to the speech queue.
@MainActor
final class ReplyFeed {
    var baseline = Set<String>()
    var currentId: String?
    var expecting = false
    var sawBusy = false
    /// Words of this turn's reply have come in.
    private(set) var heard = false
    private(set) var gen = 0
    private var sent = 0
    private var spoken = SpokenFeed()

    func begin(baseline: Set<String>, gen: Int) {
        self.baseline = baseline; self.gen = gen; currentId = nil; sent = 0; spoken = SpokenFeed()
        expecting = true; sawBusy = false; heard = false
    }
    func start(_ id: String) { currentId = id; sent = 0; spoken = SpokenFeed(); }
    /// Sentences newly complete in `text` (the whole reply so far).
    func delta(_ text: String) -> [String] {
        if text.count < sent { sent = 0; spoken = SpokenFeed() }
        let new = String(text.dropFirst(sent))
        sent = text.count
        if !new.isEmpty { heard = true }
        return new.isEmpty ? [] : spoken.push(new)
    }
    func finish() -> SpokenTail {
        let t = spoken.finish()
        if let id = currentId { baseline.insert(id) }
        currentId = nil; sent = 0; spoken = SpokenFeed()
        return t
    }
}
