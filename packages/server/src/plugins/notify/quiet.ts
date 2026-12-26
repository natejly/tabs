// Quiet hours for phone pushes: inside the owner's quiet hours, or without any set outside a Bot's active hours, a push nobody asked for waits, and one summary goes when they start again. Someone still using Tabs is up, so nothing waits then.
import { DEFAULT_PROACTIVITY, DEFAULT_QUIET_HOURS, type QuietHours } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { inActiveHours, localMinutes, toMinutes } from '../../hours.js'
import { ownerSeenAt } from '../../ownerseen.js'
import { uid } from '../../util.js'

export interface Held { id: string; agentId: string; line: string; at: number }
export const heldPushes = (ctx: Ctx) => ctx.store<Held>('notify_held')
/** Test hooks (testutil turns it off, so a test run at night sends as usual). */
export const quiet = { enabled: true, now: () => new Date() }
const MAX_HELD = 200
/** The owner wrote this recently: whatever finishes now is news they are up for. */
const UP_MS = 2 * 3_600_000

export const quietStore = (ctx: Ctx) => ctx.store<QuietHours & { id: string }>('notify_quiet')
export function quietHours(ctx: Ctx): QuietHours {
  const { id: _, ...q } = quietStore(ctx).get('main') ?? { id: 'main', ...DEFAULT_QUIET_HOURS }
  return q
}

/** Is `now` inside the window? `days` are the weekdays (0 Sunday) it starts on, so the morning half of an overnight window belongs to the day before. */
export function inQuietWindow(now: Date, tz: string, q: QuietHours): boolean {
  if (!inActiveHours(now, tz, q)) return false
  const overnight = toMinutes(q.start) >= toMinutes(q.end) && localMinutes(now, tz) < toMinutes(q.end)
  const day = new Date(now.getTime() - (overnight ? 86_400_000 : 0))
  let name: string
  try { name = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(day) } catch { name = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(day) }
  return q.days.includes(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name))
}

export function isQuiet(ctx: Ctx, agentId: string): boolean {
  if (!quiet.enabled || quiet.now().getTime() - ownerSeenAt(ctx) < UP_MS) return false
  const own = quietHours(ctx)
  if (own.on) return inQuietWindow(quiet.now(), ctx.settings.timezone(), own) // set by the owner: it replaces the Bots' active hours
  const a = ctx.agents.get(agentId) ?? ctx.agents.ensureMain() // 'owner' pushes follow the main Bot's hours
  return !inActiveHours(quiet.now(), ctx.settings.timezone(), (a.proactivity ?? DEFAULT_PROACTIVITY).activeHours)
}

/** `key` lets a later push, or the item being dealt with, replace or drop the held one. */
export function hold(ctx: Ctx, agentId: string, m: { title?: string; message: string }, key: string = uid()): void {
  const all = heldPushes(ctx)
  all.put({ id: key, agentId, line: (m.title ? `${m.title}: ${m.message}` : m.message).replace(/\s+/g, ' ').slice(0, 100), at: Date.now() })
  const extra = all.list().sort((a, b) => a.at - b.at).slice(0, -MAX_HELD)
  for (const x of extra) all.del(x.id)
}

/** The held pushes whose quiet hours are over, as one message. */
export function due(ctx: Ctx): { ids: string[]; message: string } | undefined {
  const rows = heldPushes(ctx).list().filter((h) => !isQuiet(ctx, h.agentId)).sort((a, b) => a.at - b.at)
  if (!rows.length) return undefined
  const lines = [...new Set(rows.map((r) => r.line))]
  const more = lines.length > 4 ? ` (+${lines.length - 4} more)` : ''
  return { ids: rows.map((r) => r.id), message: `While it was quiet: ${lines.slice(-4).join(' · ')}${more}` }
}
