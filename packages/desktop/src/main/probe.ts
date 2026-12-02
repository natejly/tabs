// Home-server reachability probe: classifies why a probe failed and adapts its timeout to the link. No electron imports.
import type { ProbeReason } from '@boathouse/protocol'

export type { ProbeReason }
export interface ProbeResult { ok: boolean; reason?: ProbeReason; status?: number; rttMs: number }

export const MIN_TIMEOUT_MS = 4000
export const MAX_TIMEOUT_MS = 10_000

const DNS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NODATA', 'EAI_NONAME'])
const TIMEOUT = new Set(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ESOCKETTIMEDOUT'])
const TLS = /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME_MISMATCH|ALTNAME/i

/** Why a fetch threw: walks the `cause` chain (undici wraps the socket error in "fetch failed"). */
export function classifyProbeError(err: unknown): ProbeReason {
  for (let e: any = err, i = 0; e && i < 5; e = e.cause, i++) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timeout'
    const code = String(e.code ?? '')
    if (code === 'ECONNREFUSED') return 'refused'
    if (DNS.has(code)) return 'dns'
    if (TIMEOUT.has(code)) return 'timeout'
    if (code && TLS.test(code)) return 'tls'
    const msg = String(e.message ?? '')
    if (/ERR_CONNECTION_REFUSED/.test(msg)) return 'refused'
    if (/ERR_NAME_NOT_RESOLVED/.test(msg)) return 'dns'
    if (/ERR_CERT|ERR_SSL/.test(msg)) return 'tls'
    if (/ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/.test(msg)) return 'timeout'
  }
  return 'other'
}

export interface ProbeOpts { path?: string; token?: string; timeoutMs: number; fetchFn?: typeof fetch; now?: () => number }

/** One probe. Unauthenticated: GET /health. With a token: GET /api/devices/me, where 401/403 is 'unauthorized' (a 404 from an older server still proves it is up). */
export async function probeUrl(url: string, o: ProbeOpts): Promise<ProbeResult> {
  const now = o.now ?? Date.now
  const t0 = now()
  const auth = !!o.token
  try {
    const res = await (o.fetchFn ?? fetch)(`${url}${o.path ?? (auth ? '/api/devices/me' : '/health')}`, {
      signal: AbortSignal.timeout(o.timeoutMs),
      ...(auth && { headers: { authorization: `Bearer ${o.token}` } }),
    })
    const rttMs = now() - t0
    if (res.ok || (auth && res.status === 404)) return { ok: true, status: res.status, rttMs }
    if (res.status === 401 || res.status === 403) return { ok: false, reason: auth ? 'unauthorized' : 'other', status: res.status, rttMs }
    return { ok: false, reason: 'other', status: res.status, rttMs }
  } catch (e) {
    return { ok: false, reason: classifyProbeError(e), rttMs: now() - t0 }
  }
}

/** Timeout that follows the link: starts at 4 s, rises with observed RTT (4x the slowest recent) and with each consecutive failure, capped at 10 s. */
export class AdaptiveProbe {
  private rtts: number[] = []
  failures = 0
  last: ProbeResult | null = null
  timeoutMs(): number {
    const rtt = this.rtts.length ? Math.max(...this.rtts) * 4 : 0
    return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, rtt) + 2000 * this.failures)
  }
  record(r: ProbeResult): void {
    this.last = r
    if (r.ok) { this.failures = 0; this.rtts = [...this.rtts, r.rttMs].slice(-5) } else this.failures++
  }
  /** One failure can be a blip (wake from sleep, Wi-Fi roam): only two in a row count. */
  get confirmedDown(): boolean { return this.failures >= 2 }
  async run(url: string, o: Omit<ProbeOpts, 'timeoutMs'> & { timeoutMs?: number }): Promise<ProbeResult> {
    const r = await probeUrl(url, { ...o, timeoutMs: o.timeoutMs ?? this.timeoutMs() })
    this.record(r)
    return r
  }
}

/** Banner policy: a lasting failure needs two in a row; a rejected sign-in is certain at once. */
export const shouldShowOutage = (failures: number, reason: ProbeReason | undefined): boolean => reason === 'unauthorized' || failures >= 2

/** Process-wide "this token was rejected" flag fed by the event stream and the home beat. */
const unauthListeners = new Set<(on: boolean) => void>()
let unauth = false
export const isUnauthorized = (): boolean => unauth
export function setUnauthorized(on: boolean): void { if (on !== unauth) { unauth = on; for (const f of unauthListeners) f(on) } }
export const onUnauthorizedChange = (f: (on: boolean) => void): (() => void) => { unauthListeners.add(f); return () => { unauthListeners.delete(f) } }
