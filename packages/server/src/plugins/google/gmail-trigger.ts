import type { Routine, TriggerDef } from '@boathouse/protocol'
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

/**
 * One saved position per account, keyed by account id (the legacy single account's 'main' row works as is). Every routine has its mail up to `historyId`.
 * One that could not take its mail (nothing more can wait for the Claude plan, no computer time left) goes on from its own place in `behind`; the others are at `latest` and do not wait for it.
 */
interface Cursor { id: string; historyId: string; latest?: string; behind?: Record<string, Behind> }
/** Where it stopped, and the mail after that which it has had since: it catches up MAX_PER_POLL at a time. */
interface Behind { from: string; had: string[] }
export const cursors = (ctx: Ctx) => ctx.store<Cursor>('google_gmail_cursor')

const mailRoutines = (ctx: Ctx): Routine[] => ctx.scheduler.list().filter((r) => r.state === 'active' && r.trigger.kind === 'plugin' && r.trigger.pluginId === 'google' && r.trigger.event === EVENT)
const keyOf = (r: Routine): string => (r.trigger.kind === 'plugin' && r.trigger.key) || ''

/** Is any active routine waiting for new mail? Polling only runs while this is true. */
export const subscribed = (ctx: Ctx): boolean => mailRoutines(ctx).length > 0

/**
 * A routine's key picks what it watches: empty = all mail in every account; `LABEL` = that label in every account;
 * `LABEL@ACCOUNTID` = that label in one account; `@ACCOUNTID` = all mail in one account (labels never contain '@').
 */
const splitKey = (key: string): { label: string; account?: string } => {
  const at = key.indexOf('@')
  return at < 0 ? { label: key } : { label: key.slice(0, at), account: key.slice(at + 1) }
}
/** The account ids a routine waits on: never one its own Bot may not use. */
const accountsOf = (ctx: Ctx, r: Routine): string[] => {
  const { account } = splitKey(keyOf(r))
  return allowedFor(ctx, r.agentId).map((x) => x.id).filter((id) => !account || id === account)
}

/** The account ids some active routine waits on (every signed-in account when any routine's key names none). */
export const watched = (ctx: Ctx): Set<string> => new Set(mailRoutines(ctx).flatMap((r) => accountsOf(ctx, r)))

type Added = { message?: { id: string; labelIds?: string[] } }
/** The bare address of a From header (`Name <addr>` or `addr`), lower-cased. */
export const senderAddr = (from: string): string => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase()
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''

type Mail = NonNullable<Added['message']>
/** The mail that came in after a position, oldest first, and the position after all of it. Undefined = Google no longer knows that position. */
async function mailSince(ctx: Ctx, a: Account, from: string): Promise<{ mail: Mail[]; latest: string } | undefined> {
  const added: Added[] = []
  let latest = from
  try {
    let page: string | undefined
    do {
      const h = await g(ctx, `${GMAIL}/history`, { query: { startHistoryId: from, historyTypes: 'messageAdded', pageToken: page } }, a.id)
      for (const x of (h.history ?? []) as { messagesAdded?: Added[] }[]) added.push(...(x.messagesAdded ?? []))
      if (h.historyId) latest = String(h.historyId)
      page = h.nextPageToken
    } while (page)
  } catch (e) {
    if (!/Google API 404/.test(errMsg(e))) throw e
    return undefined
  }
  const seen = new Set<string>()
  const mail = added.flatMap(({ message: m }) => {
    if (!m || seen.has(m.id) || m.labelIds?.some((l) => l === 'SENT' || l === 'DRAFT')) return []
    seen.add(m.id)
    return [m]
  })
  return { mail, latest }
}

/** What a routine is told of each mail (never the body). Not the owner's own, and not one deleted since. */
async function details(ctx: Ctx, a: Account, mail: Mail[]): Promise<{ id: string; labels: string[] }[]> {
  const out = []
  for (const m of mail) {
    // A message deleted since (404) must not lose the rest of the batch.
    const full = await g(ctx, `${GMAIL}/messages/${encodeURIComponent(m.id)}`, { query: { format: 'metadata' } }, a.id).catch((e) => {
      if (/Google API 404/.test(errMsg(e))) return undefined
      throw e
    })
    if (!full) continue
    const from = hdr(full, 'from')
    if (senderAddr(from) === a.email.toLowerCase()) continue // the owner's own mail
    out.push({ account: a.email, id: m.id, threadId: full.threadId, from, subject: hdr(full, 'subject'), snippet: String(full.snippet ?? '').slice(0, 300), labels: (full.labelIds ?? m.labelIds ?? []) as string[] })
  }
  return out
}

const older = (x: string, y: string): string => (BigInt(x) < BigInt(y) ? x : y)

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
  const mine = ctx.triggers.forPlugin('google')
  const here = mailRoutines(ctx).filter((r) => accountsOf(ctx, r).includes(a.id))
  const behind = { ...cur.behind }
  for (const id of Object.keys(behind)) if (!here.some((r) => r.id === id)) delete behind[id] // gone, paused or changed: it starts from now when it is back
  const late = here.filter((r) => behind[r.id])
  /** Offers these to the routines `to` takes and returns the ones that could not take them. A Bot not allowed to use this account is never woken by its mail. */
  const offer = (messages: { id: string; labels: string[] }[], to: (routineId: string) => boolean, more = 0): string[] => {
    if (!messages.length) return []
    const labels = [...new Set(messages.flatMap((m) => m.labels))]
    return mine.fire(EVENT, { account: a.email, messages, ...(more > 0 ? { note: `and ${more} more` } : {}) }, [...labels, ...labels.map((l) => `${l}@${a.id}`), `@${a.id}`], (agentId, routineId) => to(routineId) && allowedFor(ctx, agentId).some((x) => x.id === a.id), messages.map((m) => m.id)).refused ?? []
  }

  const from = cur.latest ?? cur.historyId
  const now = await mailSince(ctx, a, from)
  if (!now) { store.del(a.id); return 0 } // the saved position expired: start again from now
  // The position moves only after the fetches, in the same step as the offer.
  const save = (): void => {
    const places = Object.values(behind)
    store.put({ id: a.id, historyId: places.map((b) => b.from).reduce(older, now.latest), ...(places.length ? { latest: now.latest, behind } : {}) })
  }
  let n = 0
  if (!late.length || late.length < here.length) {
    // One event per poll carrying up to MAX_PER_POLL messages: a routine runs one at a time, so a burst must not be split into dropped events.
    const messages = await details(ctx, a, now.mail.slice(0, MAX_PER_POLL))
    n = messages.length
    for (const id of offer(messages, (x) => !behind[x], now.mail.length - MAX_PER_POLL)) behind[id] = { from, had: [] }
  }
  save()

  // These had to wait, often for hours: every mail of that time is theirs, not a number of how many more there were.
  for (const r of late) {
    if (!mine.room(r.id)) continue
    const { from, had } = behind[r.id]!
    const since = await mailSince(ctx, a, from)
    const rest = since?.mail.filter((m) => !had.includes(m.id)) ?? []
    const batch = rest.slice(0, MAX_PER_POLL), { label } = splitKey(keyOf(r))
    const messages = (await details(ctx, a, batch)).filter((m) => !label || m.labels.includes(label))
    n += messages.length
    if (offer(messages, (x) => x === r.id).length) continue // the same again next poll
    if (batch.length < rest.length) behind[r.id] = { from, had: [...had, ...batch.map((m) => m.id)] }
    else if (since && since.latest !== now.latest) behind[r.id] = { from: since.latest, had: [] } // something came between the two reads
    else delete behind[r.id] // with the others again, also when its position expired
    save()
  }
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

/** `eventsNow` for mail that waited: the owner may have taken its account away from the Bot since. */
export function mailNow(ctx: Ctx, { routineId, texts }: { routineId: string; texts: Record<string, string> }): Record<string, { problem: string }> {
  const r = ctx.scheduler.get(routineId)
  const out: Record<string, { problem: string }> = {}
  for (const [ref, text] of Object.entries(texts)) {
    const email = /^\{"account":("(?:[^"\\]|\\.)*")/.exec(text)?.[1] // the text may be cut to size, so it cannot be parsed whole
    if (!r || !email) continue // a calendar event
    const a = allowedFor(ctx, r.agentId).find((x) => x.email === JSON.parse(email))
    if (!a) out[ref] = { problem: 'This Bot may not use that Google account' }
    else if (permsOf(a).gmail === 'off') out[ref] = { problem: 'Gmail is off for that Google account' }
  }
  return out
}
