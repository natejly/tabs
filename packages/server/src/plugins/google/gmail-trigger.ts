import type { Routine, TriggerDef } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { allowedFor } from './accounts.js'
import { type Account, accounts, g, permsOf } from './client.js'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
export const POLL_MS = 60_000
export const MAX_PER_POLL = 10
const EVENT = 'gmail.new_mail'
const NOT_ALLOWED = 'This Bot may not use that Google account'

export const gmailTriggers: TriggerDef[] = [{
  event: EVENT, label: 'New email', description: 'A new email arrives in Gmail', keyLabel: 'Label (optional)',
  keyOptions: [
    { value: 'INBOX', label: 'Inbox' }, { value: 'IMPORTANT', label: 'Important' }, { value: 'STARRED', label: 'Starred' },
    { value: 'CATEGORY_PERSONAL', label: 'Primary' }, { value: 'CATEGORY_UPDATES', label: 'Updates' }, { value: 'CATEGORY_PROMOTIONS', label: 'Promotions' },
  ],
}]

/**
 * One saved position per account, keyed by account id (the legacy single account's 'main' row works as is): every routine was offered its mail up to there. None while no routine waits for mail here.
 * `behind`: the ids of mail a routine could not take when it came (nothing more can wait for the Claude plan, no computer time or no run of this hour left, stopped while it was read), oldest first.
 * It catches up MAX_PER_POLL at a time and the others do not wait for it. Ids and no position of its own: Google forgets a position after about a week.
 * `barred`: that mail once its Bot may not use the account any more, and the event (`ref`) that stands for it on the routine's card (`settle`). Without `ref` it is owed again from the next poll on.
 */
interface Cursor { id: string; historyId?: string; behind?: Record<string, string[]>; barred?: Record<string, { ref?: string; ids: string[] }> }
export const cursors = (ctx: Ctx) => ctx.store<Cursor>('google_gmail_cursor')
const save = (ctx: Ctx, { id, historyId, behind = {}, barred = {} }: Cursor): void => {
  const c = { id, ...(historyId ? { historyId } : {}), ...(Object.keys(behind).length ? { behind } : {}), ...(Object.keys(barred).length ? { barred } : {}) }
  if (Object.keys(c).length > 1) cursors(ctx).put(c)
  else cursors(ctx).del(id)
}
/** For an account that is removed. What a routine is still owed of it stays until its card has said so (`settle`). */
export const dropPosition = (ctx: Ctx, id: string): void => save(ctx, { ...cursors(ctx).get(id), id, historyId: undefined })

const forMail = (r: Routine): boolean => r.trigger.kind === 'plugin' && r.trigger.pluginId === 'google' && r.trigger.event === EVENT
const mailRoutines = (ctx: Ctx): Routine[] => ctx.scheduler.list().filter((r) => r.state === 'active' && forMail(r))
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

const waitsOn = (ctx: Ctx, r: Routine | undefined, account: string): boolean => !!r && forMail(r) && accountsOf(ctx, r).includes(account)

/** The account ids some active routine waits on (every signed-in account when any routine's key names none). */
export const watched = (ctx: Ctx): Set<string> => new Set(mailRoutines(ctx).flatMap((r) => accountsOf(ctx, r)))

/** `behind` without the routines that are gone or no longer wait for this account. A paused one keeps what came while it was on, and gets it when it is back. */
const owed = (ctx: Ctx, c?: Cursor): Record<string, string[]> => Object.fromEntries(Object.entries(c?.behind ?? {}).filter(([id]) => {
  const r = ctx.scheduler.get(id)
  return r && r.state !== 'done' && forMail(r) && [undefined, c!.id].includes(splitKey(keyOf(r)).account)
}))

/**
 * A Bot may lose an account while a routine is still owed mail of it. That mail is not read then: the routine's card says how much it is.
 * If the Bot has the account again before the owner acts on that card, it is owed as before. After that ("Run now" has run, or it was dismissed) it is let go.
 */
function settle(ctx: Ctx, c: Cursor): Pick<Cursor, 'behind' | 'barred'> {
  const mine = ctx.triggers.forPlugin('google'), back = { ...c.behind }, barred = { ...c.barred }
  for (const [id, { ref, ids }] of Object.entries(barred)) {
    const state = ref && ctx.triggers.eventState(id, ref)
    if (state === 'running' || (state === 'held' && !waitsOn(ctx, ctx.scheduler.get(id), c.id))) continue
    if (state !== 'done') back[id] = [...new Set([...ids, ...(back[id] ?? [])])]
    if (ref && state === 'held') mine.retold(id, ref, () => null)
    delete barred[id]
  }
  const behind = owed(ctx, { ...c, behind: back })
  for (const [id, ids] of Object.entries(behind)) {
    const r = ctx.scheduler.get(id)!, email = accounts(ctx).get(c.id)?.email
    if (r.state !== 'active' || waitsOn(ctx, r, c.id) || barred[id]) continue
    const n = `${splitKey(keyOf(r)).label ? 'up to ' : ''}${ids.length} email${ids.length === 1 ? '' : 's'}` // labels are not looked up any more
    barred[id] = { ids, ref: mine.barred(id, { account: email ?? c.id, note: `${n} this Bot may not read` }, NOT_ALLOWED, email ? `${n} in ${email}` : n) }
    delete behind[id]
  }
  return { behind, barred }
}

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

const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
/** Whoever sent it wrote this: a long name must not take the address out. */
const sender = (from: string): string => (from.length > 200 ? `${short(from, 100)} <${short(senderAddr(from), 100)}>` : from)
/** The first of these that fit in one event, at least one: what is cut off there would count as told. */
const fitting = <T>(ctx: Ctx, a: Account, messages: T[]): T[] => {
  let n = messages.length
  while (n > 1 && !ctx.triggers.forPlugin('google').fits({ account: a.email, messages: messages.slice(0, n), note: `and ${1e6} more` })) n--
  return messages.slice(0, n)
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
    out.push({ account: a.email, id: m.id, threadId: full.threadId, from: sender(from), subject: short(hdr(full, 'subject'), 200), snippet: String(full.snippet ?? '').slice(0, 300), labels: (full.labelIds ?? m.labelIds ?? []) as string[] })
  }
  return out
}

/**
 * One poll via users.history.list (works under the gmail.modify scope). The first poll only records the starting historyId.
 * One event per account per poll with up to MAX_PER_POLL messages (never the body), so a burst on one account is never mixed with another's; returns how many messages were emitted.
 */
async function pollAccount(ctx: Ctx, a: Account, signal?: AbortSignal): Promise<number> {
  const mine = ctx.triggers.forPlugin('google')
  const cur = cursors(ctx).get(a.id), behind = owed(ctx, cur)
  const put = (historyId?: string): void => save(ctx, { ...cursors(ctx).get(a.id), id: a.id, historyId, behind }) // `mailNow` may have written to it meanwhile
  if (!cur?.historyId) {
    const p = await g(ctx, `${GMAIL}/profile`, {}, a.id)
    if (p.historyId) put(String(p.historyId))
    return 0
  }
  const here = mine.routines(EVENT).filter((r) => accountsOf(ctx, r).includes(a.id))
  const late = here.filter((r) => behind[r.id])
  /** Stop all, a pause or a lost permission may come while mail is read. What was read is then still owed. */
  const on = (id: string): boolean => !signal?.aborted && mine.routines(EVENT).some((r) => r.id === id && accountsOf(ctx, r).includes(a.id))
  /** Offers these to the routines `to` takes and returns the ones that could not take them. A Bot not allowed to use this account is never woken by its mail. */
  const offer = (messages: { id: string; labels: string[] }[], to: (routineId: string) => boolean, more = 0): string[] => {
    if (!messages.length || signal?.aborted) return []
    const labels = [...new Set(messages.flatMap((m) => m.labels))]
    return mine.fire(EVENT, { account: a.email, messages, ...(more > 0 ? { note: `and ${more} more` } : {}) }, [...labels, ...labels.map((l) => `${l}@${a.id}`), `@${a.id}`], (agentId, routineId) => to(routineId) && allowedFor(ctx, agentId).some((x) => x.id === a.id), messages.map((m) => m.id)).refused
  }

  const now = await mailSince(ctx, a, cur.historyId)
  if (!now) { put(); return 0 } // the saved position expired: start again from now
  // One event per poll carrying up to MAX_PER_POLL messages: a routine runs one at a time, so a burst must not be split into dropped events.
  const first = late.length < here.length ? await details(ctx, a, now.mail.slice(0, MAX_PER_POLL)) : [], messages = fitting(ctx, a, first)
  let n = messages.length
  // The position moves only after the fetches, in the same step as the offer. Whoever does not have this mail then is owed all of it.
  const off = here.filter((r) => !on(r.id))
  const refused = offer(messages, (x) => !behind[x], now.mail.length - MAX_PER_POLL)
  if (now.mail.length) for (const id of new Set([...late, ...off].map((r) => r.id).concat(refused))) behind[id] = [...new Set([...(behind[id] ?? []), ...now.mail.map((m) => m.id)])]
  if (first.length > n) for (const r of here) behind[r.id] ??= first.slice(n).map((m) => m.id) // told next, not cut off
  put(now.latest)

  // These had to wait, often for hours: every mail of that time is theirs, not a number of how many more there were.
  for (const r of late) {
    if (!on(r.id) || !mine.room(r.id)) continue
    const batch = behind[r.id]!.slice(0, MAX_PER_POLL), { label } = splitKey(keyOf(r))
    const all = (await details(ctx, a, batch.map((id) => ({ id })))).filter((m) => !label || m.labels.includes(label)), messages = fitting(ctx, a, all)
    n += messages.length
    if (!on(r.id) || offer(messages, (x) => x === r.id).length) continue // the same again next poll
    behind[r.id] = behind[r.id]!.slice(all.length > messages.length ? batch.indexOf(all[messages.length]!.id) : batch.length)
    if (!behind[r.id]!.length) delete behind[r.id] // with the others again
    put(now.latest)
  }
  return n
}

/** Poll the signed-in accounts (only `ids`, when given). One account failing does not stop the others; the first error is thrown at the end. */
export async function pollGmail(ctx: Ctx, ids?: Set<string>, signal?: AbortSignal): Promise<number> {
  let n = 0
  let err: unknown
  for (const a of accounts(ctx).list()) {
    if (signal?.aborted) break // Stop all: no further fires or fetches
    if (a.invalid || permsOf(a).gmail === 'off' || (ids && !ids.has(a.id))) continue
    try { n += await pollAccount(ctx, a, signal) } catch (e) { err ??= e }
  }
  if (err) throw err
  return n
}

/** Kernel job: polls every minute while a routine subscribes; with none, the saved position is dropped so a later start begins from now (what a paused routine is still owed stays). The runner skips overlapping ticks and ticks while halted. */
export const gmailJob = {
  id: 'gmail-trigger', every: POLL_MS,
  async run(ctx: Ctx, signal: AbortSignal): Promise<void> {
    const w = watched(ctx)
    for (const c of cursors(ctx).list()) save(ctx, { id: c.id, historyId: w.has(c.id) ? c.historyId : undefined, ...settle(ctx, c) })
    const rows = cursors(ctx).list()
    for (const r of mailRoutines(ctx)) ctx.triggers.forPlugin('google').waits(r.id, rows.some((c) => c.behind?.[r.id]))
    if (!w.size) return
    await pollGmail(ctx, w, signal)
  },
}

/** `eventsNow` for mail that waited: the owner may have taken its account away from the Bot since, or given it back. */
export function mailNow(ctx: Ctx, { routineId, texts }: { routineId: string; texts: Record<string, string> }): Record<string, { problem: string } | null> {
  const r = ctx.scheduler.get(routineId)
  const out: Record<string, { problem: string } | null> = {}
  for (const c of cursors(ctx).list()) {
    const { ref, ids = [] } = c.barred?.[routineId] ?? {}
    if (!ref || !(ref in texts) || !waitsOn(ctx, r, c.id)) continue
    save(ctx, { ...c, barred: { ...c.barred, [routineId]: { ids } } })
    out[ref] = null // every mail it stood for is told by itself
  }
  for (const [ref, text] of Object.entries(texts)) {
    if (ref in out) continue
    const email = /^\{"account":("(?:[^"\\]|\\.)*")/.exec(text)?.[1] // the text may be cut to size, so it cannot be parsed whole
    if (!r || !email) continue // a calendar event
    const a = allowedFor(ctx, r.agentId).find((x) => x.email === JSON.parse(email))
    if (!a) out[ref] = { problem: NOT_ALLOWED }
    else if (permsOf(a).gmail === 'off') out[ref] = { problem: 'Gmail is off for that Google account' }
  }
  return out
}
