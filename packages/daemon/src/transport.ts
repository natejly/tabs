import { UC_SAFETY_POLL_MS, type PermissionLevel, type RequestFrame, type ResponseFrame, type UcHelloRequest, type UcPollResponse } from '@boathouse/protocol'

export interface SseEvent { event: string; data: string }

/** Incremental text/event-stream parser (handles CRLF, comments, multi-line data). */
export class SseParser {
  private buf = ''
  private event = ''
  private data: string[] = []
  feed(text: string): SseEvent[] {
    this.buf += text
    const out: SseEvent[] = []
    let nl: number
    while ((nl = this.buf.search(/\r\n|\n|\r/)) >= 0) {
      const m = /^(\r\n|\n|\r)/.exec(this.buf.slice(nl))![0]
      if (m === '\r' && nl + 1 === this.buf.length) break // maybe half of CRLF
      const line = this.buf.slice(0, nl)
      this.buf = this.buf.slice(nl + m.length)
      if (line === '') {
        if (this.data.length) out.push({ event: this.event || 'message', data: this.data.join('\n') })
        this.event = ''; this.data = []
      } else if (!line.startsWith(':')) {
        const i = line.indexOf(':')
        const k = i < 0 ? line : line.slice(0, i)
        const v = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
        if (k === 'event') this.event = v
        else if (k === 'data') this.data.push(v)
      }
    }
    return out
  }
}

export interface TransportOpts {
  serverUrl: string
  credential: string
  machineId: string
  hello: () => UcHelloRequest
  signal: AbortSignal
  safetyPollMs?: number
  watchStallMs?: number // reconnect if the stream is silent this long (server heartbeats every 10 s)
  minBackoffMs?: number
  maxBackoffMs?: number
  /** The server's chosen command level for this computer (null = its own setting) and its name for it; sent on connect, on change and with every heartbeat. */
  onConfig?: (c: { permission: PermissionLevel | null; name?: string }) => void
  /** Called on HTTP 401 (single-flight). Return a fresh credential to continue, or never return (e.g. exit). */
  onUnauthorized?: () => Promise<string>
  log?: (m: string) => void
  /** Quiet channel for the self-inflicted stall-abort that reconnects at once (noise while the app idles); unset drops it. */
  debug?: (m: string) => void
  /** How long a stall-abort waits for its reconnect before being reported through `log` after all. */
  stallQuietMs?: number
}

/** ±20% so a restarting server is not hit by every daemon in lockstep. */
const jitter = (ms: number) => Math.round(ms * (0.8 + 0.4 * Math.random()))
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((r) => {
    const t = setTimeout(r, ms)
    signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true })
  })

export function createTransport(o: TransportOpts) {
  const base = o.serverUrl.replace(/\/+$/, '')
  const log = o.log ?? (() => {})
  const headers = { authorization: `Bearer ${o.credential}`, 'x-machine-id': o.machineId }
  let reauth: Promise<void> | null = null
  const unauthorized = (used: string) => {
    if (!o.onUnauthorized || used !== headers.authorization) return
    reauth ??= o.onUnauthorized().then((c) => { headers.authorization = `Bearer ${c}` }).finally(() => { reauth = null })
    return reauth
  }
  const post = async (path: string, body: unknown, signal = o.signal) => {
    const used = headers.authorization
    const r = await fetch(base + path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    if (r.status === 401) await unauthorized(used)
    if (!r.ok) throw Object.assign(new Error(`${path} -> HTTP ${r.status}`), { status: r.status })
    return r
  }

  // ---- submit: serialized so frames for one request keep their order ----
  // Frames stay queued until the server accepts them: an outage must not drop exec results.
  // ponytail: in memory only (a daemon crash loses them); oldest frames drop past MAX_QUEUED.
  const MAX_QUEUED = 5000
  let queued: ResponseFrame[] = []
  let flushing = false
  async function flush() {
    const max = o.maxBackoffMs ?? 30_000
    let delay = Math.min(500, max)
    try {
      while (queued.length && !o.signal.aborted) {
        const frames = queued.slice()
        const drop = () => { const sent = new Set(frames); queued = queued.filter((q) => !sent.has(q)) }
        try {
          await post('/uc/submit', { frames })
          drop()
          delay = Math.min(500, max)
        } catch (e) {
          const status = (e as { status?: number }).status
          if (status && status >= 400 && status < 500 && ![401, 408, 429].includes(status)) { // permanent: retrying can't help
            log(`submit rejected (${status}); dropping ${frames.length} frames`)
            drop()
            continue
          }
          log(`submit failed: ${(e as Error).message}; retry in ~${delay} ms`)
          await sleep(jitter(delay), o.signal)
          delay = Math.min(delay * 2, max)
        }
      }
    } finally { flushing = false }
  }
  function send(f: ResponseFrame) {
    queued.push(f)
    if (queued.length > MAX_QUEUED) queued.shift()
    if (!flushing) { flushing = true; void flush() }
  }

  // ---- poll: single-flight, re-runs while requests keep arriving ----
  let handle: (f: RequestFrame) => Promise<void> = async () => {}
  let polling = false
  let again = false
  let acks: string[] = []
  const seen = new Set<string>()
  async function poll() {
    if (polling) { again = true; return }
    polling = true
    try {
      do {
        again = false
        const sent = acks
        const r = await post('/uc/poll', { ackIds: sent, limit: 20 })
        acks = acks.filter((a) => !sent.includes(a))
        const { requests } = (await r.json()) as UcPollResponse
        for (const q of requests) {
          acks.push(q.id) // acked on the next poll
          if (seen.has(q.id)) continue
          seen.add(q.id)
          if (seen.size > 5000) seen.delete(seen.values().next().value!)
          handle(q.frame).catch((e) => log(`handler error: ${(e as Error).message}`))
        }
        if (requests.length) again = true
      } while (again && !o.signal.aborted)
    } finally { polling = false }
  }
  let stalled = false // the last watchOnce ended because OUR watchdog fired, not because the server or network failed
  const triggerPoll = () => poll().catch((e) => log(`poll failed: ${(e as Error).message}`))

  async function watchOnce(onConnected: () => void) {
    const ac = new AbortController()
    const abort = () => ac.abort()
    o.signal.addEventListener('abort', abort, { once: true })
    let stall: ReturnType<typeof setTimeout> | undefined
    stalled = false
    const arm = () => { clearTimeout(stall); stall = setTimeout(() => { stalled = true; abort() }, o.watchStallMs ?? 45_000) }
    const safety = setInterval(triggerPoll, o.safetyPollMs ?? UC_SAFETY_POLL_MS)
    try {
      let sentHello = JSON.stringify(o.hello())
      await post('/uc/hello', JSON.parse(sentHello))
      const used = headers.authorization
      const r = await fetch(base + '/uc/watch', { headers: { ...headers, accept: 'text/event-stream' }, signal: ac.signal })
      if (r.status === 401) await unauthorized(used)
      if (!r.ok || !r.body) throw new Error(`/uc/watch -> HTTP ${r.status}`)
      arm()
      const parser = new SseParser()
      const dec = new TextDecoder()
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        arm()
        for (const ev of parser.feed(dec.decode(chunk, { stream: true }))) {
          if (ev.event === 'connected') { onConnected(); triggerPoll() }
          else if (ev.event === 'config') {
            try { const c = JSON.parse(ev.data); o.onConfig?.({ permission: c.permission ?? null, ...(typeof c.name === 'string' ? { name: c.name } : {}) }) } catch { /* ignore */ }
          } else if (ev.event === 'notify' || ev.event === 'heartbeat') {
            let n = 0
            try {
              const h = JSON.parse(ev.data)
              n = Number(h.pendingCount) || 0
              if (ev.event === 'heartbeat' && 'permission' in h) o.onConfig?.({ permission: h.permission ?? null }) // self-heals a missed `config`
            } catch { /* ignore */ }
            if (ev.event === 'heartbeat') { // this computer's own level or ceiling changed (settings.json): the server mirrors it to others, so tell it
              const now = JSON.stringify(o.hello())
              if (now !== sentHello) { sentHello = now; post('/uc/hello', JSON.parse(now)).catch((e) => log(`hello update failed: ${(e as Error).message}`)) }
            }
            if (n > 0) triggerPoll()
          }
        }
      }
      throw new Error('watch stream ended')
    } finally {
      clearInterval(safety); clearTimeout(stall)
      o.signal.removeEventListener('abort', abort)
      ac.abort()
    }
  }

  /** Runs until `signal` aborts. Reconnects with exponential backoff (1 s -> 30 s). */
  async function run(onRequest: (f: RequestFrame) => Promise<void>) {
    handle = onRequest
    const min = o.minBackoffMs ?? 1000
    const max = o.maxBackoffMs ?? 30_000
    let backoff = min
    let held: string | undefined // a stall-abort line, quiet only if the reconnect lands promptly
    let flush: ReturnType<typeof setTimeout> | undefined
    const report = () => { clearTimeout(flush); if (held) log(held); held = undefined }
    while (!o.signal.aborted) {
      try { await watchOnce(() => { backoff = min; clearTimeout(flush); if (held) o.debug?.(held); held = undefined; log('connected') }) } catch (e) {
        if (o.signal.aborted) break
        report() // an earlier stall that never reconnected keeps its normal line
        const m = `disconnected: ${(e as Error).message}; retry in ~${backoff} ms`
        if (stalled) { held = m; flush = setTimeout(report, o.stallQuietMs ?? 5000); flush.unref?.() } else log(m)
      }
      await sleep(jitter(backoff), o.signal)
      backoff = Math.min(backoff * 2, max)
    }
  }

  return { run, send }
}
