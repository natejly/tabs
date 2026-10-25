/**
 * Live call transcription over `/api/voice/live/ws` (server bridges to OpenAI gpt-live-transcribe).
 * Audio for an utterance streams while the owner speaks; our VAD still decides the end of turn and calls `commit`.
 * Every failure rejects, so the caller falls back to the file transcription path.
 */
export interface LiveSock {
  readyState: number
  binaryType: string
  send(d: string | ArrayBufferLike): void
  close(): void
  onopen: ((e: unknown) => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: ((e: unknown) => void) | null
  onerror: ((e: unknown) => void) | null
}
export interface LiveSttOpts {
  open(): LiveSock
  sampleRate: number
  /** Audio kept from before speech starts (the VAD reports speech a little late). */
  prerollMs?: number
  /** How long `commit` waits for the final transcript before giving up. */
  timeoutMs?: number
  onDelta?(textSoFar: string): void
  onFailed?(why: string): void
}

export const toPcm16 = (f: Float32Array): Int16Array => {
  const o = new Int16Array(f.length)
  for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i]!)); o[i] = v < 0 ? v * 0x8000 : v * 0x7fff }
  return o
}

export function createLiveStt(o: LiveSttOpts) {
  const sock = o.open()
  sock.binaryType = 'arraybuffer'
  const ring: Int16Array[] = []
  let ringLen = 0
  const ringMax = Math.round(((o.prerollMs ?? 300) * o.sampleRate) / 1000)
  let up = false, dead = false, streaming = false, sent = 0, text = ''
  const waiting: { resolve(t: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }[] = []
  const die = (why: string) => {
    if (dead) return
    dead = true; up = false
    for (const w of waiting.splice(0)) { clearTimeout(w.timer); w.reject(new Error(why)) }
    o.onFailed?.(why)
    try { sock.close() } catch { /* closed */ }
  }
  sock.onmessage = (ev) => {
    let m: { type?: string; text?: string; message?: string }
    try { m = JSON.parse(String(ev.data)) } catch { return }
    if (m.type === 'ready') up = true
    else if (m.type === 'delta' && m.text) { text += m.text; o.onDelta?.(text) }
    else if (m.type === 'final') { const w = waiting.shift(); if (w) { clearTimeout(w.timer); w.resolve((m.text ?? '').trim()) } }
    else if (m.type === 'turn_error') { const w = waiting.shift(); if (w) { clearTimeout(w.timer); w.reject(new Error(m.message ?? 'turn failed')) } }
    else if (m.type === 'error') die(m.message ?? 'live transcription failed')
  }
  sock.onclose = () => die('closed')
  sock.onerror = () => die('socket error')
  const out = (pcm: Int16Array) => { if (sock.readyState === 1) { sock.send(pcm.slice().buffer); sent += pcm.length } }
  return {
    /** True once the realtime session is open and has not failed. */
    get up(): boolean { return up && !dead },
    /** Transcript deltas of the current utterance so far. */
    get text(): string { return text },
    /** Every mic frame. Kept in a short ring until `start`, then streamed. */
    push(f: Float32Array): void {
      if (dead) return
      const pcm = toPcm16(f)
      if (streaming) { out(pcm); return }
      ring.push(pcm); ringLen += pcm.length
      while (ring.length > 1 && ringLen - ring[0]!.length >= ringMax) ringLen -= ring.shift()!.length
    },
    /** Speech began: send the preroll and stream from here. */
    start(): void {
      if (dead || !up) return
      if (streaming) return
      sock.send(JSON.stringify({ type: 'clear' }))
      streaming = true; sent = 0; text = ''
      for (const p of ring.splice(0)) out(p)
      ringLen = 0
    },
    /** End of turn: the final transcript of the streamed audio. Rejects (caller falls back) if nothing streamed or it times out. */
    commit(): Promise<string> {
      if (dead || !up) return Promise.reject(new Error('live transcription is down'))
      if (!streaming || sent < o.sampleRate / 10) { streaming = false; return Promise.reject(new Error('no audio streamed')) }
      streaming = false
      sock.send(JSON.stringify({ type: 'commit' }))
      return new Promise((resolve, reject) => {
        const w = { resolve, reject, timer: setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) waiting.splice(i, 1); reject(new Error('live transcription timed out')) }, o.timeoutMs ?? 4000) }
        waiting.push(w)
      })
    },
    /** Echo or a discarded blip: throw away what streamed. */
    discard(): void { if (!streaming) return; streaming = false; text = ''; if (!dead && sock.readyState === 1) sock.send(JSON.stringify({ type: 'clear' })) },
    /** Recent call lines, as context for the model. */
    context(turns: string[]): void { if (!dead && sock.readyState === 1) sock.send(JSON.stringify({ type: 'context', turns: turns.slice(-4) })) },
    close(): void { dead = true; for (const w of waiting.splice(0)) { clearTimeout(w.timer); w.reject(new Error('closed')) }; try { sock.close() } catch { /* closed */ } },
  }
}
export type LiveStt = ReturnType<typeof createLiveStt>
