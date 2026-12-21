import type { TriggerDef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { allowedFor } from './accounts.js'
import { type Account, accounts, g, permsOf } from './client.js'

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

/** One saved position per account, keyed by account id (the legacy single account's 'main' row works as is). */
export const cursors = (ctx: Ctx) => ctx.store<{ id: string; historyId: string }>('google_gmail_cursor')

/** Is any active routine waiting for new mail? Polling only runs while this is true. */
export const subscribed = (ctx: Ctx): boolean =>
  ctx.scheduler.list().some((r) => r.state === 'active' && r.trigger.kind === 'plugin' && r.trigger.pluginId === 'google' && r.trigger.event === EVENT)

/**
 * A routine's key picks what it watches: empty = all mail in every account; `LABEL` = that label in every account;
 * `LABEL@ACCOUNTID` = that label in one account; `@ACCOUNTID` = all mail in one account (labels never contain '@').
 */
const accountOf = (key?: string): string | undefined => (key && key.includes('@') ? key.slice(key.indexOf('@') + 1) : undefined)

/** The account ids some active routine waits on (every signed-in account when any routine's key names none). */
export function watched(ctx: Ctx): Set<string> {
  const routines = ctx.scheduler.list().filter((r) => r.state === 'active' && r.trigger.kind === 'plugin' && r.trigger.pluginId === 'google' && r.trigger.event === EVENT)
  const ids = new Set<string>()
  for (const r of routines) {
    const mine = allowedFor(ctx, r.agentId).map((x) => x.id) // a routine only ever watches accounts its own Bot may use
    const a = accountOf(r.trigger.kind === 'plugin' ? r.trigger.key : undefined)
    if (a) { if (mine.includes(a)) ids.add(a) } else mine.forEach((id) => ids.add(id))
  }
  return ids
}

type Added = { message?: { id: string; labelIds?: string[] } }
/** The bare address of a From header (`Name <addr>` or `addr`), lower-cased. */
export const senderAddr = (from: string): string => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase()
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''

/**
 * One poll via users.history.list (works under the gmail.modify scope). The first poll only records the starting historyId.
 * One event per account per poll with up to MAX_PER_POLL messages (never the body), so a burst on one account is never mixed with another's; returns how many messages were emitted.
 */
async function pollAccount(ctx: Ctx, a: Account): Promise<number> {
  const store = cursors(ctx)
  const cur = store.get(a.id)
  if (!cur) {
    const p = await g(ctx, `${GMAIL}/profile`, {}, a.id)
    if (p.historyId) store.put({ id: a.id, historyId: String(p.historyId) })
    return 0
  }
  const added: Added[] = []
  let latest = cur.historyId
  try {
    let page: string | undefined
    do {
      const h = await g(ctx, `${GMAIL}/history`, { query: { startHistoryId: cur.historyId, historyTypes: 'messageAdded', pageToken: page } }, a.id)
      for (const x of (h.history ?? []) as { messagesAdded?: Added[] }[]) added.push(...(x.messagesAdded ?? []))
      if (h.historyId) latest = String(h.historyId)
      page = h.nextPageToken
    } while (page)
  } catch (e) {
    if (!/Google API 404/.test(errMsg(e))) throw e
    store.del(a.id) // the saved position expired: start again from now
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
    const full = await g(ctx, `${GMAIL}/messages/${encodeURIComponent(m.id)}`, { query: { format: 'metadata' } }, a.id).catch((e) => {
      if (/Google API 404/.test(errMsg(e))) return undefined
      throw e
    })
    if (!full) continue
    const from = hdr(full, 'from')
    if (senderAddr(from) === a.email.toLowerCase()) continue // the owner's own mail
    const ls: string[] = full.labelIds ?? m.labelIds ?? []
    ls.forEach((l) => labels.add(l))
    messages.push({ account: a.email, id: m.id, threadId: full.threadId, from, subject: hdr(full, 'subject'), snippet: String(full.snippet ?? '').slice(0, 300), labels: ls })
  }
  const n = messages.length
  const more = inbound.length - batch.length
  const res = n ? ctx.triggers.forPlugin('google').fire(EVENT, { account: a.email, messages, ...(more > 0 ? { note: `and ${more} more` } : {}) }, [...labels, ...[...labels].map((l) => `${l}@${a.id}`), `@${a.id}`], (agentId) => allowedFor(ctx, agentId).some((x) => x.id === a.id), messages.map((m) => String(m.id))) : undefined // a Bot not allowed to use this account is never woken by its mail
  // The position moves only after the fetches and once no routine dropped the mail (busy queue full, budget, halted): the same range is retried next poll.
  if (!res?.dropped) store.put({ id: a.id, historyId: latest })
  return n
}

/** Poll the signed-in accounts (only `ids`, when given). One account failing does not stop the others; the first error is thrown at the end. */
export async function pollGmail(ctx: Ctx, ids?: Set<string>, signal?: AbortSignal): Promise<number> {
  let n = 0
  let err: unknown
  for (const a of accounts(ctx).list()) {
    if (signal?.aborted) break // Stop all: no further fires or cursor moves (unmoved cursor = retried next poll)
    if (a.invalid || permsOf(a).gmail === 'off' || (ids && !ids.has(a.id))) continue
    try { n += await pollAccount(ctx, a) } catch (e) { err ??= e }
  }
  if (err) throw err
  return n
}

/** Kernel job: polls every minute while a routine subscribes; with none, the saved position is dropped so a later start begins from now. The runner skips overlapping ticks and ticks while halted. */
export const gmailJob = {
  id: 'gmail-trigger', every: POLL_MS,
  async run(ctx: Ctx, signal: AbortSignal): Promise<void> {
    const w = watched(ctx)
    for (const c of cursors(ctx).list()) if (!w.has(c.id)) cursors(ctx).del(c.id)
    if (!w.size) return
    await pollGmail(ctx, w, signal)
  },
}
