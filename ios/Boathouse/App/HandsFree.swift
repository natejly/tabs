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
    var muted = false { didSet { muted ? stopListening() : resumeListening() } }
    var ptt = VoiceStore.pushToTalk { didSet { VoiceStore.pushToTalk = ptt; stopListening(); resumeListening() } }
    var spoken: String?
    var onTranscript: (String) -> Void = { _ in }
    var onInterrupt: () -> Void = {}
    var onEnd: () -> Void = {}
    /// Server audio for an `openai:` voice. Nil falls back to the phone's voice.
    var serverAudio: (String, String) async -> Data? = { _, _ in nil }
    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var silence: Task<Void, Never>?
    private var ticker: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    private let synth = AVSpeechSynthesizer()
    private var player: AVAudioPlayer?
    private let done = SpeechDone()
    private var generation = 0
    private var live = false
    private var stopped = false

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
        guard allowed, SFSpeechRecognizer()?.isAvailable == true else { problem = .speech; return }
        done.finished = { [weak self] in Task { @MainActor in self?.send(.tts(false)) } }
        observe()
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

    func send(_ event: TalkEvent) {
        let r = TalkMachine.reduce(machine, event)
        machine = r.state
        for a in r.actions {
            switch a {
            case .stopSpeech: stopSpeaking()
            case .interrupt: onInterrupt()
            case .send(let text): add(.user, text); onTranscript(text)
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
        send(.tts(true))
        let picked = VoiceStore.picked
        let route = VoicePick.route(picked: picked, openaiVoices: picked.hasPrefix("openai:") ? [String(picked.dropFirst(7))] : [])
        Task {
            if case .server(let name) = route, let data = await serverAudio(String(words.prefix(4000)), name), let p = try? AVAudioPlayer(data: data) {
                guard machine.ttsPlaying, !stopped else { return }
                p.delegate = done
                p.isMeteringEnabled = true
                player = p
                p.play()
                return
            }
            guard machine.ttsPlaying, !stopped else { return }
            let utterance = AVSpeechUtterance(string: String(words.prefix(4000)))
            utterance.rate = TalkAudio.rate(wpm: VoiceStore.wpm)
            if case .device(let id?) = route { utterance.voice = AVSpeechSynthesisVoice(identifier: id) ?? AVSpeechSynthesisVoice.speechVoices().first { $0.name == id } }
            synth.delegate = done
            synth.speak(utterance)
        }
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
        stopSpeaking()
        Task.detached { try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) }
    }

    private func add(_ who: TalkLine.Who, _ text: String) { lines.append(TalkLine(id: lines.count, who: who, text: text)) }

    private func stopSpeaking() {
        synth.stopSpeaking(at: .immediate)
        player?.stop()
        player = nil
    }

    private func resumeListening() {
        if live, !muted, !ptt, !stopped { listen() }
    }

    private func listen() {
        stopListening()
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else { problem = .speech; return }
        let audio = AVAudioEngine()
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        let input = audio.inputNode
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak self, weak req] buffer, _ in
            req?.append(buffer)
            let level = Self.rms(buffer)
            Task { @MainActor in self?.micLevel = level }
        }
        audio.prepare()
        do { try audio.start() } catch { problem = .mic; return }
        problem = nil
        engine = audio
        request = req
        generation += 1
        let gen = generation
        task = recognizer.recognitionTask(with: req) { [weak self] result, _ in
            guard let result else { return }
            let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            let final = result.isFinal
            Task { @MainActor in self?.heard(text, final: final, gen: gen) }
        }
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
        if let p = player, p.isPlaying {
            p.updateMeters()
            return Double(pow(10, p.averagePower(forChannel: 0) / 20))
        }
        // ponytail: AVSpeechSynthesizer can't be metered, so speech gets a gentle fake level; write to a buffer with AVSpeechSynthesizer.write for the real one
        return machine.ttsPlaying ? 0.07 + 0.04 * sin(Date.timeIntervalSinceReferenceDate * 9) : 0
    }

    private func heard(_ text: String, final: Bool, gen: Int) {
        guard gen == generation, !text.isEmpty else { return }
        // ponytail: any words while we speak count as barge-in; voice-chat echo cancellation keeps our own voice out
        if heardNow.isEmpty, machine.ttsPlaying { Haptics.nudge(); send(.speechStart) }
        heardNow = text
        silence?.cancel()
        if final { finish() } else if !ptt {
            let wait = VoiceStore.pause
            silence = Task { try? await Task.sleep(for: .seconds(wait)); if !Task.isCancelled { finish() } }
        }
    }

    /// The owner stopped (pause elapsed or button released): send what was heard and listen for the next sentence.
    private func finish() {
        silence?.cancel()
        let text = heardNow
        heardNow = ""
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
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        heardNow = ""
    }

    private func applyRoute() {
        let session = AVAudioSession.sharedInstance()
        let priv = TalkAudio.privateRoute(session.currentRoute.outputs.map(\.portType.rawValue))
        var options: AVAudioSession.CategoryOptions = [.allowBluetoothHFP]
        if TalkAudio.useSpeaker(privateRoute: priv) { options.insert(.defaultToSpeaker) }
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        try? session.setActive(true)
    }

    private func observe() {
        let nc = NotificationCenter.default
        observers = [
            nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
                let why = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init)
                guard why == .newDeviceAvailable || why == .oldDeviceUnavailable else { return }
                Task { @MainActor in self?.applyRoute() }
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
