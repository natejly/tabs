import { postJson } from '../../providers/wire.js'
import { DIMS, truncateNormalize, type Embedder } from './embedder.js'

const URL_ = 'https://api.fireworks.ai/inference/v1/embeddings'
export const NO_KEY = 'No Fireworks API key: add one in Settings → Providers'
const INSTRUCT = (q: string) => `Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: ${q}`

export class FireworksEmbedder implements Embedder {
  id = 'fireworks:qwen3-embedding-8b'
  dims = DIMS
  minSim = 0.50 // unmeasured; conservative until Qwen3 scores are measured on this corpus
  /** `key` is read per call so a key added later is picked up; `f` is the fetch seam for tests. */
  constructor(private key: () => string | undefined, private f: typeof fetch = fetch) {}
  async embed(texts: string[], kind: 'query' | 'document', o?: { signal?: AbortSignal }): Promise<Float32Array[]> {
    const key = this.key()
    if (!key) throw new Error(NO_KEY)
    const out: Float32Array[] = []
    for (let i = 0; i < texts.length; i += 64) {
      const input = texts.slice(i, i + 64).map((t) => (kind === 'query' ? INSTRUCT(t) : t))
      const res = await postJson('Fireworks', this.f, URL_, key, { model: 'fireworks/qwen3-embedding-8b', input, dimensions: this.dims, normalize: true }, o?.signal)
      const data = ((await res.json()) as { data?: { embedding: number[]; index?: number }[] }).data ?? []
      if (data.length !== input.length) throw new Error(`Fireworks returned ${data.length} embeddings for ${input.length} inputs`)
      for (const d of [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) out.push(truncateNormalize(d.embedding, this.dims))
    }
    return out
  }
}
