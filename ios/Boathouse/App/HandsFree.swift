import AVFoundation
import BoathouseKit
import Foundation

extension Notification.Name { static let boathouseTalk = Notification.Name("boathouse.talk") }

/// Hands-free call. The phone holds a short-lived token and talks to OpenAI directly. The API key stays on the Mac.
@MainActor
@Observable
final class HandsFree {
    var live = false
    var playing = false
    var botBusy = false
    var status = "Connecting…"
    var spoken: String?
    var onTranscript: (String) -> Void = { _ in }
    var onBarge: () -> Void = {}
    private var task: URLSessionWebSocketTask?
    private var engine: AVAudioEngine?
    private var player: AVAudioPlayerNode?
    private var queued = 0
    private var observers: [NSObjectProtocol] = []
    private var stopped = false

    func start(api: BoathouseAPI, voice: String) async {
        stopped = false
        do {
            let ticket = try await api.realtimeSession(voice: voice)
            guard ticket.url.hasPrefix("wss://"), ticket.token.hasPrefix("ek_") else {
                status = "Voice failed. Try again."
                return
            }
            applyRoute()
            watch()
            var req = URLRequest(url: URL(string: ticket.url)!)
            req.setValue("Bearer \(ticket.token)", forHTTPHeaderField: "Authorization")
            let socket = URLSession.shared.webSocketTask(with: req)
            task = socket
            socket.resume()
            live = true
            status = "Listening"
            receive()
            try startMic()
        } catch {
            status = error.localizedDescription
            stop()
        }
    }

    func speak(_ text: String) {
        spoken = text
        playing = true
        send(TalkWire.speak(text))
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        live = false
        playing = false
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        player?.stop()
        engine = nil
        player = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        for o in observers { NotificationCenter.default.removeObserver(o) }
        observers.removeAll()
        // setActive on the main thread makes the End button hitch.
        Task.detached { try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) }
    }

    private func receive() {
        Task { [weak self] in
            guard let self else { return }
            while self.live, let task = self.task {
                do { try await self.handle(task.receive()) }
                catch {
                    if self.live { self.status = error.localizedDescription; self.stop() }
                    return
                }
            }
        }
    }

    private func handle(_ msg: URLSessionWebSocketTask.Message) {
        let text: String
        switch msg {
        case .string(let s): text = s
        default: return
        }
        let signal = TalkWire.parse(text)
        if TalkBarge.cut(playing: playing, botBusy: botBusy, event: signal) {
            player?.stop()
            queued = 0
            playing = false
            send(TalkWire.cancel())
            onBarge()
        }
        switch signal {
        case .transcript(let t): onTranscript(t)
        case .audio(let b64): play(b64)
        case .error(let m): status = m
        default: break
        }
    }

    private func send(_ json: String) {
        guard live else { return }
        task?.send(.string(json)) { _ in }
    }

    private func play(_ b64: String) {
        let samples = TalkPCM.decode(b64)
        guard !samples.isEmpty, let player, let engine else { return }
        guard let fmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24_000, channels: 1, interleaved: false),
              let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(samples.count)) else { return }
        buf.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { src in
            if let p = src.baseAddress { buf.floatChannelData?[0].update(from: p, count: samples.count) }
        }
        if player.engine !== engine { engine.attach(player); engine.connect(player, to: engine.mainMixerNode, format: fmt) }
        queued += 1
        playing = true
        player.scheduleBuffer(buf, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.queued = max(0, self.queued - 1)
                if self.queued == 0 { self.playing = false }
            }
        }
        if !player.isPlaying { player.play() }
    }

    private func startMic() throws {
        let engine = AVAudioEngine()
        let player = AVAudioPlayerNode()
        engine.attach(player)
        let fmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24_000, channels: 1, interleaved: false)
        engine.connect(player, to: engine.mainMixerNode, format: fmt)
        let input = engine.inputNode
        let rate = input.outputFormat(forBus: 0).sampleRate
        // ponytail: keep every Nth sample to land on 24 kHz. A resampler if a mic rate is not a multiple of 24 kHz.
        let step = max(1, Int((rate / 24_000).rounded()))
        input.installTap(onBus: 0, bufferSize: 2400, format: nil) { [weak self] buffer, _ in
            guard let ch = buffer.floatChannelData?[0] else { return }
            let n = Int(buffer.frameLength)
            var samples: [Float] = []
            samples.reserveCapacity(n / step)
            var i = 0
            while i < n { samples.append(ch[i]); i += step }
            let b64 = TalkPCM.encode(samples)
            Task { @MainActor in self?.send(TalkWire.append(audio: b64)) }
        }
        engine.prepare()
        try engine.start()
        self.engine = engine
        self.player = player
    }

    private func applyRoute() {
        let session = AVAudioSession.sharedInstance()
        let bt = TalkAudio.bluetooth(session.currentRoute.outputs.map(\.portType.rawValue))
        var options: AVAudioSession.CategoryOptions = [.allowBluetoothHFP]
        if TalkAudio.useSpeaker(bluetooth: bt) { options.insert(.defaultToSpeaker) }
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        try? session.setActive(true)
    }

    private func watch() {
        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            if raw == AVAudioSession.InterruptionType.began.rawValue {
                Task { @MainActor in self?.stop() }
            }
        })
        observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.applyRoute() }
        })
    }
}
