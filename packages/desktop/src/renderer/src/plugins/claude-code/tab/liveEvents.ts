import type { CodeEvent } from '@boathouse/protocol'

/**
 * Fold incoming events (a GET page or stream frames, in any overlap) into the transcript cursor.
 * Rows at or below `after` are duplicates; a stream row past `after + 1` means a gap, so it and the rest wait for a GET catch-up.
 * A GET page (`page`) is the server's own ordered answer to "everything after `after`": a jump in it is rows the server no longer has
 * (it keeps the newest 5,000 per session and skips a corrupt one), so they are taken as they come. Waiting for them would never end.
 */
export function ingest(after: number, incoming: CodeEvent[], page = false): { take: CodeEvent[]; after: number; gap: boolean } {
  const take: CodeEvent[] = []
  let gap = false
  for (const e of incoming) {
    if (e.seq <= after) continue
    if (e.seq !== after + 1 && !page) { gap = true; break }
    take.push(e)
    after = e.seq
  }
  return { take, after, gap }
}

export type Frame = { event: string; data: string }

/** Complete SSE frames in the buffer plus the unparsed tail to prepend to the next read. */
export function parseFrames(buffer: string): { frames: Frame[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/)
  const rest = parts.pop() ?? ''
  const frames: Frame[] = []
  for (const p of parts) {
    let event = 'message'
    const data: string[] = []
    for (const l of p.split(/\r?\n/)) {
      if (l.startsWith('event:')) event = l.slice(6).trim()
      else if (l.startsWith('data:')) data.push(l.slice(5).trimStart())
    }
    if (data.length) frames.push({ event, data: data.join('\n') })
  }
  return { frames, rest }
}

/** An `output` frame: the latest output of one running call, or null for anything else. */
export function outputFrame(data: string): { id: string; text: string } | null {
  try { const o = JSON.parse(data) as { id?: unknown; text?: unknown } | null; return typeof o?.id === 'string' && typeof o.text === 'string' ? { id: o.id, text: o.text } : null } catch { return null }
}

/** A `partial` frame's text: a string, or null (clear) for anything else. */
export function partialText(data: string): string | null {
  try { const t = (JSON.parse(data) as { text?: unknown } | null)?.text; return typeof t === 'string' ? t : null } catch { return null }
}

export const backoffMs = (fails: number): number => Math.min(1000 * 2 ** Math.max(fails - 1, 0), 3000) // 3 s cap: a restarted server is found again within seconds (as lib/sse.ts)

/** The server pings every 15 s: three missed pings means the path is dead even though the socket looks open. */
export const LIVE_STALL_MS = 45_000

type Opts = {
  open: (after: number, signal: AbortSignal) => Promise<Response>
  getAfter: () => number
  onEvents: (evs: CodeEvent[]) => void
  /** The server's gap was too big to replay: catch up through GET. */
  onSnapshot: () => void
  onUp: (up: boolean) => void
  /** The assistant text of the turn in flight (token streaming); null clears it. Never stored. */
  onPartial?: (text: string | null) => void
  onOutput?: (id: string, text: string) => void
  sleep?: (ms: number) => Promise<void>
  /** No bytes (pings included) for this long: drop the stream and reconnect. */
  stallMs?: number
  rand?: () => number
  /** Where online/focus/visibility events come from (defaults to window/document when present). */
  target?: { addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void }
  isHidden?: () => boolean
}

/** +/-20% so every open tab does not hit a restarting server in lockstep. */
export const jitterMs = (ms: number, rand: () => number = Math.random): number => Math.round(ms * (0.8 + 0.4 * rand()))

export type EventStream = (() => void) & { kick(force?: boolean): void }

/** Keeps one stream open, reconnecting with jittered backoff from the caller's cursor. Returns stop(); `.kick()` reconnects now. */
export function runEventStream(o: Opts): EventStream {
  const ac = new AbortController()
  const stallMs = o.stallMs ?? LIVE_STALL_MS
  let cur: AbortController | null = null // the attempt in flight
  let wake: (() => void) | null = null // ends a backoff sleep early
  let sleeping = false
  let kicked = false
  let fails = 0
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); ac.signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) }))
  const nap = async (ms: number) => { sleeping = true; try { await Promise.race([sleep(ms), new Promise<void>((r) => { wake = r })]) } finally { sleeping = false; wake = null } }
  void (async () => {
    while (!ac.signal.aborted) {
      const attempt = new AbortController()
      cur = attempt
      const stop = () => attempt.abort()
      ac.signal.addEventListener('abort', stop, { once: true })
      let stall: ReturnType<typeof setTimeout> | undefined
      const arm = () => { clearTimeout(stall); stall = setTimeout(stop, stallMs) }
      try {
        arm() // also covers the connect: a half-open open() never answers
        const gone = new Promise<never>((_, rej) => attempt.signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))
        gone.catch(() => {})
        const res = await Promise.race([o.open(o.getAfter(), attempt.signal), gone])
        const rd = res.body!.getReader(), dec = new TextDecoder()
        attempt.signal.addEventListener('abort', () => { void rd.cancel().catch(() => {}) }, { once: true })
        let buf = ''
        o.onUp(true)
        fails = 0
        for (;;) {
          const { done, value } = await rd.read()
          if (done) break
          arm() // any chunk, a ping included
          const p = parseFrames(buf + dec.decode(value, { stream: true }))
          buf = p.rest
          for (const f of p.frames) {
            if (f.event === 'ev') { try { o.onEvents([JSON.parse(f.data) as CodeEvent]) } catch { /* not ours */ } }
            else if (f.event === 'snapshot') o.onSnapshot()
            else if (f.event === 'partial') o.onPartial?.(partialText(f.data))
            else if (f.event === 'output') { const x = outputFrame(f.data); if (x) o.onOutput?.(x.id, x.text) }
          }
        }
      } catch { /* aborted, stalled or dropped: reconnect below */ }
      clearTimeout(stall)
      ac.signal.removeEventListener('abort', stop)
      if (ac.signal.aborted) break
      o.onUp(false)
      if (attempt.signal.aborted && kicked) { kicked = false; fails = 0; continue } // asked to reconnect now
      fails++
      await nap(jitterMs(backoffMs(fails), o.rand))
    }
  })()
  const kick = (force = false) => {
    if (ac.signal.aborted) return
    if (sleeping) { fails = 0; wake?.(); return } // waiting out a backoff: go now
    if (!force) return // connecting (the stall timer covers it) or healthy
    kicked = true // network or wake-up: an OPEN-looking stream may be half-open, so replace it
    cur?.abort()
  }
  const t = o.target ?? (typeof window !== 'undefined' ? window : undefined)
  const doc = o.target ?? (typeof document !== 'undefined' ? document : undefined)
  const hidden = o.isHidden ?? (() => typeof document !== 'undefined' && document.visibilityState === 'hidden')
  const onOnline = () => kick(true)
  const onWake = () => { if (!hidden()) kick(false) }
  t?.addEventListener('online', onOnline); t?.addEventListener('focus', onWake); doc?.addEventListener('visibilitychange', onWake)
  const stop = (() => {
    ac.abort(); o.onUp(false)
    t?.removeEventListener('online', onOnline); t?.removeEventListener('focus', onWake); doc?.removeEventListener('visibilitychange', onWake)
  }) as EventStream
  stop.kick = kick
  return stop
}
