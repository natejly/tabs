import AVFoundation
import BoathouseKit
import Speech

/// The live call: on-device speech recognition in, the Bot's reply read aloud out, TalkMachine deciding between them.
@MainActor
@Observable
final class HandsFree {
    private(set) var machine = TalkState(now: Date.timeIntervalSinceReferenceDate)
    private(set) var lines: [TalkLine] = []
    private(set) var problem: TalkProblem?
    private(set) var heardNow = ""
    private(set) var holding = false
    private(set) var micLevel = 0.0
    private(set) var started = Date()
    /// Loudspeaker (true) or the earpiece/headset route. Starts from the current route; a headset plug-in or unplug resets it.
    private(set) var speaker = true
    var muted = false { didSet { muted ? stopListening() : resumeListening() } }
    var ptt = VoiceStore.pushToTalk { didSet { VoiceStore.pushToTalk = ptt; stopListening(); resumeListening() } }
    var spoken: String?
    var onTranscript: (String, Bool) -> Void = { _, _ in }
    var onInterrupt: () -> Void = {}
    /// First ~80 ms of quiet on a finished-looking phrase: start the answer early (dropped if speech resumes with other words).
    var onSpeculate: (String) -> Void = { _ in }
    private var quietTask: Task<Void, Never>?
    private var gate = BargeGate()
    var onEnd: () -> Void = {}
    /// OpenAI speech, streamed. Nil falls back to the phone's voice.
    var speakAudio: ((String, String, Double) -> AsyncThrowingStream<Data, Error>)?
    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    /// Text kept across Apple recognition-task resets (final, error, ~1 min limit), so earlier words are never dropped.
    private var merge = TranscriptMerge()
    private var taskSeq = 0
    private var recognizerRef: SFSpeechRecognizer?
    /// The tap (audio thread) appends to whichever request is current.
    private let reqBox = RequestBox()
    private var silence: Task<Void, Never>?
    /// When the current playback began, for the barge-in grace window.
    private var playStart: Date?
    private var ticker: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    private let synth = AVSpeechSynthesizer()
    private let stream = StreamPlayer()
    private var queue: SpeechQueue?
    private var pipes: [String: BytePipe] = [:]
    private var pipeTasks: [String: Task<Void, Never>] = [:]
    private var deviceCont: CheckedContinuation<Void, Never>?
    private(set) var replyGen = 0
    private let done = SpeechDone()
    private var generation = 0
    private var live = false
    private var stopped = false
    /// gpt-live-transcribe over the server socket. Set `liveSource` before `start`; nil keeps calls on-device.
    var liveSource: (base: URL, token: String, agentId: String)?
    private var cloud: LiveTranscriber?
    private var cloudTries = 0
    private var cloudRetry: Task<Void, Never>?
    /// This turn is streaming to gpt-live-transcribe (else Apple speech).
    private var cloudTurn = false
    private var cloudPaused = false
    private var appleOK = false
    private let pcm = Pcm16k()

    func start() async {
        stopped = false
        started = Date()
        machine = TalkState(now: Date.timeIntervalSinceReferenceDate)
        let mic = await AVAudioApplication.requestRecordPermission()
        let allowed = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
        }
        guard !stopped else { return }
        guard mic else { problem = .mic; return }
        appleOK = allowed && SFSpeechRecognizer()?.isAvailable == true
        openCloud()
        if let c = cloud, VoiceStore.transcriber == .live || !appleOK {
            // Give the socket a moment so the first turn can use it; Apple speech covers it if not.
            for _ in 0..<15 where !c.up && !stopped { try? await Task.sleep(for: .milliseconds(100)) }
        }
        guard !stopped else { return }
        guard appleOK || cloud?.up == true else { problem = .speech; return }
        done.finished = { [weak self] in Task { @MainActor in self?.endDevice() } }
        observe()
        speaker = TalkAudio.useSpeaker(privateRoute: TalkAudio.privateRoute(AVAudioSession.sharedInstance().currentRoute.outputs.map(\.portType.rawValue)))
        applyRoute()
        live = true
        Haptics.nudge()
        resumeListening()
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                self?.send(.tick(Date.timeIntervalSinceReferenceDate))
            }
        }
    }

    /// The current utterance cut off a playing reply (voice, orb tap, or push-to-talk). Cleared when the turn is sent.
    private(set) var bargedIn = false

    func send(_ event: TalkEvent) {
        if case .speechStart = event, machine.ttsPlaying { bargedIn = true }
        let r = TalkMachine.reduce(machine, event)
        machine = r.state
        if machine.ttsPlaying {
            if playStart == nil { playStart = Date(); applyBarge(gate.playbackStarted()) }
        } else if playStart != nil { playStart = nil; applyBarge(gate.playbackStopped()) }
        for a in r.actions {
            switch a {
            case .stopSpeech: stopSpeaking()
            case .interrupt: onInterrupt()
            case .send(let text): add(.user, text); onTranscript(text, bargedIn); bargedIn = false
            case .say(let text): add(.status, text); speak(text, log: false)
            case .end: Task { try? await Task.sleep(for: .seconds(1.5)); onEnd() }
            }
        }
    }

    func setProblem(_ p: TalkProblem) { problem = p }

    func speak(_ text: String, log: Bool = true) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !stopped else { return }
        if log { spoken = words; add(.bot, words); send(.botText) }
        speechQueue().enqueue(String(words.prefix(4000)))
    }

    /// A new model reply. Chunks from an older reply are ignored.
    func openReply() -> Int { replyGen += 1; return replyGen }

    func enqueueSpeech(_ parts: [String], gen: Int) {
        guard gen == replyGen, !stopped else { return }
        for p in parts where !p.isEmpty { speechQueue().enqueue(p) }
    }

    /// The transcript line for a reply already spoken in chunks. Not spoken again.
    func reveal(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        spoken = t
        add(.bot, t)
        send(.botText)
    }

    /// Tap on the orb: stop talking over the owner. Interrupts the Bot too, as speaking over it would.
    func interrupt() {
        guard machine.ttsPlaying else { return }
        Haptics.nudge()
        send(.speechStart)
    }

    func holdBegan() {
        guard ptt, !muted, !holding, live else { return }
        holding = true
        Haptics.nudge()
        if machine.ttsPlaying { send(.speechStart) }
        listen()
    }

    func holdEnded() {
        guard holding else { return }
        holding = false
        Haptics.nudge()
        finish()
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        live = false
        ticker?.cancel()
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        stopListening()
        cloudRetry?.cancel()
        cloud?.close()
        cloud = nil
        VoiceEngine.shared.shutdown()
        stopSpeaking()
        Task.detached { try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) }
    }

    private func add(_ who: TalkLine.Who, _ text: String) { lines.append(TalkLine(id: lines.count, who: who, text: text)) }

    private func bargeFrame(_ rms: Double, _ ms: Double) {
        guard machine.ttsPlaying, !muted else { return }
        applyBarge(gate.frame(rms: rms, ms: ms))
    }

    private func applyBarge(_ a: BargeGate.Action) {
        switch a {
        case .none: break
        case .duck: stream.setVolume(0.3)
        case .restore: stream.setVolume(1)
        case .cut: stream.setVolume(1); Haptics.nudge(); send(.speechStart)
        }
    }

    func stopSpeaking() {
        replyGen += 1
        queue?.stop()
        stream.stop()
        synth.stopSpeaking(at: .immediate)
        for t in pipeTasks.values { t.cancel() }
        pipeTasks.removeAll()
        for p in pipes.values { p.finish(ok: false) }
        pipes.removeAll()
        endDevice()
    }

    private func speechQueue() -> SpeechQueue {
        if let queue { return queue }
        let q = SpeechQueue(
            speak: { [weak self] text, cancel in await self?.playChunk(text, cancel: cancel) },
            prefetch: { [weak self] text, cancel in self?.prefetch(text, cancel: cancel) },
            onState: { [weak self] on in self?.send(.tts(on)) }
        )
        queue = q
        return q
    }

    private func voiceRoute() -> SpeakRoute {
        let picked = VoiceStore.picked
        return VoicePick.route(picked: picked, openaiVoices: picked.hasPrefix("openai:") ? [String(picked.dropFirst(7))] : [])
    }

    /// Starts the OpenAI body if it is not already in flight. Playback reads the same pipe.
    private func prefetch(_ text: String, cancel: SpeechCancel) {
        guard !cancel.cancelled, case .server(let name) = voiceRoute() else { return }
        _ = startPipe(text, voice: name)
    }

    private func playChunk(_ text: String, cancel: SpeechCancel) async {
        guard !cancel.cancelled, !stopped else { return }
        let clip = String(text.prefix(4000))
        if case .server(let name) = voiceRoute() {
            let played = await playServer(clip, voice: name, cancel: cancel)
            if played || cancel.cancelled || stopped { return }
        }
        await playDevice(clip, cancel: cancel)
    }

    private func playServer(_ text: String, voice: String, cancel: SpeechCancel) async -> Bool {
        let pipe = startPipe(text, voice: voice)
        let wav = WavReader()
        var fade = true
        var got = false
        while let chunk = await pipe.next() {
            if cancel.cancelled || stopped { stream.stop(); return true }
        guard let pcm = wav.push(chunk) else { continue }
        if !stream.schedule(pcm, rate: wav.rate, fade: &fade) {
            stream.stop()
            return got
        }
        got = true
        }
        if cancel.cancelled || stopped { stream.stop(); return true }
        if pipe.isFailed && !got { return false }
        if !got { return false }
        await stream.drain()
        pipes.removeValue(forKey: pipeKey(text, voice: voice))
        return true
    }

    private func playDevice(_ text: String, cancel: SpeechCancel) async {
        guard !cancel.cancelled, !stopped else { return }
        let utterance = AVSpeechUtterance(string: text)
        utterance.rate = TalkAudio.rate(wpm: VoiceStore.wpm)
        if case .device(let id?) = voiceRoute() {
            utterance.voice = AVSpeechSynthesisVoice(identifier: id) ?? AVSpeechSynthesisVoice.speechVoices().first { $0.name == id }
        }
        // Rendered to buffers and played on the voice-processing engine, so echo cancellation hears it (`speak` would not).
        synth.delegate = nil
        let box = DeviceRun()
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            deviceCont = c
            if cancel.cancelled || stopped {
                Task { @MainActor in self.endDevice() }
                return
            }
            cancel.onCancel { [weak self] in Task { @MainActor in self?.synth.stopSpeaking(at: .immediate); self?.stream.stop(); self?.endDevice() } }
            synth.write(utterance) { [weak self] buffer in
                guard let pcm = buffer as? AVAudioPCMBuffer else { return }
                Task { @MainActor in
                    guard let self, !box.over else { return }
                    if pcm.frameLength == 0 { box.ended = true; if box.pending == 0 { box.over = true; self.endDevice() }; return }
                    box.pending += 1
                    let ok = self.stream.schedulePCM(pcm) {
                        box.pending -= 1
                        if box.ended && box.pending == 0 && !box.over { box.over = true; self.endDevice() }
                    }
                    if !ok { box.pending -= 1 }
                }
            }
        }
    }

    private func endDevice() {
        guard let c = deviceCont else { return }
        deviceCont = nil
        c.resume()
    }

    private func pipeKey(_ text: String, voice: String) -> String { "\(voice)|\(VoiceStore.wpm)|\(text)" }

    private func startPipe(_ text: String, voice: String) -> BytePipe {
        let key = pipeKey(text, voice: voice)
        if let pipe = pipes[key] { return pipe }
        let pipe = BytePipe()
        pipes[key] = pipe
        let speed = Spoken.openAISpeed(wpm: VoiceStore.wpm)
        let stream = speakAudio?(text, voice, speed) ?? AsyncThrowingStream { $0.finish(throwing: APIError.transport("offline")) }
        pipeTasks[key] = Task {
            var ok = true
            do {
                for try await chunk in stream { pipe.push(chunk) }
            } catch { ok = false }
            pipe.finish(ok: ok)
        }
        return pipe
    }

    private func resumeListening() {
        if live, !muted, !ptt, !stopped { listen() }
    }

    private func openCloud() {
        guard cloud == nil, !stopped, let src = liveSource, let c = LiveTranscriber(base: src.base, token: src.token, agentId: src.agentId) else { return }
        c.onFailed = { [weak self] in self?.cloudFailed() }
        cloud = c
    }

    /// The live socket dropped: finish this turn on-device and reconnect in the background; the next turn returns to it.
    private func cloudFailed() {
        cloud = nil
        if !stopped {
            let wait = SttRoute.retryMs(cloudTries)
            cloudTries += 1
            cloudRetry?.cancel()
            cloudRetry = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(wait))
                if !Task.isCancelled { self?.openCloud() }
            }
        }
        guard cloudTurn, engine != nil else { return }
        let kept = heardNow
        listen()
        heardNow = kept
        merge = TranscriptMerge(committed: kept)
    }

    private func listen() {
        stopListening()
        let pick = SttRoute.pick(VoiceStore.transcriber, liveUp: cloud?.up == true, appleUp: appleOK)
        if pick == .live, let c = cloud { listenCloud(c); return }
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else { problem = .speech; return }
        // One voice-processing engine for mic and playback: iOS echo cancellation only subtracts audio that leaves through
        // the same I/O unit, so the Bot's speech must play on this engine, not a second one or the system synthesizer.
        let io = VoiceEngine.shared
        io.prepare()
        let audio = io.engine
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        let input = audio.inputNode
        reqBox.set(req)
        let box = reqBox
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak self] buffer, _ in
            box.append(buffer)
            let level = Self.rms(buffer)
            let ms = buffer.format.sampleRate > 0 ? Double(buffer.frameLength) / buffer.format.sampleRate * 1000 : 0
            Task { @MainActor in self?.micLevel = level; self?.bargeFrame(level, ms) }
        }
        do { try io.start() } catch { audio.inputNode.removeTap(onBus: 0); problem = .mic; return }
        problem = nil
        engine = audio
        request = req
        generation += 1
        let gen = generation
        merge = TranscriptMerge()
        recognizerRef = recognizer
        startTask(req, gen: gen)
    }

    /// One Apple recognition task. When it ends (final, error, the ~1 min limit) its text is committed and a fresh task
    /// continues on the same mic tap, so the transcript keeps growing and nothing is sent just because the task ended.
    private func startTask(_ req: SFSpeechAudioBufferRecognitionRequest, gen: Int) {
        taskSeq += 1
        let seq = taskSeq
        task = recognizerRef?.recognitionTask(with: req) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString
            let ended = (result?.isFinal ?? false) || error != nil
            Task { @MainActor in self?.appleResult(text, ended: ended, gen: gen, seq: seq) }
        }
    }

    private func appleResult(_ text: String?, ended: Bool, gen: Int, seq: Int) {
        guard gen == generation, seq == taskSeq, !stopped else { return }
        if let text { merge.update(text) }
        if ended {
            merge.commit()
            let req = SFSpeechAudioBufferRecognitionRequest()
            req.shouldReportPartialResults = true
            if recognizerRef?.supportsOnDeviceRecognition == true { req.requiresOnDeviceRecognition = true }
            let old = request
            reqBox.set(req); request = req
            old?.endAudio()
            startTask(req, gen: gen)
        }
        heard(merge.full, final: false, gen: gen)
    }

    /// Same mic tap, but the audio streams to gpt-live-transcribe; its deltas drive `heard` like Apple's partials.
    private func listenCloud(_ c: LiveTranscriber) {
        let io = VoiceEngine.shared
        io.prepare()
        let audio = io.engine
        let input = audio.inputNode
        let conv = pcm
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak self] buffer, _ in
            let level = Self.rms(buffer)
            let ms = buffer.format.sampleRate > 0 ? Double(buffer.frameLength) / buffer.format.sampleRate * 1000 : 0
            let data = conv.convert(buffer)
            Task { @MainActor in
                guard let self else { return }
                self.micLevel = level; self.bargeFrame(level, ms)
                self.cloudFrame(data)
            }
        }
        do { try io.start() } catch { audio.inputNode.removeTap(onBus: 0); problem = .mic; return }
        problem = nil
        engine = audio
        generation += 1
        let gen = generation
        cloudTurn = true
        cloudPaused = machine.ttsPlaying
        c.onDelta = { [weak self] text in self?.heard(text.trimmingCharacters(in: .whitespacesAndNewlines), final: false, gen: gen) }
        if !cloudPaused { c.begin() }
    }

    /// While the Bot speaks nothing streams (echo); a barge-in or the end of playback starts a fresh utterance.
    private func cloudFrame(_ data: Data?) {
        guard cloudTurn, let c = cloud else { return }
        if machine.ttsPlaying { cloudPaused = true; return }
        if cloudPaused { cloudPaused = false; c.begin() }
        if let data { c.push(data) }
    }

    nonisolated private static func rms(_ buffer: AVAudioPCMBuffer) -> Double {
        guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        let n = Int(buffer.frameLength)
        var sum: Float = 0
        for i in 0..<n { sum += data[i] * data[i] }
        return Double((sum / Float(n)).squareRoot())
    }

    /// Loudness of what the call is playing, for the wave. Read by the view's animation clock.
    var outLevel: Double {
        // ponytail: AVSpeechSynthesizer can't be metered, and streamed PCM isn't tapped; a gentle level keeps the wave moving
        return machine.ttsPlaying ? 0.07 + 0.04 * sin(Date.timeIntervalSinceReferenceDate * 9) : 0
    }

    private func heard(_ text: String, final: Bool, gen: Int) {
        guard gen == generation, !text.isEmpty else { return }
        // Same as desktop: while we speak, only the level gate (150 ms echo window, duck, ~120 ms of speech) cuts in.
        // Words heard during playback without a confirmed cut are our own echo or a short noise.
        if machine.ttsPlaying { return }
        heardNow = text
        silence?.cancel()
        if final { finish() } else if !ptt {
            // Adaptive end-of-turn like desktop: a finished phrase ends after ~300 ms, a trailing one waits for the pause setting.
            let wait = Endpoint.holdMs(text: text, maxMs: Int(VoiceStore.pause * 1000))
            silence = Task { try? await Task.sleep(for: .milliseconds(wait)); if !Task.isCancelled { finish() } }
            quietTask?.cancel()
            if Endpoint.canSpeculate(text) {
                quietTask = Task { [weak self] in
                    try? await Task.sleep(for: .milliseconds(Endpoint.quietMs))
                    if !Task.isCancelled { self?.onSpeculate(text) }
                }
            }
        }
    }

    /// The owner stopped (pause elapsed or button released): send what was heard and listen for the next sentence.
    private func finish() {
        silence?.cancel()
        quietTask?.cancel()
        let text = heardNow
        heardNow = ""
        if cloudTurn, let c = cloud {
            // Live: the committed transcript is the final; the deltas are the fallback if it fails.
            let gen = generation
            Task { [weak self] in
                let final = await c.commit()
                guard let self, gen == self.generation, !self.stopped else { return }
                if final != nil { self.cloudTries = 0 }
                self.stopListening()
                let t = (final?.isEmpty == false ? final! : text)
                if !t.isEmpty { self.send(.utterance(t)) }
                self.resumeListening()
            }
            return
        }
        stopListening()
        if !text.isEmpty { send(.utterance(text)) }
        resumeListening()
    }

    private func stopListening() {
        generation += 1
        silence?.cancel()
        task?.cancel()
        task = nil
        request?.endAudio()
        request = nil
        reqBox.set(nil)
        merge = TranscriptMerge()
        engine?.inputNode.removeTap(onBus: 0) // the shared engine keeps running for playback
        engine = nil
        if cloudTurn { cloud?.discard(); cloud?.onDelta = { _ in } }
        cloudTurn = false
        heardNow = ""
    }

    func toggleSpeaker() { speaker.toggle(); applyRoute() }

    private func applyRoute() {
        let session = AVAudioSession.sharedInstance()
        var options: AVAudioSession.CategoryOptions = [.allowBluetoothHFP]
        if speaker { options.insert(.defaultToSpeaker) }
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        try? session.setActive(true)
        try? session.overrideOutputAudioPort(speaker ? .speaker : .none)
    }

    private func observe() {
        let nc = NotificationCenter.default
        observers = [
            nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
                let why = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init)
                guard why == .newDeviceAvailable || why == .oldDeviceUnavailable else { return }
                Task { @MainActor in
                    // A headset in = earpiece-side route; out = back to the loudspeaker (what the call did before the toggle existed).
                    let priv = TalkAudio.privateRoute(AVAudioSession.sharedInstance().currentRoute.outputs.map(\.portType.rawValue))
                    self?.speaker = TalkAudio.useSpeaker(privateRoute: priv)
                    self?.applyRoute()
                }
            },
            nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                let kind = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
                let resume = ((note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt).map(AVAudioSession.InterruptionOptions.init) ?? []).contains(.shouldResume)
                Task { @MainActor in
                    guard let self, !self.stopped else { return }
                    if kind == .began { self.stopListening(); self.stopSpeaking(); self.send(.tts(false)) }
                    else if resume { self.applyRoute(); self.resumeListening() }
                }
            },
            nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.applyRoute(); self?.resumeListening() }
            },
        ]
    }
}

/// Reports the end of a spoken reply, from either the phone's voice or server audio.
private final class SpeechDone: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate, @unchecked Sendable {
    var finished: () -> Void = {}
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { finished() }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { finished() }
    func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully: Bool) { finished() }
}

/// The one AVAudioEngine of a call, with voice processing on: the mic tap and every playback node share it, so the
/// system echo canceller has the Bot's own speech as its reference and the mic does not transcribe it.
@MainActor
final class VoiceEngine {
    static let shared = VoiceEngine()
    let engine = AVAudioEngine()
    private var nodes: [String: AVAudioPlayerNode] = [:]
    private(set) var processing = false
    private var config: NSObjectProtocol?

    func prepare() {
        if !processing {
            do { try engine.inputNode.setVoiceProcessingEnabled(true); processing = true } catch { processing = false }
            if processing, #available(iOS 17.0, *) {
                // Don't turn other audio down while we talk; we only want the echo removed.
                engine.inputNode.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
            }
        }
        _ = engine.mainMixerNode
        if config == nil {
            config = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                Task { @MainActor in try? self?.start() } // a route change stops the engine; bring it back
            }
        }
    }

    func start() throws {
        prepare()
        if !engine.isRunning { engine.prepare(); try engine.start() }
    }

    /// A player for this buffer format (the mixer converts each to the output rate).
    func node(for format: AVAudioFormat) -> AVAudioPlayerNode {
        let key = "\(format.sampleRate)-\(format.channelCount)-\(format.commonFormat.rawValue)-\(format.isInterleaved)"
        if let n = nodes[key] { return n }
        let n = AVAudioPlayerNode()
        engine.attach(n)
        engine.connect(n, to: engine.mainMixerNode, format: format)
        nodes[key] = n
        return n
    }

    var players: [AVAudioPlayerNode] { Array(nodes.values) }

    func shutdown() {
        for n in nodes.values { n.stop() }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }
}

/// One device utterance being played from synthesizer buffers.
@MainActor
private final class DeviceRun { var pending = 0; var ended = false; var over = false }

/// PCM queued as WAV bytes arrive, played on the shared voice engine so the next buffer starts where the last ended.
@MainActor
private final class StreamPlayer {
    private var io: VoiceEngine { VoiceEngine.shared }
    private var left = 0
    private var waiter: CheckedContinuation<Void, Never>?
    private var volume: Float = 1

    func setVolume(_ v: Float) { volume = v; for n in io.players { n.volume = v } }

    func stop() {
        for n in io.players { n.stop(); n.volume = 1 }
        volume = 1
        left = 0
        if let w = waiter { waiter = nil; w.resume() }
    }

    private func play(_ buf: AVAudioPCMBuffer, done: (() -> Void)? = nil) -> Bool {
        let node = io.node(for: buf.format)
        do { try io.start() } catch { return false }
        node.volume = volume
        left += 1
        node.scheduleBuffer(buf, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor in done?(); self?.finished() }
        }
        if !node.isPlaying { node.play() }
        return true
    }

    /// A synthesizer buffer as is (any format).
    func schedulePCM(_ buf: AVAudioPCMBuffer, done: @escaping () -> Void) -> Bool { play(buf, done: done) }

    func schedule(_ samples: [Int16], rate: Int, fade: inout Bool) -> Bool {
        guard !samples.isEmpty else { return true }
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(rate), channels: 1, interleaved: false),
              let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
              let dst = buf.floatChannelData?[0] else { return false }
        buf.frameLength = AVAudioFrameCount(samples.count)
        let n = fade ? min(samples.count, max(1, Int(Double(rate) * 0.005))) : 0
        for i in 0..<samples.count {
            var s = Float(samples[i]) / 32768
            if i < n { s *= Float(i) / Float(n) }
            dst[i] = s
        }
        fade = false
        return play(buf)
    }

    private func finished() {
        guard left > 0 else { return }
        left -= 1
        if left == 0, let w = waiter { waiter = nil; w.resume() }
    }

    func drain() async {
        if left == 0 { return }
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            if left == 0 { c.resume() } else { waiter = c }
        }
    }
}

/// Bytes from a speak request, filled on one task and read by playback.
private final class BytePipe: @unchecked Sendable {
    private let lock = NSLock()
    private var chunks: [Data] = []
    private var done = false
    private var failed = false
    private var waiter: CheckedContinuation<Void, Never>?

    var isFailed: Bool { lock.lock(); defer { lock.unlock() }; return failed }

    func push(_ d: Data) {
        guard !d.isEmpty else { return }
        lock.lock()
        chunks.append(d)
        let w = waiter
        waiter = nil
        lock.unlock()
        w?.resume()
    }

    func finish(ok: Bool) {
        lock.lock()
        done = true
        if !ok { failed = true }
        let w = waiter
        waiter = nil
        lock.unlock()
        w?.resume()
    }

    func next() async -> Data? {
        while true {
            lock.lock()
            if !chunks.isEmpty {
                let d = chunks.removeFirst()
                lock.unlock()
                return d
            }
            let finished = done
            lock.unlock()
            if finished { return nil }
            await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                lock.lock()
                if !chunks.isEmpty || done {
                    lock.unlock()
                    c.resume()
                } else {
                    waiter = c
                    lock.unlock()
                }
            }
        }
    }
}

/// Hands the current speech request to the audio-thread tap.
private final class RequestBox: @unchecked Sendable {
    private let lock = NSLock()
    private var req: SFSpeechAudioBufferRecognitionRequest?
    func set(_ r: SFSpeechAudioBufferRecognitionRequest?) { lock.lock(); req = r; lock.unlock() }
    func append(_ b: AVAudioPCMBuffer) { lock.lock(); let r = req; lock.unlock(); r?.append(b) }
}
