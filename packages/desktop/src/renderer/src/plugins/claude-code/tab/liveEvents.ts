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

/** A `partial` frame's text: a string, or null (clear) for anything else. */
export function partialText(data: string): string | null {
  try { const t = (JSON.parse(data) as { text?: unknown } | null)?.text; return typeof t === 'string' ? t : null } catch { return null }
}

export const backoffMs = (fails: number): number => Math.min(1000 * 2 ** Math.max(fails - 1, 0), 30_000)

type Opts = {
  open: (after: number, signal: AbortSignal) => Promise<Response>
  getAfter: () => number
  onEvents: (evs: CodeEvent[]) => void
  /** The server's gap was too big to replay: catch up through GET. */
  onSnapshot: () => void
  onUp: (up: boolean) => void
  /** The assistant text of the turn in flight (token streaming); null clears it. Never stored. */
  onPartial?: (text: string | null) => void
  sleep?: (ms: number) => Promise<void>
}

/** Keeps one stream open, reconnecting with backoff from the caller's cursor. Returns stop(). */
export function runEventStream(o: Opts): () => void {
  const ac = new AbortController()
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); ac.signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) }))
  void (async () => {
    let fails = 0
    while (!ac.signal.aborted) {
      try {
        const res = await o.open(o.getAfter(), ac.signal)
        const rd = res.body!.getReader(), dec = new TextDecoder()
        let buf = ''
        o.onUp(true)
        fails = 0
        for (;;) {
          const { done, value } = await rd.read()
          if (done) break
          const p = parseFrames(buf + dec.decode(value, { stream: true }))
          buf = p.rest
          for (const f of p.frames) {
            if (f.event === 'ev') { try { o.onEvents([JSON.parse(f.data) as CodeEvent]) } catch { /* not ours */ } }
            else if (f.event === 'snapshot') o.onSnapshot()
            else if (f.event === 'partial') o.onPartial?.(partialText(f.data))
          }
        }
      } catch { /* aborted or dropped: reconnect below */ }
      if (ac.signal.aborted) break
      o.onUp(false)
      fails++
      await sleep(backoffMs(fails))
    }
  })()
  return () => { ac.abort(); o.onUp(false) }
}
