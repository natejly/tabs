/** Pure, deterministic blob geometry for Blobotar. No React. */
export interface BlobShape {
  path: string
  eyes: { dx: number; dy: number; size: number; gap: number }
  hue: number
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return h >>> 0
}

function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** Blob on a 100x100 viewBox centred at 50,50. */
export function blobShape(seed: string): BlobShape {
  const rnd = mulberry32(fnv1a(seed))
  const N = 8
  const pts = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2
    const r = 46 * (0.9 + rnd() * 0.1)
    return [50 + Math.cos(a) * r, 50 + Math.sin(a) * r] as const
  })
  // closed Catmull-Rom -> cubic bezier
  const p = (i: number) => pts[(i + N) % N]
  let path = `M${r2(pts[0][0])} ${r2(pts[0][1])}`
  for (let i = 0; i < N; i++) {
    const [p0, p1, p2, p3] = [p(i - 1), p(i), p(i + 1), p(i + 2)]
    path += `C${r2(p1[0] + (p2[0] - p0[0]) / 6)} ${r2(p1[1] + (p2[1] - p0[1]) / 6)} ${r2(p2[0] - (p3[0] - p1[0]) / 6)} ${r2(p2[1] - (p3[1] - p1[1]) / 6)} ${r2(p2[0])} ${r2(p2[1])}`
  }
  return {
    path: path + 'Z',
    eyes: { dx: r2((rnd() - 0.5) * 6), dy: r2((rnd() - 0.5) * 6), size: r2(7.5 + rnd() * 3), gap: r2(17 + rnd() * 5) },
    hue: r2((rnd() - 0.5) * 24),
  }
}

/** A stored `emoji` field doubles as a seed when it is a 4+ char base36 string. */
export const looksLikeSeed = (s?: string): s is string => !!s && s.length >= 4 && /^[a-z0-9]+$/.test(s)
export const newSeed = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, '0')
