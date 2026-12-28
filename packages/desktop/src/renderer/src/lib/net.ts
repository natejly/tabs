// Request plumbing with no window/electron imports, so timeouts, the 401 retry and upload stall detection are unit-testable.

export class ApiError extends Error {
  /** `body` is the parsed error reply, for callers that need more than its sentence. */
  constructor(public status: number, message: string, public body?: unknown) { super(message) }
  /** Server too old for this endpoint: show "This isn't available yet — update the server". */
  get notImplemented(): boolean { return this.status === 404 || this.status === 405 || this.status === 501 }
}

/** The server did not answer in time (half-open path after Wi-Fi switch or wake). Status 0 like any transport failure, so "Not sent / Retry" paths trigger. */
export class ApiTimeoutError extends ApiError {
  constructor(public timeoutMs: number, message = 'The server did not respond in time. Check the connection and try again.') {
    super(0, message)
    this.name = 'ApiTimeoutError'
  }
}

/** Default budget for a JSON call. Slow-by-design calls pass their own. */
export const DEFAULT_TIMEOUT_MS = 30_000
/** Uploads and installs that legitimately run for minutes. */
export const LONG_TIMEOUT_MS = 10 * 60_000
/** XHR upload: abort when no byte of progress (or reply) for this long. */
export const UPLOAD_IDLE_MS = 45_000
/** Once the whole file is sent, how long the server may take to check and file it: it reads a big one again from its disk. */
export const uploadSettleMs = (size: number): number => UPLOAD_IDLE_MS + Math.ceil(size / (50 * 1_048_576)) * 1000

/**
 * Runs `run` with an abort signal that fires after `ms`; the timeout rejects even when `run` ignores the signal (a never-settling fetch).
 * `ms <= 0` means no timeout (long-lived streams).
 */
export async function withTimeout<T>(ms: number, outer: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (!(ms > 0)) return run(outer ?? new AbortController().signal)
  const ac = new AbortController()
  const onOuter = () => ac.abort()
  if (outer?.aborted) ac.abort(); else outer?.addEventListener('abort', onOuter, { once: true })
  let t: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { t = setTimeout(() => { reject(new ApiTimeoutError(ms)); ac.abort() }, ms) })
  try {
    return await Promise.race([run(ac.signal), timeout])
  } finally {
    clearTimeout(t)
    outer?.removeEventListener('abort', onOuter)
  }
}

/** fetch whose timeout covers the wait for response headers only; a streaming body keeps flowing after. */
export const fetchWithTimeout = (f: typeof fetch, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> => {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal, ...rest } = init
  return withTimeout(timeoutMs, signal ?? undefined, (s) => f(url, { ...rest, signal: s }))
}

export interface ReqEnv {
  fetch: typeof fetch
  getConnection(): Promise<{ url: string; token: string }>
  platform: string
  /** Rotate the device token after a 401; true = a fresh token is now in use. */
  refresh?: () => Promise<boolean>
  /** The 401 survived a refresh (or no refresh was possible). */
  onAuthExpired?: () => void
  /** A call went through with the current token. */
  onAuthOk?: () => void
}

/** `error` is either the sentence itself or a one-word code (`peer_offline`) with the sentence in `message`: the owner gets the sentence, `body` keeps the code. */
export function errorFrom(status: number, text: string, statusText: string): ApiError {
  let msg: unknown = text || statusText
  let body: unknown
  try {
    body = JSON.parse(text)
    const { error, message } = body as { error?: unknown; message?: unknown }
    msg = typeof message === 'string' && message && (typeof error !== 'string' || /^[a-z][a-z_]*$/.test(error)) ? message : error ?? msg
  } catch { /* plain text */ }
  return new ApiError(status, typeof msg === 'string' ? msg : JSON.stringify(msg), body)
}

/** One authenticated JSON call: timeout over the whole exchange (headers and body), one refresh + retry on 401. */
export async function request<T>(env: ReqEnv, method: string, path: string, body?: unknown, raw?: { type: string; data: BodyInit }, asText = false, timeoutMs = DEFAULT_TIMEOUT_MS, opts?: RequestOpts): Promise<T> {
  const once = async (): Promise<T> => {
    const conn = await env.getConnection()
    return withTimeout(timeoutMs, opts?.signal, async (signal) => {
      const res = await env.fetch(conn.url + path, {
        method,
        signal,
        headers: { authorization: `Bearer ${conn.token}`, 'x-boathouse-client': env.platform, ...(raw ? { 'content-type': raw.type } : body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined,
      })
      const text = await res.text()
      if (!res.ok) throw errorFrom(res.status, text, res.statusText)
      return (asText ? text : text ? JSON.parse(text) : undefined) as T
    })
  }
  return withAuthRetry(env, once, opts)
}

export interface RequestOpts {
  /** Cancels the call (and any retry). */
  signal?: AbortSignal
  /** A 401 is rethrown but does not mark the sign-in expired: for background calls the owner did not ask for. */
  quiet?: boolean
}

/** Run `once`; on a 401 refresh the token and try again once. A 401 that survives marks the sign-in expired (unless `quiet`). An aborted `signal` skips the refresh and the retry. */
export async function withAuthRetry<T>(env: Pick<ReqEnv, 'refresh' | 'onAuthExpired' | 'onAuthOk'>, once: () => Promise<T>, opts?: RequestOpts): Promise<T> {
  const is401 = (e: unknown) => e instanceof ApiError && e.status === 401
  const expired = () => { if (!opts?.quiet) env.onAuthExpired?.() }
  try {
    const r = await once()
    env.onAuthOk?.()
    return r
  } catch (e) {
    if (!is401(e) || opts?.signal?.aborted) throw e
    const ok = env.refresh ? await env.refresh().catch(() => false) : false
    if (opts?.signal?.aborted) throw opts.signal.reason ?? e
    if (ok) {
      try {
        const r = await once()
        env.onAuthOk?.()
        return r
      } catch (e2) {
        if (is401(e2)) expired()
        throw e2
      }
    }
    expired()
    throw e
  }
}

/** At most `n` of these run at once; the rest wait their turn. (A browser queues requests past six to one host, and one that only waits would look stalled.) */
export function limiter(n: number): <T>(run: () => Promise<T>) => Promise<T> {
  let busy = 0
  const waiting: (() => void)[] = []
  return async (run) => {
    if (busy >= n) await new Promise<void>((ok) => waiting.push(ok)); else busy++
    try { return await run() } finally { const next = waiting.shift(); if (next) next(); else busy-- }
  }
}

export interface Timers { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }

/**
 * Stall guard for one XHR upload: `onTimeout` fires when nothing has moved for `idleMs` (call `progress()` on every progress event and on upload end),
 * and, for a caller that sets `capMs`, when the whole upload takes longer (a large file on a slow link is not a stall, so uploads set none).
 * `progress(ms)` allows that next pause to be longer. Call `done()` on any outcome.
 */
export function guardUpload(o: { idleMs?: number; capMs?: number; onTimeout: (why: 'idle' | 'cap') => void; timers?: Timers }): { progress(ms?: number): void; done(): void } {
  const { idleMs = UPLOAD_IDLE_MS, capMs, onTimeout } = o
  const tm = o.timers ?? { setTimeout: ((f: () => void, ms?: number) => setTimeout(f, ms)) as typeof setTimeout, clearTimeout: ((t?: Parameters<typeof clearTimeout>[0]) => clearTimeout(t)) as typeof clearTimeout } // wrapped: a bare setTimeout called as tm.setTimeout has the wrong `this` and throws Illegal invocation in a browser
  let finished = false
  const fire = (why: 'idle' | 'cap') => { if (finished) return; finished = true; tm.clearTimeout(idle); tm.clearTimeout(cap); onTimeout(why) }
  let idle = tm.setTimeout(() => fire('idle'), idleMs)
  const cap = capMs === undefined ? undefined : tm.setTimeout(() => fire('cap'), capMs)
  return {
    progress(ms = idleMs) { if (finished) return; tm.clearTimeout(idle); idle = tm.setTimeout(() => fire('idle'), ms) },
    done() { finished = true; tm.clearTimeout(idle); tm.clearTimeout(cap) },
  }
}
