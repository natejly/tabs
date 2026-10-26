import Foundation

/// Features running on a local stand-in because no cloud key is saved. Mirrors `localFallbacks` in packages/protocol/src/voice/localFallbacks.ts: keep the text identical.
public struct LocalFallback: Equatable, Sendable {
    public enum Feature: String, Sendable { case voice, dictation, search }
    public var feature: Feature
    public var title: String
    public var note: String

    public static func list(openaiKey: Bool, fireworksKey: Bool = false, retrieval: String? = nil) -> [LocalFallback] {
        var out: [LocalFallback] = []
        if !openaiKey {
            out.append(LocalFallback(feature: .voice, title: "Hands-free voice", note: "Without an OpenAI key there is no live Realtime voice. Hands-free talk uses local speech recognition, one turn at a time, so replies start later."))
            out.append(LocalFallback(feature: .dictation, title: "Dictation", note: "Dictation runs on this computer with a small whisper model. It is less accurate than OpenAI, especially with accents and noise."))
        }
        if (retrieval ?? "local") == "local" && !openaiKey && !fireworksKey {
            out.append(LocalFallback(feature: .search, title: "Memory and search", note: "Search uses a small on-device model (EmbeddingGemma, 270M) instead of a cloud embedding model, so it finds fewer loosely worded matches."))
        }
        return out
    }

    /// From the Mac's `/api/voice`. Nothing until the Mac has answered.
    public static func list(for info: VoiceInfo?) -> [LocalFallback] {
        guard let ready = info?.transcriber.openaiReady else { return [] }
        return list(openaiKey: ready)
    }
}
