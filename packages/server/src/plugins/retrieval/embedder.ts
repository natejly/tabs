export interface Embedder {
  /** Stable id stored with every vector ('local:embeddinggemma-2-270m-q8', 'fireworks:qwen3-embedding-8b'); a change re-embeds everything. */
  id: string
  dims: number
  /** Cosine below which a semantic candidate is noise and dropped (measured per model). */
  minSim: number
  /** Normalized vectors, one per text, in order. `kind` picks the task prompt. Throws on failure (the queue retries). */
  /** False when a query-time embed would have to wait on a cold engine: search then answers from keywords only (and the engine warms up for next time). */
  ready?(): boolean
  embed(texts: string[], kind: 'query' | 'document', o?: { signal?: AbortSignal }): Promise<Float32Array[]>
}
export const DIMS = 256
/** EmbeddingGemma task prompts. Documents arrive already shaped as `title: ... | text: ...` by the store; queries arrive raw. */
export const QUERY_PREFIX = 'task: search result | query: '
export function truncateNormalize(v: ArrayLike<number>, dims = DIMS): Float32Array {
  const out = new Float32Array(dims)
  let n = 0
  for (let i = 0; i < dims; i++) { out[i] = v[i] ?? 0; n += out[i]! * out[i]! }
  n = Math.sqrt(n) || 1
  for (let i = 0; i < dims; i++) out[i] = out[i]! / n
  return out
}
