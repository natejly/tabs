import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'

export const uid = (): string => randomUUID()
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
export class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 429 | 500 | 503 | 507, message: string) {
    super(message)
  }
}

export const MAX_OUTPUT = 100_000
/** Keep head + tail of long output. */
export function cap(s: string, max = MAX_OUTPUT): string {
  if (s.length <= max) return s
  const half = Math.floor(max / 2)
  return `${s.slice(0, half)}\n...[${s.length - max} chars truncated]...\n${s.slice(-half)}`
}
/** First line of a result that `cap` cut on its way to a script, which would not see the mark in the middle. */
export const CUT_RESULT = `[cut: the middle of this result is missing; one call returns at most ${MAX_OUTPUT} characters]`
export const tailOf = (s: string, n = 2000): string => (s.length <= n ? s : s.slice(-n))

/** Streaming capture that never holds more than ~max chars (head + rolling tail). */
export class Capture {
  private head = ''
  private tail = ''
  private dropped = 0
  constructor(private max = MAX_OUTPUT) {}
  push(s: string): void {
    const half = this.max / 2
    if (this.head.length < half) {
      const take = s.slice(0, half - this.head.length)
      this.head += take
      s = s.slice(take.length)
    }
    this.tail += s
    if (this.tail.length > half) {
      this.dropped += this.tail.length - half
      this.tail = this.tail.slice(-half)
    }
  }
  /** Last chars seen, for live "outputTail". */
  recent(n = 2000): string {
    return tailOf(this.tail || this.head, n)
  }
  /** Was anything left out of the middle? */
  get cut(): boolean {
    return this.dropped > 0
  }
  toString(): string {
    return this.dropped ? `${this.head}\n...[${this.dropped} chars truncated]...\n${this.tail}` : this.head + this.tail
  }
}

/** `retryStatus` replaces the default retryable set (429/5xx). `timeoutError` makes the error a timeout throws (default: a plain Error). */
export interface FetchPolicy { timeoutMs?: number; retries?: number; retry?: boolean; retryStatus?: ReadonlySet<number>; timeoutError?: (ms: number) => Error }
const RETRY_STATUS = new Set([429, 500, 502, 503, 504])
/** The ChatGPT plan path: a 429 is the plan limit, so it surfaces at once for payFor's fallback instead of being retried. */
export const PLAN_POLICY: FetchPolicy = { retryStatus: new Set([500, 502, 503, 504]) }
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res) => { const t = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(t); res() }, { once: true }) })
/**
 * fetch with a connect/headers timeout (cleared once headers arrive, so streamed bodies are not cut) and, when `retry` is on (default),
 * jittered backoff retries on 429/5xx or a network error, honoring Retry-After. Pass retry:false for non-idempotent requests.
 * The caller's signal wins: an abort is never retried.
 */
export async function fetchWithPolicy(f: typeof fetch, url: string | URL, init: RequestInit = {}, p: FetchPolicy = {}): Promise<Response> {
  const { timeoutMs = 30_000, retries = 2, retry = true, retryStatus = RETRY_STATUS, timeoutError } = p
  for (let n = 0; ; n++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(timeoutError?.(timeoutMs) ?? new Error(`request timed out after ${timeoutMs}ms`)), timeoutMs)
    const signal = init.signal ? AbortSignal.any([init.signal, ac.signal]) : ac.signal
    const last = !retry || n >= retries
    try {
      const res = await f(url, { ...init, signal })
      if (last || !retryStatus.has(res.status)) return res
      void res.body?.cancel().catch(() => {})
      const ra = Number(res.headers.get('retry-after'))
      await sleep(Math.min(ra > 0 ? ra * 1000 : 300 * 2 ** n * (0.5 + Math.random()), 10_000), init.signal ?? undefined)
    } catch (e) {
      if (init.signal?.aborted || last) throw e
      await sleep(300 * 2 ** n * (0.5 + Math.random()), init.signal ?? undefined)
    } finally { clearTimeout(timer) }
    if (init.signal?.aborted) throw init.signal.reason ?? new Error('aborted')
  }
}

export const REGEX_MAX = 200
export const REGEX_TIMEOUT_MS = 100
/**
 * Items matching a model-supplied regex. It runs in a vm with a time limit (one limit for the whole list), so a pattern like /(a+)+$/ cannot freeze the server thread.
 * Throws "invalid pattern" for an over-long pattern or a timeout, "bad regex: ..." for a syntax error.
 */
export function regexFilter(pattern: string, flags: string, items: string[]): string[] {
  if (pattern.length > REGEX_MAX) throw new Error('invalid pattern')
  try { new RegExp(pattern, flags) } catch (e) { throw new Error(`bad regex: ${errMsg(e)}`) } // syntax only; matching below is what can hang
  try {
    return Array.from(runInNewContext('items.filter((s) => new RegExp(p, f).test(s))', { items, p: pattern, f: flags }, { timeout: REGEX_TIMEOUT_MS }) as string[])
  } catch { throw new Error('invalid pattern') }
}
export const regexTest = (pattern: string, flags: string, text: string): boolean => regexFilter(pattern, flags, [text]).length > 0

/** Active routines one Bot may hold (routine tools, watches and coding-session schedules share it). */
export const MAX_ACTIVE_ROUTINES = 50
