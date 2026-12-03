import { jitter, backoffMs, createEntryDeltaDecoder } from './sse'
import { fetchWithTimeout } from './net'

/** Minimal EventSource surface so tests can inject a fake. */
export interface ES {
  readyState: number
  onopen: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
  addEventListener(type: string, fn: (ev: any) => void): void
  close(): void
}
export const ES_CONNECTING = 0
export const ES_OPEN = 1

export interface StreamDeps {
  getConnection(): Promise<{ url: string; token: string }>
  fetch: typeof fetch
  newEventSource(url: string): ES
  buildUrl(conn: { url: string; token: string }, ticket: string): string
  channels: readonly string[]
  pingEvent: string
  resyncEvent: string
  /** Frames: already routed by channel. */
  onFrame(channel: string, data: string): void
  /** Opt-in delta frames: the event name of a delta frame. Each is rebuilt into a full `entry` frame before `onFrame`; one that does not fit what the client holds is dropped and the stream is resynced. */
  deltaEvent?: string
  onOpen(): void
  onResync(): void
  onConnected(up: boolean): void
  onReconnect?(): void
  /** After a 401: try to rotate the token. true = retry now. */
  refreshAuth?(): Promise<boolean>
  onAuthExpired?(): void
  onAuthOk?(): void
  stallMs: number
  /** Ticket fetch deadline. */
  ticketMs: number
  /** The whole connect phase (ticket + EventSource CONNECTING) must reach `open` within this. */
  connectMs: number
  /** Backoff after a definitive 401. */
  authBackoffMs: number
  rand?: () => number
}

/**
 * One reconnecting stream. Each connect attempt owns its EventSource and a generation number; callbacks from an older attempt are ignored and
 * a new attempt always closes the previous source by reference, so there is never a second live stream or a stray close of the new one.
 */
export function createStreamController(d: StreamDeps) {
  let es: ES | null = null
  let gen = 0
  let attempt = 0
  let stopped = false
  let connecting = false
  let authDead = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let stall: ReturnType<typeof setTimeout> | undefined
  let conn: ReturnType<typeof setTimeout> | undefined
  let opened = false

  const clearAll = () => { clearTimeout(timer); clearTimeout(stall); clearTimeout(conn) }
  const drop = () => { const old = es; es = null; if (old) { old.onopen = null; old.onerror = null; old.close() } }
  const retry = () => {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(() => void connect(), authDead ? d.authBackoffMs : jitter(backoffMs(attempt++), d.rand))
  }
  const fail = (my: number) => {
    if (my !== gen || stopped) return
    gen++ // invalidate anything this attempt still has in flight
    clearAll(); drop(); connecting = false
    d.onConnected(false)
    retry()
  }

  async function connect(): Promise<void> {
    if (stopped) return
    const my = ++gen
    clearAll(); drop()
    connecting = true
    conn = setTimeout(() => fail(my), d.connectMs) // half-open path: never let `connecting` stick
    try {
      const c = await d.getConnection()
      if (my !== gen) return
      const r = await fetchWithTimeout(d.fetch, `${c.url}/api/events/ticket`, { method: 'POST', headers: { authorization: `Bearer ${c.token}` }, timeoutMs: d.ticketMs })
      if (my !== gen) return
      if (r.status === 401) {
        if (d.refreshAuth && !authDead && (await d.refreshAuth().catch(() => false))) { if (my === gen) { clearAll(); gen++; return void connect() } return }
        if (my !== gen) return
        authDead = true
        d.onAuthExpired?.()
        throw new Error('ticket 401')
      }
      if (!r.ok) throw new Error(`ticket ${r.status}`)
      authDead = false
      d.onAuthOk?.()
      const { ticket } = (await r.json()) as { ticket: string }
      if (my !== gen) return
      // The token may have been rotated by a refresh: build from the current connection.
      const mine = d.newEventSource(d.buildUrl(await d.getConnection(), ticket))
      if (my !== gen) { mine.close(); return }
      es = mine
      const live = () => my === gen && es === mine
      const arm = () => { clearTimeout(stall); stall = setTimeout(() => fail(my), d.stallMs) }
      mine.onopen = () => {
        if (!live()) return
        clearTimeout(conn); connecting = false
        attempt = 0; d.onConnected(true); arm()
        if (opened) d.onReconnect?.()
        opened = true
        d.onOpen()
      }
      mine.onerror = () => { if (live()) fail(my) }
      mine.addEventListener(d.pingEvent, () => { if (live()) arm() })
      mine.addEventListener(d.resyncEvent, () => { if (live()) { arm(); d.onResync() } })
      const deltas = d.deltaEvent ? createEntryDeltaDecoder() : null // fresh per attempt: a reconnect never builds on an old connection's entries
      for (const ch of d.channels) mine.addEventListener(ch, (ev) => {
        if (!live()) return
        arm()
        const data = (ev as { data: string }).data
        if (ch === 'entry') deltas?.full(data)
        d.onFrame(ch, data)
      })
      if (d.deltaEvent && deltas) mine.addEventListener(d.deltaEvent, (ev) => {
        if (!live()) return
        arm()
        const full = deltas.delta((ev as { data: string }).data)
        if (full !== null) return d.onFrame('entry', full)
        // Never render text built on a base we do not hold: refetch, and reconnect so replay (full frames) rebuilds the state.
        d.onResync()
        fail(my)
      })
    } catch {
      if (my !== gen) return
      fail(my)
    }
  }

  return {
    start: () => void connect(),
    /** `force`: the network or the machine just came back, so even an OPEN-looking stream is suspect (half-open after sleep): replace it. Otherwise only revive a stream that is down or waiting out a backoff. */
    kick(force = false): void {
      if (stopped) return
      if (!force && (connecting || es?.readyState === ES_OPEN)) return
      attempt = 0; authDead = false
      void connect()
    },
    stop(): void { stopped = true; gen++; clearAll(); drop() },
    /** For tests and diagnostics. */
    state: () => ({ connecting, authDead, gen, es }),
  }
}
