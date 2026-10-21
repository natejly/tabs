import type { TriggerDef } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { account, g } from './client.js'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
export const POLL_MS = 60_000
export const MAX_PER_POLL = 10
const EVENT = 'gmail.new_mail'

export const gmailTriggers: TriggerDef[] = [{
  event: EVENT, label: 'New email', description: 'A new email arrives in Gmail', keyLabel: 'Label (optional)',
  keyOptions: [
    { value: 'INBOX', label: 'Inbox' }, { value: 'IMPORTANT', label: 'Important' }, { value: 'STARRED', label: 'Starred' },
    { value: 'CATEGORY_PERSONAL', label: 'Primary' }, { value: 'CATEGORY_UPDATES', label: 'Updates' }, { value: 'CATEGORY_PROMOTIONS', label: 'Promotions' },
  ],
}]

export const cursors = (ctx: Ctx) => ctx.store<{ id: 'main'; historyId: string }>('google_gmail_cursor')

/** Is any active routine waiting for new mail? Polling only runs while this is true. */
export const subscribed = (ctx: Ctx): boolean =>
  ctx.scheduler.list().some((r) => r.state === 'active' && r.trigger.kind === 'plugin' && r.trigger.pluginId === 'google' && r.trigger.event === EVENT)

type Added = { message?: { id: string; labelIds?: string[] } }
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''

/**
 * One poll via users.history.list (works under the gmail.modify scope). The first poll only records the starting historyId.
 * Emits one event per new inbound message (never the body), at most MAX_PER_POLL; returns how many were emitted.
 */
export async function pollGmail(ctx: Ctx): Promise<number> {
  const a = account(ctx)
  if (!a || a.invalid) return 0
  const store = cursors(ctx)
  const cur = store.get('main')
  if (!cur) {
    const p = await g(ctx, `${GMAIL}/profile`)
    if (p.historyId) store.put({ id: 'main', historyId: String(p.historyId) })
    return 0
  }
  const added: Added[] = []
  let latest = cur.historyId
  try {
    let page: string | undefined
    do {
      const h = await g(ctx, `${GMAIL}/history`, { query: { startHistoryId: cur.historyId, historyTypes: 'messageAdded', pageToken: page } })
      for (const x of (h.history ?? []) as { messagesAdded?: Added[] }[]) added.push(...(x.messagesAdded ?? []))
      if (h.historyId) latest = String(h.historyId)
      page = h.nextPageToken
    } while (page)
  } catch (e) {
    if (!/Google API 404/.test(errMsg(e))) throw e
    store.del('main') // the saved position expired: start again from now
    return 0
  }
  const seen = new Set<string>()
  const inbound = added.flatMap((x) => {
    const m = x.message
    if (!m || seen.has(m.id) || m.labelIds?.some((l) => l === 'SENT' || l === 'DRAFT')) return []
    seen.add(m.id)
    return [m]
  })
  // One event per poll carrying up to MAX_PER_POLL messages: a routine runs one at a time, so a burst must not be split into dropped events.
  const batch = inbound.slice(0, MAX_PER_POLL)
  const messages: Record<string, unknown>[] = []
  const labels = new Set<string>()
  for (const m of batch) {
    // A message deleted since (404) must not lose the rest of the batch.
    const full = await g(ctx, `${GMAIL}/messages/${encodeURIComponent(m.id)}`, { query: { format: 'metadata' } }).catch((e) => {
      if (/Google API 404/.test(errMsg(e))) return undefined
      throw e
    })
    if (!full) continue
    const from = hdr(full, 'from')
    if (from.toLowerCase().includes(a.email.toLowerCase())) continue // the owner's own mail
    const ls: string[] = full.labelIds ?? m.labelIds ?? []
    ls.forEach((l) => labels.add(l))
    messages.push({ id: m.id, threadId: full.threadId, from, subject: hdr(full, 'subject'), snippet: String(full.snippet ?? '').slice(0, 300), labels: ls })
  }
  store.put({ id: 'main', historyId: latest }) // after the fetches: a transient error retries the same range next poll
  const n = messages.length
  const more = inbound.length - batch.length
  if (n) ctx.triggers.forPlugin('google').fire(EVENT, { messages, ...(more > 0 ? { note: `and ${more} more` } : {}) }, [...labels])
  return n
}

/** Polls every minute while a routine subscribes; with none, the saved position is dropped so a later start begins from now. */
export function startGmailTrigger(ctx: Ctx): () => void {
  let busy = false
  const t = setInterval(() => {
    if (busy) return
    if (!subscribed(ctx)) return void cursors(ctx).del('main')
    busy = true
    pollGmail(ctx).catch((e) => console.error('[google] gmail trigger poll failed:', errMsg(e))).finally(() => (busy = false))
  }, POLL_MS)
  t.unref()
  return () => clearInterval(t)
}
