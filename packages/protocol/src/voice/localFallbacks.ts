export interface LocalFallbackInput {
  /** An OpenAI API key is saved (env or Settings). */
  openaiKey: boolean
  /** A Fireworks API key is saved. */
  fireworksKey?: boolean
  /** The chosen search engine; absent reads as local. */
  retrieval?: 'local' | 'fireworks' | 'openai' | 'keyword'
  /** An Anthropic API key is saved. */
  anthropicKey?: boolean
  /** A ChatGPT plan is connected. It covers chat and background models on OpenAI, not audio or embeddings. */
  chatgptPlan?: boolean
  /** Settings.quickChecks.model ('decisions:*' or 'openai:*' are OpenAI). Set it to report quick checks. */
  quickModel?: string
  /** Model background jobs use ('anthropic:*' by default). Set it to report background jobs. */
  backgroundModel?: string
  /** A local model server is RUNNING (installed alone does not count). Background jobs only fall back to it then. */
  localRuntime?: boolean
  /** Quick checks run locally: the server's quick-check engine is 'local' (the Qwen3 1.7B GGUF is already downloaded). */
  quickLocal?: boolean
  /** Set to report read-aloud (text to speech). */
  speech?: boolean
}
export interface LocalFallback { feature: 'voice' | 'dictation' | 'search' | 'quick-checks' | 'background' | 'speech'; title: string; note: string }

/** Features that run on a local stand-in because no cloud key is saved, and what is lower quality. Mirrored in BoathouseKit's LocalFallbacks.swift: keep the text identical. */
export function localFallbacks(i: LocalFallbackInput): LocalFallback[] {
  const out: LocalFallback[] = []
  if (!i.openaiKey) {
    out.push({ feature: 'voice', title: 'Hands-free voice', note: 'Without an OpenAI key there is no live Realtime voice. Hands-free talk uses local speech recognition, one turn at a time, so replies start later.' })
    out.push({ feature: 'dictation', title: 'Dictation', note: 'Dictation runs on this computer with a small whisper model. It is less accurate than OpenAI, especially with accents and noise.' })
  }
  const engine = i.retrieval ?? 'local'
  const noEmbedKey = engine === 'local' ? !i.openaiKey && !i.fireworksKey : engine === 'openai' ? !i.openaiKey : engine === 'fireworks' ? !i.fireworksKey : false
  if (noEmbedKey) out.push({ feature: 'search', title: 'Memory and search', note: 'Search uses a small on-device model (EmbeddingGemma, 270M) instead of a cloud embedding model, so it finds fewer loosely worded matches.' })
  if (i.quickModel && /^(decisions|openai):/.test(i.quickModel) && !i.openaiKey && !i.chatgptPlan) {
    out.push({ feature: 'quick-checks', title: 'Quick checks', note: i.quickLocal
      ? 'Without an OpenAI key or ChatGPT plan, quick checks run on a small local model (Qwen3 1.7B). It is less accurate than the cloud model.'
      : 'Without an OpenAI key or ChatGPT plan, quick checks are off. Pick a local model under Quick checks to download one (about 2 GB).' })
  }
  if (i.backgroundModel) {
    const p = i.backgroundModel.split(':')[0]
    const keyed = p === 'anthropic' ? i.anthropicKey : p === 'openai' ? i.openaiKey || i.chatgptPlan : p === 'fireworks' ? i.fireworksKey : true
    if (!keyed) out.push({ feature: 'background', title: 'Background jobs', note: i.localRuntime
      ? 'Without a key for the background model, memory capture, summaries and approval reviews run on a local model. They are slower and less accurate.'
      : 'Without a key for the background model, background jobs (memory capture, summaries, approval reviews) will not run until you add a key or start a local model runtime.' })
  }
  if (i.speech && !i.openaiKey) out.push({ feature: 'speech', title: 'Read aloud', note: 'Without an OpenAI key, replies are read aloud with the macOS voice instead of an OpenAI voice, which sounds less natural.' })
  return out
}
