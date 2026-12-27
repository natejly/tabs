import type { Ctx } from '../../ctx.js'
import { lastRestore } from '../../db.js'

const ITEM = 'health:restored'
export const RESTORE_READ = 'restore-read'

/**
 * Tells the owner that an older copy of the database is in use, with its own card: a clean daily check must not take it away. The record in the
 * database outlives restarts, so the card is posted once per restore and stays until its button is pressed.
 */
export function publishRestore(ctx: Ctx): void {
  const r = lastRestore(ctx.db)
  const open = ctx.inbox.get(ITEM)
  if (!r) { if (open) ctx.inbox.retract(ITEM); return }
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main || open?.revision === String(r.at)) return
  const when = new Intl.DateTimeFormat('en-US', { timeZone: ctx.settings.timezone(), month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(r.backupAt)
  ctx.inbox.publish({
    id: ITEM, pluginId: 'health', agentId: main.id, kind: 'info', href: `chat/${main.id}`, revision: String(r.at),
    title: r.kept ? 'Your database was damaged' : 'Your database file was missing',
    summary: `Tabs restored the copy from ${when}. Anything after that is missing.${r.kept ? ` The damaged file is kept at ${r.kept}.` : ''}`,
    actionable: true, actions: [{ id: RESTORE_READ, label: 'Got it', style: 'primary' }],
  })
}
