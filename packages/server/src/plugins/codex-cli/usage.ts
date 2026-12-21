import type { PlanWindow } from '@boathouse/protocol'
import type { Tokens } from '../../usage.js'

type Breakdown = { inputTokens?: number; cachedInputTokens?: number; cacheWriteInputTokens?: number; outputTokens?: number; reasoningOutputTokens?: number }
export type Tok = Omit<Tokens, 'serverTools'>
const ZERO = (): Tok => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

/** reasoningOutputTokens is a subset of outputTokens in the OpenAI usage schema Codex mirrors, so output is outputTokens alone (adding both double counts). Assumption: if real Codex totals disagree, add `+ (t.reasoningOutputTokens ?? 0)` back. */
const norm = (t: Breakdown): Tok => ({ input: Math.max(0, (t.inputTokens ?? 0) - (t.cachedInputTokens ?? 0)), output: t.outputTokens ?? 0, cacheRead: t.cachedInputTokens ?? 0, cacheWrite: t.cacheWriteInputTokens ?? 0 })

/**
 * Codex reports a thread's CUMULATIVE totals; Boathouse records per-turn deltas, per thread (a sub-agent has a thread, and its tokens are real spend).
 * A resumed session's first main-thread total includes earlier spend (already in the record), so it is only the baseline.
 */
export class TokenMeter {
  private last = new Map<string, Tok>()
  private turn = ZERO()
  constructor(private baselineMain: boolean, private readonly main: () => string) {}

  /** The delta since this thread's previous total (also kept for the turn). */
  add(thread: string, total: Breakdown): Tok {
    const cur = norm(total)
    const prev = this.last.get(thread)
    this.last.set(thread, cur)
    // main() is '' while thread/resume's reply is still being processed: Codex's replay can ride in the same chunk, and no sub-agent thread exists yet
    if (!prev && (thread === this.main() || !this.main()) && this.baselineMain) { this.baselineMain = false; return ZERO() }
    const p = prev ?? ZERO()
    const d: Tok = { input: Math.max(0, cur.input - p.input), output: Math.max(0, cur.output - p.output), cacheRead: Math.max(0, cur.cacheRead - p.cacheRead), cacheWrite: Math.max(0, cur.cacheWrite - p.cacheWrite) }
    for (const k of Object.keys(d) as (keyof Tok)[]) this.turn[k] += d[k]
    return d
  }
  /** What this turn spent since the last call. */
  take(): Tok { const t = this.turn; this.turn = ZERO(); return t }
}
export const any = (t: Tok): boolean => t.input + t.output + t.cacheRead + t.cacheWrite > 0

// ---- rate limits ----
type Win = { usedPercent: number; windowMins: number | null; resetsAt: number | null }
export interface Limits { limitId: string | null; primary: Win | null; secondary: Win | null; reached: string | null; at: number }
const limits = new Map<string, Limits>()
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const pick = (o: Record<string, any>, ...keys: string[]): unknown => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined }
/** One window from either casing (camelCase today, snake_case in the CLI's rollout files and older builds); a relative `resets_in_seconds` is made absolute against `now`. */
function win(w: unknown, now = Date.now()): Win | null {
  if (!w || typeof w !== 'object') return null
  const o = w as Record<string, any>
  const used = num(pick(o, 'usedPercent', 'used_percent'))
  if (used === undefined) return null
  const at = num(pick(o, 'resetsAt', 'resets_at'))
  const inS = num(pick(o, 'resetsInSeconds', 'resets_in_seconds'))
  return { usedPercent: used, windowMins: num(pick(o, 'windowDurationMins', 'window_duration_mins', 'window_minutes')) ?? null, resetsAt: at ?? (inS !== undefined ? Math.round(now / 1000) + inS : null) }
}
/** The snapshot object inside a reply or notification, whichever way it is nested: `{ rateLimits }`, `{ rate_limits }`, the by-id map, or the snapshot itself. */
export function snapshotOf(r: unknown): Record<string, any> | undefined {
  if (!r || typeof r !== 'object') return undefined
  const o = r as Record<string, any>
  const inner = pick(o, 'rateLimits', 'rate_limits')
  if (inner && typeof inner === 'object') return inner
  const by = pick(o, 'rateLimitsByLimitId', 'rate_limits_by_limit_id')
  if (by && typeof by === 'object') { const m = by as Record<string, any>; return m.codex ?? Object.values(m).find((v) => v && typeof v === 'object') }
  return 'primary' in o || 'secondary' in o ? o : undefined
}
/** The account's newest snapshot, whichever session saw it: the plan's usage is per account, so every session's turn keeps the status fresh. */
let latest: { at: number; snap: Record<string, any> } | undefined
/** `account/rateLimits/updated`: the newest snapshot per session (and per account). */
export function noteLimits(sessionId: string, params: Record<string, any> | undefined, now = Date.now()): void {
  const snap = snapshotOf(params)
  if (!snap) return
  latest = { at: now, snap }
  limits.set(sessionId, { limitId: snap.limitId ?? snap.limit_id ?? null, primary: win(snap.primary, now), secondary: win(snap.secondary, now), reached: pick(snap, 'rateLimitReachedType', 'rate_limit_reached_type') as string ?? null, at: now })
}
export const latestLimits = (): { at: number; windows: PlanWindow[] } | undefined => (latest ? { at: latest.at, windows: parseRateLimits(latest.snap, latest.at) } : undefined)
export const forgetAccountLimits = (): void => { latest = undefined }
export const limitsOf = (sessionId: string): Limits | undefined => limits.get(sessionId)
export const forgetLimits = (sessionId: string): void => void limits.delete(sessionId)
/** When the limit that is used up resets (epoch ms): the latest reset among exhausted windows, else, when Codex says a limit was reached, the soonest known reset. undefined = no limit is hit. */
export function resetAtOf(sessionId: string): number | undefined {
  const l = limits.get(sessionId)
  if (!l) return undefined
  const ms = (w: Win | null): number | undefined => (w?.resetsAt ? (w.resetsAt < 1e12 ? w.resetsAt * 1000 : w.resetsAt) : undefined) // seconds on the wire
  const full = [l.primary, l.secondary].filter((w): w is Win => !!w && w.usedPercent >= 100).map(ms).filter((x): x is number => x !== undefined)
  if (full.length) return Math.max(...full)
  if (!l.reached) return undefined
  const all = [l.primary, l.secondary].map(ms).filter((x): x is number => x !== undefined)
  return all.length ? Math.min(...all) : undefined
}

/** A window's real length as a label: 300 -> "5-hour", 10080 -> "Weekly". */
export function windowLabel(mins: number | null | undefined, fallback = 'Usage'): string {
  if (!mins || mins <= 0) return fallback
  if (mins === 10080) return 'Weekly'
  if (mins % 1440 === 0) return `${mins / 1440}-day`
  if (mins % 60 === 0) return `${mins / 60}-hour`
  return `${mins}-minute`
}
/** `account/rateLimits/read`'s reply (or its `rateLimits` snapshot) -> plan windows (resetsAt is seconds on the wire). Anything malformed is skipped. */
export function parseRateLimits(reply: unknown, now = Date.now()): PlanWindow[] {
  const s = snapshotOf(reply)
  if (!s) return []
  return ([['primary', s.primary], ['secondary', s.secondary]] as const).flatMap(([kind, v]): PlanWindow[] => {
    const w = win(v, now)
    if (!w) return []
    const t = w.resetsAt ?? 0
    return [{ kind, label: windowLabel(w.windowMins, kind === 'primary' ? 'Usage' : 'Secondary'), percent: Math.min(100, Math.max(0, w.usedPercent)), ...(t > 0 ? { resetsAt: t < 1e12 ? t * 1000 : t } : {}) }]
  })
}
