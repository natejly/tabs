import Foundation

/// `GET /api/voice` (the Mac's voice plugin): what dictation and spoken replies can use right now.
public struct VoiceInfo: Codable, Equatable, Sendable {
    public struct Dictation: Codable, Equatable, Sendable { public var available: Bool; public var reason: String? }
    public struct Transcriber: Codable, Equatable, Sendable { public var chosen: String?; public var effective: String?; public var openaiReady: Bool? }
    public struct Tts: Codable, Equatable, Sendable { public var engine: String; public var voices: [String] }
    public var dictation: Dictation
    public var transcriber: Transcriber
    public var tts: Tts?
    public struct Live: Codable, Equatable, Sendable { public var enabled: Bool; public var ready: Bool }
    /// Live call transcription over a socket: off unless the Mac's switch is on and a key exists. Unverified.
    public var live: Live?
    /// Cloud voices the Mac offers for spoken replies; empty when it has no key (the phone's own voice speaks).
    public var openaiVoices: [String] { tts?.engine == "openai" ? tts?.voices ?? [] : [] }
}

public enum SpeakRoute: Equatable, Sendable { case server(String), device(String?) }

public enum VoicePick {
    /// `openai:alloy` goes to /api/voice/speak when that voice is offered. Anything else is spoken on the phone.
    public static func route(picked: String, openaiVoices: [String]) -> SpeakRoute {
        if picked.hasPrefix("openai:") {
            let name = String(picked.dropFirst("openai:".count))
            return openaiVoices.contains(name) ? .server(name) : .device(nil)
        }
        let name = picked.hasPrefix("device:") ? String(picked.dropFirst("device:".count)) : picked
        return .device(name.isEmpty ? nil : name)
    }

    /// Plain label for the transcriber the Mac is using. The phone does not change it.
    public static func engine(_ info: VoiceInfo?) -> String {
        guard let info else { return "Checking" }
        switch info.transcriber.effective ?? info.transcriber.chosen {
        case "openai": return "OpenAI"
        case "local", "whisper": return "Whisper on your Mac"
        case let other? where !other.isEmpty: return other
        default: return info.dictation.available ? "Ready" : "Not ready on your Mac"
        }
    }
}

public struct TranscribeResult: Codable, Equatable, Sendable { public var text: String }
public struct SpeakRequest: Codable, Equatable, Sendable {
    public var text: String
    public var voice: String
    public var speed: Double?
    public init(text: String, voice: String, speed: Double? = nil) { self.text = text; self.voice = voice; self.speed = speed }
}

extension BoathouseAPI {
    public func voiceInfo() async throws -> VoiceInfo { try await call("GET", "/api/voice") }

    /// Dictation: `POST /api/voice/transcribe` with the raw recording as the body.
    public func transcribe(_ audio: Data, mime: String = "audio/mp4") async throws -> String {
        var r = try request("POST", "/api/voice/transcribe", timeout: 60)
        r.httpBody = audio
        r.setValue(mime, forHTTPHeaderField: "Content-Type")
        return try JSONDecoder().decode(TranscribeResult.self, from: try await perform(r)).text
    }

    /// WAV bytes as they arrive from `POST /api/voice/speak`, so playback starts before the utterance is finished.
    public func speakAudio(text: String, voice: String, speed: Double?) -> AsyncThrowingStream<Data, Error> {
        let req: URLRequest
        do { req = try request("POST", "/api/voice/speak", body: JSONEncoder().encode(SpeakRequest(text: text, voice: voice, speed: speed)), timeout: 60) }
        catch { return AsyncThrowingStream { $0.finish(throwing: error) } }
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, resp) = try await self.session.bytes(for: req)
                    if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                        var d = Data()
                        for try await b in bytes { d.append(b); if d.count > 4096 { break } }
                        try Self.check(d, resp)
                    }
                    var buf = Data()
                    for try await b in bytes {
                        try Task.checkCancellation()
                        buf.append(b)
                        if buf.count >= 1024 { continuation.yield(buf); buf.removeAll(keepingCapacity: true) }
                    }
                    if !buf.isEmpty { continuation.yield(buf) }
                    continuation.finish()
                } catch is CancellationError {
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
