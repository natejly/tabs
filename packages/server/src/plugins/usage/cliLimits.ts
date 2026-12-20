import type { PlanWindow } from '@boathouse/protocol'

const UNIT_MS: Record<string, number> = { m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000, hour: 3_600_000, d: 86_400_000, day: 86_400_000, w: 604_800_000, week: 604_800_000 }
/** "3d 4h", "2 hours", "45 min" -> ms (0 when nothing parses). */
const spanMs = (t: string): number => { let ms = 0; for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(min|m|hours?|hrs?|h|days?|d|weeks?|w)\b/gi)) ms += Number(m[1]) * (UNIT_MS[m[2]!.toLowerCase().replace(/s$/, '')] ?? 0); return ms }

/**
 * Reads quota lines out of a coding CLI's own status text (Cursor `status`, Grok `whoami`): "Usage: 42% used, resets in 3d 4h",
 * "Monthly requests - 80% left (resets 2026-01-01)". The format is a guess: neither CLI documents a usage readout, so Limits labels these "unverified".
 * A line needs a percent; "left" / "remaining" flips it to used. Lines without a percent are ignored.
 */
export function parseCliLimits(text: string, now = Date.now()): PlanWindow[] {
  const out: PlanWindow[] = []
  for (const raw of text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n')) {
    const m = /(\d{1,3}(?:\.\d+)?)\s*%\s*(used|left|remaining)?/i.exec(raw)
    if (!m) continue
    const left = /left|remaining/i.test(m[2] ?? '') || /(left|remaining)\b/i.test(raw.slice(m.index, m.index + 40))
    const percent = Math.min(100, Math.max(0, left ? 100 - Number(m[1]) : Number(m[1])))
    const label = raw.slice(0, m.index).replace(/^[\s✓•*-]+|[\s:–—-]+$/g, '').replace(/^usage$/i, 'Usage')
    const reset = /resets?\s*(?:in|at|on)?\s*([^,;)]+)/i.exec(raw)?.[1]?.trim()
    const at = reset ? (spanMs(reset) ? now + spanMs(reset) : Date.parse(reset)) : NaN
    out.push({ kind: (label || 'usage').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'usage', ...(label ? { label } : {}), percent, ...(at > now ? { resetsAt: at } : {}) })
  }
  return out
}
