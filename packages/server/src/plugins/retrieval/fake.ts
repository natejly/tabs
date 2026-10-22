import type { Embedder } from './store.js'

const DIMS = 64
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'in', 'on', 'for', 'is', 'are', 'was', 'i', 'my', 'we', 'it', 'at', 'with', 'about', 'want'])
// Synonym groups share one key so a paraphrase lands near its source.
const SYN: Record<string, string> = {}
for (const g of [['car', 'automobile', 'vehicle'], ['buy', 'purchase', 'bought'], ['doctor', 'physician'], ['cheap', 'inexpensive'], ['start', 'begin'], ['big', 'large'], ['rotate', 'change']]) for (const w of g) SYN[w] = g[0]!

function wordVec(w: string): Float32Array {
  let h = 2166136261
  for (const ch of w) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  const v = new Float32Array(DIMS)
  for (let i = 0; i < DIMS; i++) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; v[i] = ((h >>> 0) / 0xffffffff) * 2 - 1 }
  return v
}
const stem = (w: string) => (w.length > 3 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)

/** Deterministic 64-d bag-of-words embedder for tests. */
export class FakeEmbedder implements Embedder {
  id = 'fake-bow-64'
  dims = DIMS
  minSim = 0.20
  async embed(texts: string[], kind: 'query' | 'document'): Promise<Float32Array[]> {
    return texts.map((t) => {
      const body = kind === 'query' ? t.replace(/^task: [^|]*\| query: /, '') : t.replace(/^title: [^|]*\| text: /, '')
      const v = new Float32Array(DIMS)
      for (const raw of body.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (STOP.has(raw)) continue
        const w = SYN[stem(raw)] ?? SYN[raw] ?? stem(raw)
        wordVec(SYN[w] ?? w).forEach((x, i) => (v[i]! += x))
      }
      const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1
      return v.map((x) => x / n)
    })
  }
}
