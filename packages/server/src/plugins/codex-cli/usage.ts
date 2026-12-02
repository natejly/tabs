import type { PlanWindow } from '@boathouse/protocol'
import type { Tokens } from '../../usage.js'

type Breakdown = { inputTokens?: number; cachedInputTokens?: number; cacheWriteInputTokens?: number; outputTokens?: number; reasoningOutputTokens?: number }
export type Tok = Omit<Tokens, 'serverTools'>
const ZERO = (): Tok => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

const norm = (t: Breakdown): Tok => ({ input: Math.max(0, (t.inputTokens ?? 0) - (t.cachedInputTokens ?? 0)), output: (t.outputTokens ?? 0) + (t.reasoningOutputTokens ?? 0), cacheRead: t.cachedInputTokens ?? 0, cacheWrite: t.cacheWriteInputTokens ?? 0 })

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
const win = (w: { usedPercent?: number; windowDurationMins?: number | null; resetsAt?: number | null } | null | undefined): Win | null => (w && typeof w.usedPercent === 'number' ? { usedPercent: w.usedPercent, windowMins: w.windowDurationMins ?? null, resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt : null } : null)
/** `account/rateLimits/updated`: the newest snapshot per session. */
export function noteLimits(sessionId: string, snap: Record<string, any> | undefined, now = Date.now()): void {
  if (!snap) return
  limits.set(sessionId, { limitId: snap.limitId ?? null, primary: win(snap.primary), secondary: win(snap.secondary), reached: snap.rateLimitReachedType ?? null, at: now })
}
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
/** `account/rateLimits/read`'s `rateLimits` snapshot -> plan windows (resetsAt is seconds on the wire). Anything malformed is skipped. */
export function parseRateLimits(snap: unknown): PlanWindow[] {
  const s = snap as { primary?: unknown; secondary?: unknown } | null | undefined
  if (!s || typeof s !== 'object') return []
  return ([['primary', s.primary], ['secondary', s.secondary]] as const).flatMap(([kind, v]): PlanWindow[] => {
    const w = v as { usedPercent?: unknown; windowDurationMins?: unknown; resetsAt?: unknown } | null | undefined
    if (!w || typeof w.usedPercent !== 'number' || !Number.isFinite(w.usedPercent)) return []
    const mins = typeof w.windowDurationMins === 'number' ? w.windowDurationMins : null
    const t = typeof w.resetsAt === 'number' ? w.resetsAt : 0
    return [{ kind, label: windowLabel(mins, kind === 'primary' ? 'Usage' : 'Secondary'), percent: Math.min(100, Math.max(0, w.usedPercent)), ...(t > 0 ? { resetsAt: t < 1e12 ? t * 1000 : t } : {}) }]
  })
}
