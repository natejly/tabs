// Per-track chunker: one recorder, stopped and restarted every chunkMs so every upload is a complete webm.
export const CHUNK_MS = 30_000
export const SAMPLE_MS = 100
/** Max RMS (0..1) of a window under this = silence: not uploaded (saves cost, avoids hallucinated text). */
export const SILENCE_RMS = 0.01
/** Fast mode (overlay open): cut early at a pause after speech so answers see text sooner. */
export const FAST_MIN_MS = 4000
export const FAST_SILENCE_MS = 700

export interface Rec { start(): void; stop(): Promise<Blob> }
/** `fast`: cut at a pause with the overlay open; `end`: wall-clock ms when the speech stopped (latency log). */
export interface Chunk { track: 'me' | 'them'; seq: number; t0: number; blob: Blob; fast?: boolean; end?: number }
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
  /** True while the assist overlay is open. */
  fast?: () => boolean
  /** Pause length that cuts a fast chunk (default FAST_SILENCE_MS); read on every sample so a setting applies at once. */
  silenceMs?: () => number
  /** First sequence number (default 0): a chunker restarted after a pause continues the track's numbering, since a repeated seq replaces the earlier chunk. */
  seq0?: number
}

export function createChunker(d: ChunkerDeps) {
  const chunkMs = d.chunkMs ?? CHUNK_MS
  let rec: Rec | null = null
  let cancel: (() => void) | null = null
  let winStart = 0, peak = 0, spoke = false, quietSince: number | null = null, seq = d.seq0 ?? 0, busy: Promise<void> = Promise.resolve(), stopped = false

  const begin = () => { winStart = d.now(); peak = 0; spoke = false; quietSince = null }
  /** Ends the current window; restarts a recorder unless final. A throwing start leaves `rec` set so stop() still releases it. */
  async function rotate(final: boolean, pause: boolean) {
    const old = rec, t0 = winStart - d.startedAt, silent = peak < SILENCE_RMS, end = pause && quietSince !== null ? quietSince : undefined
    rec = null
    begin()
    try {
      const blob = old ? await old.stop() : null
      if (blob && blob.size > 0 && !silent) d.onChunk({ track: d.track, seq, t0, blob, ...(pause ? { fast: true } : {}), ...(end !== undefined ? { end } : {}) })
      seq++
    } finally {
      if (!final && !stopped) { rec = d.newRecorder(); rec.start() }
    }
  }
  const run = (final: boolean, pause = false) => (busy = busy.then(() => rotate(final, pause)).catch((e) => d.onError?.(e)))

  return {
    start() {
      rec = d.newRecorder(); rec.start(); begin()
      cancel = d.every(() => {
        if (stopped) return
        const v = d.rms(), t = d.now()
        peak = Math.max(peak, v)
        if (v >= SILENCE_RMS) { spoke = true; quietSince = null } else quietSince ??= t
        const pause = d.fast?.() && spoke && t - winStart >= FAST_MIN_MS && quietSince !== null && t - quietSince >= (d.silenceMs?.() ?? FAST_SILENCE_MS)
        if (t - winStart >= chunkMs || pause) void run(false, !!pause)
      }, SAMPLE_MS)
    },
    /** The next sequence number: read after stop() to resume the track. */
    get seq() { return seq },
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
