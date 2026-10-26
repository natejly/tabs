/** Windowed file body. A 50k-line file stays a few chunks on screen. */
export const CHUNK_LINES = 80
export const CHUNK_PX = 22 * CHUNK_LINES
const BIG = 80_000

/** A canvas-channel push that means the open item `id` (showing `have`) has a newer version: refetch it in place. */
export const pushedFor = (m: { type: string; id: string; version?: number }, id: string, have?: number): boolean => m.type === 'updated' && m.id === id && m.version !== have

export const isBigFile = (text: string): boolean => text.length >= BIG

export function lineStarts(text: string): number[] {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1)
  return starts
}

/** Contiguous slices. An open fence stays in the chunk so markdown still parses, capped so one fence cannot swallow the file. */
export function mdChunks(text: string, lines = CHUNK_LINES): string[] {
  if (!text) return []
  const starts = lineStarts(text)
  const chunks: string[] = []
  let i = 0
  while (i < starts.length) {
    let j = i
    let fence = false
    let count = 0
    const cap = lines * 8 // ponytail: a huge open fence is cut here; measured chunks if a preview splits a block
    while (j < starts.length && (count < lines || fence) && count < cap) {
      const a = starts[j]!
      const b = j + 1 < starts.length ? starts[j + 1]! - 1 : text.length
      if (/^```/.test(text.slice(a, b))) fence = !fence
      j++
      count++
    }
    chunks.push(text.slice(starts[i]!, j < starts.length ? starts[j]! : text.length))
    i = j
  }
  return chunks
}

/** Indexes [from, to) of chunks covering the viewport. */
export function visibleRange(scrollTop: number, viewH: number, count: number, chunkPx = CHUNK_PX, overscan = 1): { from: number; to: number } {
  if (count <= 0) return { from: 0, to: 0 }
  const from = Math.max(0, Math.floor(scrollTop / chunkPx) - overscan)
  const to = Math.min(count, Math.max(from + 1, Math.ceil((scrollTop + Math.max(viewH, 1)) / chunkPx) + overscan))
  return { from, to }
}
