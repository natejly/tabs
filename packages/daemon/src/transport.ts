import { UC_SAFETY_POLL_MS, type PermissionLevel, type RequestFrame, type ResponseFrame, type HostLoad, type UcHelloRequest, type UcPollResponse } from '@boathouse/protocol'
import { describeError } from './errors.js'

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
  /** This computer's load, sent with every poll (host pressure). */
  load?: () => Promise<HostLoad | undefined>
  signal: AbortSignal
  safetyPollMs?: number
  watchStallMs?: number // reconnect if the stream is silent this long (server heartbeats every 10 s)
  minBackoffMs?: number
  maxBackoffMs?: number
  /** Reconnect wait once the server has refused the credential for good (revoked computer): doubles from here to authMaxBackoffMs. Default 30 s / 5 min. */
  authMinBackoffMs?: number
  authMaxBackoffMs?: number
  /** The server's chosen command level for this computer (null = its own setting) and its name for it; sent on connect, on change and with every heartbeat. */
  onConfig?: (c: { permission: PermissionLevel | null; name?: string }) => void
  /** Called on HTTP 401 (single-flight). Return a fresh credential to continue, or never return (e.g. exit). */
  onUnauthorized?: () => Promise<string>
  log?: (m: string) => void
  /** Quiet channel for the self-inflicted stall-abort that reconnects at once (noise while the app idles); unset drops it. */
  debug?: (m: string) => void
  /** How long a stall-abort waits for its reconnect before being reported through `log` after all. */
  stallQuietMs?: number
  /** A POST (hello, poll, submit) with no complete response in this long is aborted and the connection rebuilt. Large bodies get extra time. */
  requestTimeoutMs?: number
  /** Called after every successful exchange with the server (the mesh's lease clock). */
  onContact?: () => void
  /** Frames kept while the server is unreachable; past it the oldest streaming chunks go first. Default 5000. */
  maxQueued?: number
  /** Connected (the server's `connected` event) or not, and why: feeds daemon-status.json. */
  onStatus?: (s: { connected: true } | { connected: false; error: string }) => void
}

/** Short enough that a returning network is noticed within ~6 s even without a nudge. */
const DEFAULT_MAX_BACKOFF_MS = 5000
/** ±20% so a restarting server is not hit by every daemon in lockstep. */
const jitter = (ms: number) => Math.round(ms * (0.8 + 0.4 * Math.random()))
/** Resolves after `ms`, on abort, or when the `wake` callback it hands out is called; always removes its abort listener. */
const sleep = (ms: number, signal: AbortSignal, wake?: (fn: () => void) => void) =>
  new Promise<void>((r) => {
    const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); r() }
    const t = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
    wake?.(done)
  })

/** A request that got no complete response in time: the socket (often a tunnel) is wedged, not refused. */
export class StallError extends Error {}

export function createTransport(o: TransportOpts) {
  let base = o.serverUrl.replace(/\/+$/, '') // `move` changes it
  let link = new AbortController() // ends the requests to the address in use when it changes
  const log = o.log ?? (() => {})
  const headers = { authorization: `Bearer ${o.credential}`, 'x-machine-id': o.machineId }
  const requestTimeoutMs = o.requestTimeoutMs ?? 30_000
  let reauth: Promise<void> | null = null
  let authRefused = false // the re-mint failed or there is none: the server will keep saying no
  const unauthorized = (used: string) => {
    if (!o.onUnauthorized || used !== headers.authorization) return
    reauth ??= o.onUnauthorized().then((c) => { if (headers.authorization === used) headers.authorization = `Bearer ${c}` }) // not when it moved meanwhile: that came with its own
      .catch((e) => { authRefused = true; throw e }).finally(() => { reauth = null })
    return reauth
  }
  let dropWatch: ((why: string) => void) | undefined // tears down the live watch so everything reconnects on fresh sockets
  /**
   * POST and read the whole response under one deadline. Each request gets its own AbortController: handing the
   * long-lived connection signal to fetch made undici add an abort listener to it per request that was never removed.
   */
  const post = async <T = unknown>(path: string, body: unknown): Promise<T> => {
    const json = JSON.stringify(body)
    const ms = requestTimeoutMs + Math.floor(json.length / 65_536) * 1000 // >= 64 KB/s for big file frames
    const ac = new AbortController()
    const via = link.signal, to = base
    const onAbort = () => ac.abort(o.signal.aborted ? o.signal.reason : via.reason)
    for (const s of [o.signal, via]) if (s.aborted) onAbort(); else s.addEventListener('abort', onAbort, { once: true })
    let timedOut = false
    let timer = setTimeout(() => { timedOut = true; ac.abort() }, ms)
    const used = headers.authorization
    try {
      const r = await fetch(to + path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: json, signal: ac.signal })
      if (!r.ok) {
        await r.body?.cancel().catch(() => {})
        if (r.status === 401) { clearTimeout(timer); await unauthorized(used) }
        throw Object.assign(new Error(`${path} -> HTTP ${r.status}`), { status: r.status })
      }
      // Response bytes still arriving are progress: a big poll response on a slow link is not a stall, silence is.
      let text = ''
      const dec = new TextDecoder()
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ac.abort() }, requestTimeoutMs)
        text += dec.decode(chunk, { stream: true })
      }
      text += dec.decode()
      o.onContact?.()
      return (text ? JSON.parse(text) : {}) as T
    } catch (e) {
      if (!timedOut) throw e
      const m = `${path}: no response in ${ms} ms, connection stalled; reconnecting`
      log(m)
      dropWatch?.(m)
      throw new StallError(m)
    } finally {
      clearTimeout(timer)
      for (const s of [o.signal, via]) s.removeEventListener('abort', onAbort)
    }
  }

  // ---- submit: serialized so frames for one request keep their order ----
  // Frames stay queued until the server accepts them: an outage or stalled socket must not drop exec results.
  // Each frame has a seq so a batch resent after a timeout (which may have landed) is not delivered twice.
  // ponytail: in memory only (a daemon crash loses them). Past MAX_QUEUED the oldest streaming chunks go first, terminal frames last, and the loss is announced.
  const MAX_QUEUED = o.maxQueued ?? 5000
  const stream = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  let nextSeq = 0
  let queued: { seq: number; frame: ResponseFrame }[] = []
  let flushing = false
  const lost = new Map<string, number>() // requestId -> chunks dropped from the queue
  let rejected: { frames: ResponseFrame[]; status: number }[] = [] // batches the server refused for good: retried once, alone, with a visible refusal
  let wakeFlush: (() => void) | undefined // cuts a submit backoff short once the connection is back
  async function flush() {
    const max = o.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
    let delay = Math.min(500, max)
    try {
      while (queued.length && !o.signal.aborted) {
        let n = 1 // frames dropped from the middle leave seq gaps: a batch is one contiguous run
        while (n < queued.length && queued[n]!.seq === queued[n - 1]!.seq + 1) n++
        const batch = queued.slice(0, n)
        const drop = () => { const sent = new Set(batch); queued = queued.filter((q) => !sent.has(q)) }
        try {
          await post('/uc/submit', { frames: batch.map((q) => q.frame), stream, seq: batch[0]!.seq })
          drop()
          delay = Math.min(500, max)
        } catch (e) {
          const status = (e as { status?: number }).status
          if (status && status >= 400 && status < 500 && ![401, 408, 429].includes(status)) { // permanent: retrying can't help
            log(`SUBMIT REJECTED (HTTP ${status}): ${batch.length} result frames refused by the server; failing their requests visibly`)
            drop()
            rejected.push({ frames: batch.map((q) => q.frame), status })
            await resubmitRejected()
            continue
          }
          log(`submit failed: ${(e as Error).message}; ${queued.length} frames queued, retry in ~${delay} ms`)
          await sleep(jitter(delay), o.signal, (w) => { wakeFlush = w })
          wakeFlush = undefined
          delay = Math.min(delay * 2, max)
        }
      }
    } finally { flushing = false }
  }
  /** Once per request, alone: its frames plus a terminal `refused`; if even that is refused (or only the refusal), drop it. */
  async function resubmitRejected() {
    const todo = rejected; rejected = []
    for (const { frames, status } of todo) {
      for (const id of new Set(frames.map((f) => (f as { requestId: string }).requestId))) {
        const refused: ResponseFrame = { type: 'refused', requestId: id, reason: `The server rejected this result (HTTP ${status})` }
        for (const attempt of [[...frames.filter((f) => (f as { requestId: string }).requestId === id), refused], [refused]]) {
          let ok = false
          for (let i = 0; i < 5 && !ok && !o.signal.aborted; i++) {
            try { await post('/uc/submit', { frames: attempt }); ok = true } catch (e) {
              const st = (e as { status?: number }).status
              if (st && st >= 400 && st < 500 && ![401, 408, 429].includes(st)) break
              await sleep(jitter(Math.min(500 * 2 ** i, 4000)), o.signal)
            }
          }
          if (ok) break
          log(`SUBMIT REJECTED again for ${id}; ${attempt.length > 1 ? 'sending the refusal alone' : 'giving up on it'}`)
        }
      }
    }
  }
  function kickFlush() {
    if (!flushing) { flushing = true; void flush() } else wakeFlush?.()
  }
  const isTerminal = (f: ResponseFrame) => f.type !== 'client' && !(f.type === 'control' && (f.event === 'started' || f.event === 'drain'))
  /** Over the cap: drop the oldest streaming chunks (10% at a time), then non-terminal control, and a terminal frame only when nothing else is left. */
  function shed() {
    let drop = Math.max(1, queued.length - MAX_QUEUED + Math.floor(MAX_QUEUED / 10))
    for (const keep of [(f: ResponseFrame) => f.type !== 'client', (f: ResponseFrame) => !isTerminal(f) === false, () => false]) {
      if (drop <= 0) break
      queued = queued.filter((q) => {
        if (drop <= 0 || keep(q.frame)) return true
        const id = (q.frame as { requestId: string }).requestId
        if (q.frame.type === 'client') lost.set(id, (lost.get(id) ?? 0) + 1)
        drop--
        return false
      })
    }
    log(`queue over ${MAX_QUEUED} frames: dropped the oldest output (lost chunks: ${[...lost.values()].reduce((a, b) => a + b, 0)})`)
  }
  function send(f: ResponseFrame) {
    const id = (f as { requestId: string }).requestId
    // the loss is announced ahead of the request's terminal frame so the server knows the output is incomplete
    const marker = isTerminal(f) && lost.get(id)
    if (marker) { lost.delete(id); queued.push({ seq: nextSeq++, frame: { type: 'client', requestId: id, stream: 'stderr', chunk: `\n[output truncated: ${marker} chunks lost while the server was unreachable]\n` } }) }
    queued.push({ seq: nextSeq++, frame: f })
    if (queued.length > MAX_QUEUED) shed()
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
        const load = await o.load?.().catch(() => undefined)
        const { requests } = await post<UcPollResponse>('/uc/poll', { ackIds: sent, limit: 20, ...(load ? { load } : {}) })
        acks = acks.filter((a) => !sent.includes(a))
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
    let dropped: string | undefined
    stalled = false
    const arm = () => { clearTimeout(stall); stall = setTimeout(() => { stalled = true; abort() }, o.watchStallMs ?? 45_000) }
    dropWatch = (why) => { dropped ??= why; abort() }
    const safety = setInterval(triggerPoll, o.safetyPollMs ?? UC_SAFETY_POLL_MS)
    try {
      let sentHello = JSON.stringify(o.hello())
      await post('/uc/hello', JSON.parse(sentHello))
      const used = headers.authorization
      arm() // also bounds the wait for response headers: a wedged tunnel accepts the GET and never answers
      const r = await fetch(base + '/uc/watch', { headers: { ...headers, accept: 'text/event-stream' }, signal: ac.signal })
      if (r.status === 401) await unauthorized(used)
      if (!r.ok || !r.body) throw Object.assign(new Error(`/uc/watch -> HTTP ${r.status}`), { status: r.status })
      arm()
      const parser = new SseParser()
      const dec = new TextDecoder()
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        arm()
        for (const ev of parser.feed(dec.decode(chunk, { stream: true }))) {
          if (ev.event === 'connected') {
            onConnected()
            triggerPoll()
            if (queued.length) { log(`resending ${queued.length} queued frames`); kickFlush() }
          }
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
    } catch (e) {
      if (dropped && !o.signal.aborted) { stalled = false; throw new Error(dropped) } // loud, not the quiet idle stall
      throw e
    } finally {
      dropWatch = undefined
      clearInterval(safety); clearTimeout(stall)
      o.signal.removeEventListener('abort', abort)
      ac.abort()
    }
  }

  let wakeRun: (() => void) | undefined // cuts the reconnect backoff short
  let hop = false // it moved: connect there at once
  /** The same server at another address, or with a new credential: what is queued, acknowledged and already handled carries over, so no result is lost and no request runs twice. */
  function move(url: string, credential: string) {
    const why = `moved to ${url}`, old = link
    base = url.replace(/\/+$/, ''); headers.authorization = `Bearer ${credential}`
    link = new AbortController(); authRefused = false; hop = true
    old.abort(new Error(why))
    dropWatch?.(why)
    wakeRun?.(); wakeFlush?.()
  }
  /** The network may have changed (wake from sleep, Wi-Fi back): reconnect now instead of waiting out the backoff; when connected, probe with a poll (a dead socket then stalls out fast). */
  function nudge() {
    kickFlush()
    if (wakeRun) { nudged = true; wakeRun() } else triggerPoll()
  }
  let nudged = false
  /** Runs until `signal` aborts. Reconnects with exponential backoff (1 s -> 5 s). */
  async function run(onRequest: (f: RequestFrame) => Promise<void>) {
    handle = onRequest
    const min = o.minBackoffMs ?? 1000
    const max = o.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
    let backoff = min
    let authWait = 0
    let held: string | undefined // a stall-abort line, quiet only if the reconnect lands promptly
    let flush: ReturnType<typeof setTimeout> | undefined
    const report = () => { clearTimeout(flush); if (held) log(held); held = undefined }
    while (!o.signal.aborted) {
      hop = false
      try { await watchOnce(() => { backoff = min; authWait = 0; authRefused = false; clearTimeout(flush); if (held) o.debug?.(held); held = undefined; log('connected'); o.onStatus?.({ connected: true }) }) } catch (e) {
        if (o.signal.aborted) break
        if (hop) { backoff = min; authWait = 0; continue }
        report() // an earlier stall that never reconnected keeps its normal line
        const why = describeError(e) // "ECONNREFUSED", not fetch's bare "fetch failed"
        const st = (e as { status?: number }).status
        if (authRefused || st === 403 || (st === 401 && !o.onUnauthorized)) { // revoked: minutes, not seconds, so it neither floods the server's audit log nor burns CPU
          authWait = Math.min(Math.max(authWait * 2, o.authMinBackoffMs ?? 30_000), o.authMaxBackoffMs ?? 300_000)
          backoff = Math.max(backoff, authWait)
        }
        if (!stalled) o.onStatus?.({ connected: false, error: why }) // a stall-abort reconnects at once: not worth a status flip
        const m = `disconnected: ${why}; retry in ~${backoff} ms`
        if (stalled) { held = m; flush = setTimeout(report, o.stallQuietMs ?? 5000); flush.unref?.() } else log(m)
      }
      await sleep(jitter(backoff), o.signal, (w) => { wakeRun = w })
      wakeRun = undefined
      if (nudged || hop) { nudged = false; backoff = min } else backoff = Math.min(backoff * 2, max)
    }
  }

  return { run, send, nudge, move }
}
