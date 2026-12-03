import type { InboxFix, InboxItem, InboxPublish } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import type { Notifier, Stored } from './triggers.js'

/** Why an unattended run did not happen, in the kinds the owner can act on. By-design skips (off, quiet hours, nothing to do, rate limit) never come here. */
export type Why = 'failed' | 'provider' | 'budget' | 'needs' | 'approval' | 'timeout' | 'plan'

const PREFIX = 'routine-fail:'
const id = (routineId: string, why: Why) => `${PREFIX}${routineId}:${why}`
const WHYS: Why[] = ['failed', 'provider', 'budget', 'needs', 'approval', 'timeout', 'plan']
const countKey = (routineId: string, why: Why) => `routinefail:${routineId}:${why}`

/** Tools a retry may repeat: they only read. Anything else (or unknown) may have sent or changed something. */
export function onlyReads(ctx: Ctx, routineId: string): boolean {
  const rows = ctx.db.prepare("SELECT json_extract(data,'$.body.name') AS n FROM entries WHERE agent_id=? AND kind='tool_call'").all(`rt:${routineId}`) as { n: string }[]
  const reads = new Set(ctx.plugins.list().flatMap((m) => (m.tools ?? []).filter((t) => t.readOnly).map((t) => t.name)))
  return rows.every((r) => reads.has(r.n))
}

/**
 * One live Inbox item per routine and reason, with a count of repeats; the first one also pings the phone (same push the routine report uses).
 * `detail` is already scrubbed. Cleared by `clearFailures` on the next good run.
 */
export function flag(ctx: Ctx, notifier: Notifier, r: Stored, why: Why, reason: string, detail: string, o: { href?: string; connect?: string; fix?: InboxFix; title?: string } = {}): void {
  try {
    const key = id(r.id, why)
    const fresh = !ctx.inbox.get(key)
    const n = fresh ? 1 : Number(kvGet(ctx.db, countKey(r.id, why)) ?? 1) + 1
    kvSet(ctx.db, countKey(r.id, why), String(n))
    const title = o.title ?? `${r.name} did not run: ${reason}`
    const summary = `${detail}${n > 1 ? ` (${n} times in a row)` : ''}`
    ctx.inbox.publish({
      id: key, pluginId: 'routines', agentId: r.agentId, kind: 'info', title, summary, href: o.href ?? `chat/${r.agentId}`, actionable: true, ...(o.fix ? { fix: o.fix } : {}),
      actions: [...(o.connect ? [{ id: 'connect', label: 'Reconnect', style: 'primary' as const, navigate: `connect:${o.connect}` }] : []), ...(o.fix ? [] : [{ id: 'run', label: 'Run now' }])],
    })
    if (fresh) void Promise.resolve(notifier.push(ctx, r.agentId, { title, message: summary, click: `boathouse://chat/${r.agentId}`, id: key })).catch(() => {})
  } catch { /* a closing database must not fail the run's bookkeeping */ }
}

/** The routine ran: its failure items are stale. */
export function clearFailures(ctx: Ctx, routineId: string): void {
  for (const w of WHYS) {
    if (!ctx.inbox.get(id(routineId, w))) continue
    ctx.inbox.retract(id(routineId, w))
    kvSet(ctx.db, countKey(routineId, w), '0')
  }
}

/** Inbox `act` for the "Run now" button. */
export async function actOn(ctx: Ctx, item: InboxItem, actionId: string): Promise<void> {
  const routineId = item.id.startsWith(PREFIX) ? item.id.slice(PREFIX.length).split(':')[0] : undefined
  if (actionId === 'run' && routineId && ctx.scheduler.get(routineId)) ctx.scheduler.runNow(routineId)
}

/** Boot: keep the items of routines that still exist; items of deleted routines are retracted by core. */
export function liveItems(ctx: Ctx): InboxPublish[] {
  return ctx.inbox.list({ includeArchived: true }).filter((i) => i.pluginId === 'routines' && i.id.startsWith(PREFIX) && ctx.scheduler.get(i.id.slice(PREFIX.length).split(':')[0]!))
}
