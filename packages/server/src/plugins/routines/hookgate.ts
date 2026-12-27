import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { sha256 } from './triggers.js'

/** The checks every webhook delivery passes, live (`POST /hooks/:id`) or replayed from a relay's buffer: the Settings switch, a per-source limit, the routine and its secret, the global ceiling, then the routine's own minute and hour windows. One place, so no path skips one. */
export const MAX_BODY = 64 * 1024
export const hookClock = { now: () => Date.now() }

/** Fixed-window counters, in memory (a restart resets them). */
class Window {
  private w = new Map<string, { start: number; n: number }>()
  /** 0 when allowed, else seconds to wait. */
  hit(key: string, limit: number, ms: number, now: number): number {
    if (this.w.size >= 5000 && !this.w.has(key)) { // full: expired entries go first; if it is still full, new sources share one overflow bucket, so forged sources can never evict (reset) a real sender's counter
      for (const [k, v] of this.w) if (now - v.start >= ms) this.w.delete(k)
      if (this.w.size >= 5000) key = '\0overflow'
    }
    let e = this.w.get(key)
    if (!e || now - e.start >= ms) this.w.set(key, (e = { start: now, n: 0 }))
    return ++e.n > limit ? Math.max(1, Math.ceil((e.start + ms - now) / 1000)) : 0
  }
}

/** /24 for IPv4, /48 for IPv6: what the audit log keeps. */
export function ipPrefix(ip: string): string {
  const v4 = /(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(ip)
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`
  return ip.includes(':') ? `${ip.split(':').slice(0, 3).join(':')}::/48` : 'local'
}

export type Refusal = { reason: string; status: 401 | 404 | 413 | 429 | 503; error: string; retry?: number }
interface State { global: Window; perSource: Window; bad: Window; perMin: Window; perHour: Window; rejects: Map<string, { n: Record<string, number> }>; timer?: NodeJS.Timeout }
type Routine = NonNullable<ReturnType<Ctx['scheduler']['get']>> // the stored routine, with its secret's digest
const states = new CtxWeakMap<State>()
export const state = (ctx: Ctx): State => states.get(ctx) ?? states.set(ctx, { global: new Window(), perSource: new Window(), bad: new Window(), perMin: new Window(), perHour: new Window(), rejects: new Map() }).get(ctx)!

/** One audit row per source per minute, with a count per reason: the limiter must not let the audit log grow with the request count. */
export function flushRejects(ctx: Ctx): void {
  const st = state(ctx)
  const rows = [...st.rejects]
  st.rejects.clear()
  for (const [ip, e] of rows) {
    try { ctx.audit.log('webhook_rejected', undefined, { ip, count: Object.values(e.n).reduce((a, b) => a + b, 0), reasons: e.n }) } catch { /* audit closed: nothing to say it to */ }
  }
}
const SOURCES_MAX = 1000 // past this many distinct sources in a window, the rest share one row
function noteReject(ctx: Ctx, src: string, reason: string): void {
  const st = state(ctx)
  let key = ipPrefix(src)
  if (!st.rejects.has(key) && st.rejects.size >= SOURCES_MAX) key = 'many'
  const e = st.rejects.get(key) ?? st.rejects.set(key, { n: {} }).get(key)!
  e.n[reason] = (e.n[reason] ?? 0) + 1
  if (!st.timer) { st.timer = setTimeout(() => { st.timer = undefined; flushRejects(ctx) }, 60_000); st.timer.unref?.() }
}
export function refuse(ctx: Ctx, src: string, r: Refusal): Refusal {
  if (r.reason !== 'disabled') noteReject(ctx, src, r.reason) // 'disabled' is never logged
  return r
}

const DUMMY = crypto.randomBytes(32)
/** Whether `k` is this routine's secret. Constant time; an unknown id compares against a dummy. */
export function secretOk(r: Routine | undefined, k: string): boolean {
  const want = r?.webhookDigest ? Buffer.from(r.webhookDigest, 'hex') : DUMMY
  return want.length === 32 && crypto.timingSafeEqual(sha256(k), want)
}

export type Admitted = { ok: true; r: Routine } | { ok: false; refusal: Refusal; /** The secret matched but the routine's own window is full: the owner's log may say why a request never ran. */ slow?: Routine }
/**
 * Everything before the body is read. Unknown ids and wrong secrets count only against their own source, never the global ceiling, so a flood without a key cannot starve the owner's real senders.
 * Unknown id, wrong secret, paused, done and non-webhook routines are all the same 404.
 */
export function admit(ctx: Ctx, d: { id: string; k: string; src: string; /** A relay's buffer replayed by the owner: one batch from one source, so the per-source cap for keyed senders does not apply (the routine's and the global windows still do). */ replay?: boolean; /** Another owner of hooks (workflow triggers) looks its own id up; routines read the scheduler. */ find?: (id: string) => Pick<Routine, 'id' | 'webhookDigest' | 'trigger'> | undefined }, now: number): Admitted {
  const no = (reason: string, status: Refusal['status'], error: string, retry?: number): Admitted => ({ ok: false, refusal: refuse(ctx, d.src, { reason, status, error, ...(retry ? { retry } : {}) }) })
  if (!ctx.settings.get().allowWebhooks) return no('disabled', 503, 'disabled')
  const st = state(ctx)
  const r = (d.find ?? ((id: string) => ctx.scheduler.get(id)))(d.id) as Routine | undefined
  // Requests without the right key are limited on their own count (30 a minute a source): sources that cannot be told apart (everything through one proxy, or a local process with no header) share a key, and a flood of wrong keys must not lock the keyed senders out.
  if (!r || !secretOk(r, d.k) || r.trigger.kind !== 'webhook') { const wb = st.bad.hit(d.src, 30, 60_000, now); return wb ? no('rate_limited', 429, 'rate limited', wb) : no('not_found', 404, 'not found') }
  const w1 = d.replay ? 0 : st.perSource.hit(d.src, 30, 60_000, now)
  if (w1) return no('rate_limited', 429, 'rate limited', w1)
  const w2 = st.global.hit('all', 300, 60_000, now)
  if (w2) return no('rate_limited', 429, 'rate limited', w2)
  const slow = st.perMin.hit(r.id, 60, 60_000, now) || st.perHour.hit(r.id, 120, 3_600_000, now)
  if (slow) return { ...no('rate_limited', 429, 'rate limited', slow), slow: r } as Admitted
  return { ok: true, r }
}
