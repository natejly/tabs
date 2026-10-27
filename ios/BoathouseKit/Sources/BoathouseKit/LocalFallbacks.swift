import Foundation

/// Features running on a local stand-in because no cloud key is saved. Mirrors `localFallbacks` in packages/protocol/src/voice/localFallbacks.ts: keep the text identical.
public struct LocalFallback: Equatable, Sendable {
    public enum Feature: String, Sendable { case voice, dictation, search, quickChecks = "quick-checks", background, speech }
    public var feature: Feature
    public var title: String
    public var note: String

    public static func list(openaiKey: Bool, fireworksKey: Bool = false, retrieval: String? = nil, anthropicKey: Bool = false, chatgptPlan: Bool = false, quickModel: String? = nil, backgroundModel: String? = nil, localRuntime: Bool = false, quickLocal: Bool = false, speech: Bool = false) -> [LocalFallback] {
        var out: [LocalFallback] = []
        if !openaiKey {
            out.append(LocalFallback(feature: .voice, title: "Hands-free voice", note: "Without an OpenAI key there is no live Realtime voice. Hands-free talk uses local speech recognition, one turn at a time, so replies start later."))
            out.append(LocalFallback(feature: .dictation, title: "Dictation", note: "Dictation runs on this computer with a small whisper model. It is less accurate than OpenAI, especially with accents and noise."))
        }
        let engine = retrieval ?? "local"
        let noEmbedKey = engine == "local" ? (!openaiKey && !fireworksKey) : engine == "openai" ? !openaiKey : engine == "fireworks" ? !fireworksKey : false
        if noEmbedKey {
            out.append(LocalFallback(feature: .search, title: "Memory and search", note: "Search uses a small on-device model (EmbeddingGemma, 270M) instead of a cloud embedding model, so it finds fewer loosely worded matches."))
        }
        if let q = quickModel, q.hasPrefix("decisions:") || q.hasPrefix("openai:"), !openaiKey, !chatgptPlan {
            out.append(LocalFallback(feature: .quickChecks, title: "Quick checks", note: quickLocal
                ? "Without an OpenAI key or ChatGPT plan, quick checks run on a small local model (Qwen3 1.7B). It is less accurate than the cloud model."
                : "Without an OpenAI key or ChatGPT plan, quick checks are off. Pick a local model under Quick checks to download one (about 2 GB)."))
        }
        if let b = backgroundModel {
            let p = b.split(separator: ":", maxSplits: 1).first.map(String.init) ?? ""
            let keyed = p == "anthropic" ? anthropicKey : p == "openai" ? (openaiKey || chatgptPlan) : p == "fireworks" ? fireworksKey : true
            if !keyed {
                out.append(LocalFallback(feature: .background, title: "Background jobs", note: localRuntime
                    ? "Without a key for the background model, memory capture, summaries and approval reviews run on a local model. They are slower and less accurate."
                    : "Without a key for the background model, background jobs (memory capture, summaries, approval reviews) will not run until you add a key or start a local model runtime."))
            }
        }
        if speech && !openaiKey {
            out.append(LocalFallback(feature: .speech, title: "Read aloud", note: "Without an OpenAI key, replies are read aloud with the macOS voice instead of an OpenAI voice, which sounds less natural."))
        }
        return out
    }

    /// From the Mac's `/api/voice`. Nothing until the Mac has answered.
    public static func list(for info: VoiceInfo?) -> [LocalFallback] {
        guard let ready = info?.transcriber.openaiReady else { return [] }
        return list(openaiKey: ready)
    }
}
