import { localeTag } from '../../../shared/i18n'
export type CtxLevel = 'ok' | 'warn' | 'bad'
export const ctxLevel = (pct: number): CtxLevel => (pct > 85 ? 'bad' : pct >= 60 ? 'warn' : 'ok')

const n = (x: number): string => x.toLocaleString(localeTag())

/** What a coding session's recorded context use puts on the composer's dial, or null when it is unknown (nothing recorded yet, or no window): hidden, never a made-up 0. */
export function codeDial(c: { pct: number; tokens: number; max: number } | undefined): { pct: number; title: string } | null {
  if (!c || !(c.max > 0) || !(c.tokens >= 0) || !Number.isFinite(c.pct)) return null
  const pct = Math.max(0, Math.min(100, Math.round(c.pct)))
  return { pct, title: `${pct}% of context · ${n(c.tokens)} / ${n(c.max)} tokens` }
}
