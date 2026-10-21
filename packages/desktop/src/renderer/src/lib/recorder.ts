export type RecorderState = 'idle' | 'recording' | 'transcribing'

export const HOLD_MS = 350
export const MAX_RECORD_MS = 120_000

interface MediaRecorderLike {
  mimeType?: string
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  start(): void
  stop(): void
}
export interface RecorderOptions {
  getStream: () => Promise<MediaStream>
  MediaRecorderCtor: { new (s: MediaStream, o?: { mimeType?: string }): MediaRecorderLike; isTypeSupported?: (t: string) => boolean }
  now: () => number
  transcribe: (blob: Blob) => Promise<string>
  /** Optional level meter factory (see `analyserLevel`); tests omit it. */
  createLevel?: (stream: MediaStream) => { read(): number; close(): void }
  onChange?: (s: RecorderState) => void
  onText?: (text: string) => void
  onError?: (e: Error) => void
  /** Returns a canceller. Default wraps setTimeout. */
  setTimeoutFn?: (fn: () => void, ms: number) => () => void
}

const defaultTimer = (fn: () => void, ms: number) => { const h = setTimeout(fn, ms); return () => clearTimeout(h) }

export function createRecorder(o: RecorderOptions) {
  const timer = o.setTimeoutFn ?? defaultTimer
  let state: RecorderState = 'idle'
  let starting = false
  let gen = 0
  let stream: MediaStream | null = null
  let rec: MediaRecorderLike | null = null
  let chunks: Blob[] = []
  let startedAt = 0
  let cancelTimer: (() => void) | null = null
  let lvl: { read(): number; close(): void } | null = null
  let swallowUp = false
  let discard = false
  let resolveStop: ((t: string) => void) | null = null

  const set = (s: RecorderState) => { state = s; o.onChange?.(s) }
  const release = () => {
    cancelTimer?.(); cancelTimer = null
    try { lvl?.close() } catch { /* ignore */ }
    lvl = null
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
  }

  async function start(): Promise<void> {
    if (state !== 'idle' || starting) return
    starting = true
    const my = ++gen
    try {
      const s = await o.getStream()
      if (my !== gen) { s.getTracks().forEach((t) => t.stop()); return }
      stream = s
      const mimeType = o.MediaRecorderCtor.isTypeSupported?.('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4'
      rec = new o.MediaRecorderCtor(s, { mimeType })
      chunks = []; discard = false
      const r = rec
      r.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data) }
      r.onstop = () => void finish(r.mimeType || mimeType)
      try { lvl = o.createLevel?.(s) ?? null } catch { lvl = null }
      r.start()
      startedAt = o.now()
      set('recording')
      cancelTimer = timer(() => void stop(), MAX_RECORD_MS)
    } catch (e) {
      release()
      o.onError?.(e instanceof Error ? e : new Error(String(e)))
    } finally { starting = false }
  }

  async function finish(type: string): Promise<void> {
    const wasDiscard = discard
    const blob = new Blob(chunks, { type })
    chunks = []; rec = null
    release()
    if (wasDiscard || blob.size === 0) { set('idle'); resolveStop?.(''); resolveStop = null; return }
    set('transcribing')
    let text = ''
    try { text = await o.transcribe(blob); o.onText?.(text) }
    catch (e) { o.onError?.(e instanceof Error ? e : new Error(String(e))) }
    set('idle')
    resolveStop?.(text); resolveStop = null
  }

  /** Stop and transcribe. Resolves the text ('' on error / nothing recorded). */
  function stop(): Promise<string> {
    if (state !== 'recording' || !rec) return Promise.resolve('')
    cancelTimer?.(); cancelTimer = null
    return new Promise((res) => { resolveStop = res; rec!.stop() })
  }

  /** Stop all tracks and drop the audio; never calls the API. */
  function cancel(): void {
    gen++
    if (state === 'recording' && rec) {
      discard = true
      try { rec.stop() } catch { /* already stopped */ }
    }
    release()
    if (state === 'recording') { chunks = []; rec = null; set('idle') }
  }

  return {
    get state() { return state },
    /** 0..1 live level, 0 when no analyser. */
    level: () => lvl?.read() ?? 0,
    start, stop, cancel, dispose: cancel,
    /** Tap toggles; hold (>350 ms) records until release. */
    pointerDown(): void { if (state === 'recording') { swallowUp = true; void stop() } else void start() },
    pointerUp(): void {
      if (swallowUp) { swallowUp = false; return }
      if (state === 'recording' && o.now() - startedAt > HOLD_MS) void stop()
    },
  }
}
export type Recorder = ReturnType<typeof createRecorder>

/** Default level meter for the UI. */
export function analyserLevel(stream: MediaStream): { read(): number; close(): void } {
  const ctx = new AudioContext()
  const an = ctx.createAnalyser()
  an.fftSize = 512
  ctx.createMediaStreamSource(stream).connect(an)
  const buf = new Uint8Array(an.fftSize)
  return {
    read() {
      an.getByteTimeDomainData(buf)
      let peak = 0
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
      return Math.min(1, peak / 64)
    },
    close() { void ctx.close() },
  }
}
