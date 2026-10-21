// Per-track chunker: one recorder, stopped and restarted every chunkMs so every upload is a complete webm.
export const CHUNK_MS = 30_000
export const SAMPLE_MS = 100
/** Max RMS (0..1) of a window under this = silence: not uploaded (saves cost, avoids hallucinated text). */
export const SILENCE_RMS = 0.01

export interface Rec { start(): void; stop(): Promise<Blob> }
export interface Chunk { track: 'me' | 'them'; seq: number; t0: number; blob: Blob }
export interface ChunkerDeps {
  track: 'me' | 'them'
  newRecorder(): Rec
  now(): number
  rms(): number
  /** Meeting start time (same clock as now()). */
  startedAt: number
  onChunk(c: Chunk): void
  onError?(e: unknown): void
  /** Calls fn every ms; returns cancel. Injected so tests drive time. */
  every(fn: () => void, ms: number): () => void
  chunkMs?: number
}

export function createChunker(d: ChunkerDeps) {
  const chunkMs = d.chunkMs ?? CHUNK_MS
  let rec: Rec | null = null
  let cancel: (() => void) | null = null
  let winStart = 0, peak = 0, seq = 0, busy: Promise<void> = Promise.resolve(), stopped = false

  const begin = () => { winStart = d.now(); peak = 0 }
  /** Ends the current window; restarts a recorder unless final. A throwing start leaves `rec` set so stop() still releases it. */
  async function rotate(final: boolean) {
    const old = rec, t0 = winStart - d.startedAt, silent = peak < SILENCE_RMS
    rec = null
    begin()
    try {
      const blob = old ? await old.stop() : null
      if (blob && blob.size > 0 && !silent) d.onChunk({ track: d.track, seq, t0, blob })
      seq++
    } finally {
      if (!final && !stopped) { rec = d.newRecorder(); rec.start() }
    }
  }
  const run = (final: boolean) => (busy = busy.then(() => rotate(final)).catch((e) => d.onError?.(e)))

  return {
    start() {
      rec = d.newRecorder(); rec.start(); begin()
      cancel = d.every(() => {
        if (stopped) return
        peak = Math.max(peak, d.rms())
        if (d.now() - winStart >= chunkMs) void run(false)
      }, SAMPLE_MS)
    },
    /** Flushes the final partial chunk; afterwards no recorder is left running, even if a restart threw. */
    async stop() {
      stopped = true
      cancel?.(); cancel = null
      await busy
      try { await run(true) } finally {
        const left = rec; rec = null
        if (left) await left.stop().catch(() => {})
      }
    },
  }
}
