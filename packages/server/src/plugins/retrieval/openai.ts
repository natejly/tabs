import { postJson } from '../../providers/wire.js'
import { DIMS, truncateNormalize, type Embedder } from './embedder.js'

const URL_ = 'https://api.openai.com/v1/embeddings'
export const NO_KEY = 'No OpenAI API key: add one in Settings → Providers'

export class OpenAIEmbedder implements Embedder {
  id = 'openai:text-embedding-3-small@256'
  dims = DIMS
  minSim = 0.30 // unmeasured; OpenAI cosines run lower than Gemma's, so conservative until measured on this corpus
  /** `key` is read per call so a key added later is picked up; `f` is the fetch seam for tests. */
  constructor(private key: () => string | undefined, private f: typeof fetch = fetch) {}
  async embed(texts: string[], _kind: 'query' | 'document', o?: { signal?: AbortSignal }): Promise<Float32Array[]> {
    const key = this.key()
    if (!key) throw new Error(NO_KEY)
    const out: Float32Array[] = []
    for (let i = 0; i < texts.length; i += 64) {
      const input = texts.slice(i, i + 64)
      const res = await postJson('OpenAI', this.f, URL_, key, { model: 'text-embedding-3-small', input, dimensions: this.dims }, o?.signal)
      const data = ((await res.json()) as { data?: { embedding: number[]; index?: number }[] }).data ?? []
      if (data.length !== input.length) throw new Error(`OpenAI returned ${data.length} embeddings for ${input.length} inputs`)
      for (const d of [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) out.push(truncateNormalize(d.embedding, this.dims))
    }
    return out
  }
}
