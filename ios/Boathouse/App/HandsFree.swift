import AVFoundation
import BoathouseKit
import Speech

/// Hands-free call on the pipeline: on-device speech recognition, then the Bot's reply read aloud on the phone.
@MainActor
@Observable
final class HandsFree {
    var live = false
    var playing = false
    var botBusy = false
    var status = "Connecting…"
    var spoken: String?
    var onTranscript: (String) -> Void = { _ in }
    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private let synth = AVSpeechSynthesizer()
    private var stopped = false

    func start() async {
        stopped = false
        let allowed = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
        }
        guard !stopped else { return }
        guard allowed, let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else {
            status = "Speech recognition is off on this iPhone."
            return
        }
        do {
            applyRoute()
            try listen(recognizer)
            live = true
            status = "Listening"
        } catch {
            status = "The microphone is off for Boathouse."
            stop()
        }
    }

    func speak(_ text: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        spoken = words
        playing = true
        let utterance = AVSpeechUtterance(string: String(words.prefix(4000)))
        synth.speak(utterance)
    }

    func stopSpeaking() {
        synth.stopSpeaking(at: .immediate)
        playing = false
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        live = false
        playing = false
        task?.cancel()
        task = nil
        request?.endAudio()
        request = nil
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        synth.stopSpeaking(at: .immediate)
        Task.detached { try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) }
    }

    private func listen(_ recognizer: SFSpeechRecognizer) throws {
        let audio = AVAudioEngine()
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak req] buffer, _ in
            req?.append(buffer)
        }
        audio.prepare()
        try audio.start()
        engine = audio
        request = req
        task = recognizer.recognitionTask(with: req) { [weak self] result, _ in
            guard let self, let result, result.isFinal else { return }
            let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            Task { @MainActor in
                guard self.live, !text.isEmpty else { return }
                self.onTranscript(text)
                self.restart()
            }
        }
    }

    /// A recognition task ends on the first final result. Start another so the next sentence is heard.
    private func restart() {
        guard live, !stopped, let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else { return }
        task?.cancel()
        request?.endAudio()
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        try? listen(recognizer)
    }

    private func applyRoute() {
        let session = AVAudioSession.sharedInstance()
        let bt = TalkAudio.bluetooth(session.currentRoute.outputs.map(\.portType.rawValue))
        var options: AVAudioSession.CategoryOptions = [.allowBluetoothHFP]
        if TalkAudio.useSpeaker(bluetooth: bt) { options.insert(.defaultToSpeaker) }
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        try? session.setActive(true)
    }
}
