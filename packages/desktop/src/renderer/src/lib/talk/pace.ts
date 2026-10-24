/** How a streamed reply plays: synthesis starts when a chunk is ready, and a prefetched chunk starts as the previous one ends. */
export interface PaceChunk { at: number; words: number }

export function paceChunks(chunks: PaceChunk[], o: { wpm: number; synthMs: number; prefetch: boolean }): { firstTokenToAudio: number; gapMs: number; wpm: number; words: number } {
  let end = 0
  let first = 0
  let gap = 0
  let words = 0
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i]!
    const ready = o.prefetch || i === 0 ? ch.at + o.synthMs : end + o.synthMs
    const start = i === 0 ? ready : Math.max(ready, end)
    if (i === 0) first = start
    else gap += start - end
    end = start + (ch.words / o.wpm) * 60_000
    words += ch.words
  }
  const span = Math.max(1, end - first)
  return { firstTokenToAudio: first, gapMs: gap, wpm: words / (span / 60_000), words }
}
