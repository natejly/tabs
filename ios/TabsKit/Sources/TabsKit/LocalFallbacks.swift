import Foundation

/// Features running on a local stand-in because no cloud key is saved. Mirrors `localFallbacks` in packages/protocol: keep the text identical.
public struct LocalFallback: Equatable, Sendable {
    public enum Feature: String, Sendable { case search, quickChecks = "quick-checks", background }
    public var feature: Feature
    public var title: String
    public var note: String

    public static func list(openaiKey: Bool, fireworksKey: Bool = false, retrieval: String? = nil, anthropicKey: Bool = false, chatgptPlan: Bool = false, quickModel: String? = nil, backgroundModel: String? = nil, localRuntime: Bool = false, quickLocal: Bool = false) -> [LocalFallback] {
        var out: [LocalFallback] = []
        let engine = retrieval ?? "local"
        let noEmbedKey = engine == "local" ? (!openaiKey && !fireworksKey) : engine == "openai" ? !openaiKey : engine == "fireworks" ? !fireworksKey : false
        if noEmbedKey {
            out.append(LocalFallback(feature: .search, title: "Memory and search", note: "Search uses a small on-device model (EmbeddingGemma, 270M) instead of a cloud embedding model, so it finds fewer loosely worded matches."))
        }
        if let q = quickModel, q.hasPrefix("decisions:") || q.hasPrefix("openai:"), !openaiKey, !chatgptPlan {
            out.append(LocalFallback(feature: .quickChecks, title: "Quick checks", note: quickLocal
                ? "Without a ChatGPT sign-in, quick checks run on a small local model (Qwen3 1.7B). It is less accurate than the cloud model."
                : "Without a ChatGPT sign-in, quick checks are off. Pick a local model under Quick checks to download one (about 2 GB)."))
        }
        if let b = backgroundModel {
            let p = b.split(separator: ":", maxSplits: 1).first.map(String.init) ?? ""
            let keyed = p == "anthropic" ? anthropicKey : p == "openai" ? (openaiKey || chatgptPlan) : p == "fireworks" ? fireworksKey : true
            if !keyed {
                out.append(LocalFallback(feature: .background, title: "Background jobs", note: localRuntime
                    ? "Without a connected background model, memory capture, summaries and approval reviews run on a local model. They are slower and less accurate."
                    : "Without a connected background model, background jobs (memory capture, summaries, approval reviews) will not run until you turn on the Claude plan, sign in with ChatGPT or start a local model runtime."))
            }
        }
        return out
    }
}
