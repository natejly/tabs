export interface LocalFallbackInput {
  /** An OpenAI API key is saved (env or Settings). */
  openaiKey: boolean
  /** A Fireworks API key is saved. */
  fireworksKey?: boolean
  /** The chosen search engine; absent reads as local. */
  retrieval?: 'local' | 'fireworks' | 'openai' | 'keyword'
}
export interface LocalFallback { feature: 'voice' | 'dictation' | 'search'; title: string; note: string }

/** Features that run on a local stand-in because no cloud key is saved, and what is lower quality. Mirrored in BoathouseKit's LocalFallbacks.swift: keep the text identical. */
export function localFallbacks(i: LocalFallbackInput): LocalFallback[] {
  const out: LocalFallback[] = []
  if (!i.openaiKey) {
    out.push({ feature: 'voice', title: 'Hands-free voice', note: 'Without an OpenAI key there is no live Realtime voice. Hands-free talk uses local speech recognition, one turn at a time, so replies start later.' })
    out.push({ feature: 'dictation', title: 'Dictation', note: 'Dictation runs on this computer with a small whisper model. It is less accurate than OpenAI, especially with accents and noise.' })
  }
  if ((i.retrieval ?? 'local') === 'local' && !i.openaiKey && !i.fireworksKey) out.push({ feature: 'search', title: 'Memory and search', note: 'Search uses a small on-device model (EmbeddingGemma, 270M) instead of a cloud embedding model, so it finds fewer loosely worded matches.' })
  return out
}
