import AVFoundation
import BoathouseKit
import Foundation
import Speech

enum VoiceStore {
    static let key = "boathouse.voice"
    static var picked: String {
        get { UserDefaults.standard.string(forKey: key) ?? "openai:alloy" }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
    /// Voices the pickers offer: this language's first dozen, or any if none match.
    static var deviceVoices: [AVSpeechSynthesisVoice] {
        let lang = AVSpeechSynthesisVoice.currentLanguageCode()
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == lang }
        return Array((all.isEmpty ? AVSpeechSynthesisVoice.speechVoices() : all).prefix(12))
    }
    /// Live-call settings, the desktop panel's Speed and "Pause before I finish". The Mac's own copies are not on the phone API.
    static var wpm: Int {
        get { UserDefaults.standard.object(forKey: "boathouse.voice.wpm") as? Int ?? 160 }
        set { UserDefaults.standard.set(newValue, forKey: "boathouse.voice.wpm") }
    }
    static var pause: Double {
        get { UserDefaults.standard.object(forKey: "boathouse.voice.pause") as? Double ?? 0.5 }
        set { UserDefaults.standard.set(newValue, forKey: "boathouse.voice.pause") }
    }
    /// Call transcription: gpt-live-transcribe (default) or Apple on-device speech. Each falls back to the other.
    static var transcriber: Transcriber {
        get { Transcriber(rawValue: UserDefaults.standard.string(forKey: "boathouse.voice.transcriber") ?? "") ?? .live }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "boathouse.voice.transcriber") }
    }
    static var pushToTalk: Bool {
        get { UserDefaults.standard.bool(forKey: "boathouse.voice.ptt") }
        set { UserDefaults.standard.set(newValue, forKey: "boathouse.voice.ptt") }
    }
}

/// Hold-to-talk recording and read-aloud playback. Server audio when it works; the phone speaks otherwise.
@MainActor
@Observable
final class VoiceSession {
    var recording = false
    var playing = false
    /// Mic permission was refused; the composer shows a message.
    var micDenied = false
    private var recorder: AVAudioRecorder?
    private var file: URL?
    private var player: AVAudioPlayer?
    private let synth = AVSpeechSynthesizer()

    func beginHold() {
        guard !recording else { return }
        switch AVAudioApplication.shared.recordPermission {
        case .denied: micDenied = true; return
        case .undetermined: Task { _ = await AVAudioApplication.requestRecordPermission() }; return
        default: micDenied = false
        }
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker])
            try session.setActive(true)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("talk-\(UUID().uuidString).m4a")
            let rec = try AVAudioRecorder(url: url, settings: [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
            ])
            rec.record()
            recorder = rec
            file = url
            recording = true
        } catch {
            recording = false
        }
    }

    func endHold() -> Data? {
        recorder?.stop()
        recording = false
        defer { recorder = nil }
        guard let file else { return nil }
        return try? Data(contentsOf: file)
    }

    func play(_ data: Data) {
        stop()
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio)
        try? session.setActive(true)
        player = try? AVAudioPlayer(data: data)
        player?.play()
        playing = player?.isPlaying == true
    }

    func speak(_ text: String, voice: String?) {
        stop()
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        let utterance = AVSpeechUtterance(string: String(text.prefix(4000)))
        if let voice {
            utterance.voice = AVSpeechSynthesisVoice(identifier: voice) ?? AVSpeechSynthesisVoice.speechVoices().first { $0.name == voice }
        }
        synth.speak(utterance)
        playing = true
    }

    func stop() {
        player?.stop()
        synth.stopSpeaking(at: .immediate)
        playing = false
    }

    /// On-device transcript for a recording the server could not take. Nil when speech recognition is off.
    static func deviceTranscript(_ data: Data) async -> String? {
        let allowed = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
        }
        guard allowed, let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("talk-\(UUID().uuidString).m4a")
        guard (try? data.write(to: url)) != nil else { return nil }
        return await withCheckedContinuation { c in
            let gate = NSLock()
            var done = false
            let finish: (String?) -> Void = { text in
                gate.lock()
                defer { gate.unlock() }
                if done { return }
                done = true
                c.resume(returning: text)
            }
            recognizer.recognitionTask(with: SFSpeechURLRecognitionRequest(url: url)) { result, error in
                if let result, result.isFinal { finish(result.bestTranscription.formattedString) }
                else if error != nil { finish(nil) }
            }
            // ponytail: one-shot wait; a recognizer that never calls back would hang the composer
            Task { try? await Task.sleep(for: .seconds(8)); finish(nil) }
        }
    }
}
