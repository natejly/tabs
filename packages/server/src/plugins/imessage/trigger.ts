import { log } from '../../log.js';
import type { ImsgThread, TriggerDef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { getHost } from './host.js'

export const POLL_MS = 60_000
export const MAX_PER_POLL = 10
const EVENT = 'imessage.new_text'

export const imessageTriggers: TriggerDef[] = [{ event: EVENT, label: 'New text', description: 'A new text arrives in Messages' }]

export const cursors = (ctx: Ctx) => ctx.store<{ id: 'main'; lastAt: number }>('imessage_cursor')

/** Is any active routine waiting for a new text? Polling only runs while this is true. */
export const subscribed = (ctx: Ctx): boolean =>
  ctx.scheduler.list().some((r) => r.state === 'active' && r.trigger.kind === 'plugin' && r.trigger.pluginId === 'imessage' && r.trigger.event === EVENT)

const clean = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n)

/**
 * One poll of the thread list. The first poll only records the newest `lastAt`. After that, one event per poll carries up to
 * MAX_PER_POLL unread threads that changed since the cursor: id, title, unread count, time. Never a message body (untrusted), and no group name (members choose it).
 */
export async function pollMessages(ctx: Ctx): Promise<number> {
  const host = getHost()
  if (!host.available(ctx).ok) return 0
  const d = await host.imsg<{ threads?: ImsgThread[] } | ImsgThread[]>(ctx, 'threads', { limit: 30, unread: true })
  const all = Array.isArray(d) ? d : (d.threads ?? [])
  const store = cursors(ctx)
  const cur = store.get('main')
  const newest = all.reduce((m, x) => Math.max(m, x.lastAt), cur?.lastAt ?? 0)
  store.put({ id: 'main', lastAt: cur ? newest : newest || Date.now() })
  if (!cur) return 0
  const fresh = all.filter((x) => x.unread > 0 && x.lastAt > cur.lastAt).sort((a, b) => a.lastAt - b.lastAt)
  const batch = fresh.slice(0, MAX_PER_POLL).map((x) => ({ id: x.id, title: x.isGroup ? 'a group chat' : clean(x.title, 80), unread: x.unread, lastAt: x.lastAt }))
  const more = fresh.length - batch.length
  if (batch.length) ctx.triggers.forPlugin('imessage').fire(EVENT, { threads: batch, ...(more > 0 ? { note: `and ${more} more` } : {}) })
  return batch.length
}

/** Polls every minute while a routine subscribes; with none, the saved position is dropped so a later start begins from now. */
export function startTrigger(ctx: Ctx): () => void {
  let busy = false
  const t = setInterval(() => {
    if (busy) return
    if (!subscribed(ctx)) return void cursors(ctx).del('main')
    busy = true
    pollMessages(ctx).catch((e) => log.error('imessage', '[imessage] new-text poll failed:', { extra: errMsg(e) })).finally(() => (busy = false))
  }, POLL_MS)
  t.unref()
  return () => clearInterval(t)
}
