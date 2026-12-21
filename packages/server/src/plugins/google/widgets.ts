import type { Ctx } from '../../ctx.js'
import { targetOf } from '../../gateapi.js'
import { errMsg, HttpError } from '../../util.js'
import type { WidgetType } from '../types.js'
import { calendars, hex, pick, rangeEvents, visible, type GEv } from './calendar.js'
import { type Account, accounts, type AcctRef, assertAllowed, g, refOf, relogin } from './client.js'
import { allowedFor, pickConnected } from './accounts.js'
import { optRecipients, recipients, rfc822 } from './mail.js'
import { holdSend } from './outbox.js'
import { withZone } from './time.js'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const enc = encodeURIComponent
const HOSTS = new Set(['mail.google.com', 'calendar.google.com', 'docs.google.com', 'drive.google.com'])
export const PREVIEW_MAX = 4096
export const DRAFT_MAX = 20_000

export interface Draft { id: string; agentId: string; /** Rows from before multiple accounts have none: 'main'. */ accountId?: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string; threadId?: string }
export const drafts = (ctx: Ctx) => ctx.store<Draft>('google_drafts')

// ---- small validators (no schema library) ----
const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}
const t = (v: unknown, max: number, name = 'field'): string => {
  if (typeof v !== 'string') throw new Error(`"${name}" must be a string`)
  return v.slice(0, max)
}
const ot = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
const num = (v: unknown, name = 'field'): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`"${name}" must be a number`)
  return v
}
const list = <T>(v: unknown, max: number, f: (x: unknown) => T, name = 'list'): T[] => {
  if (!Array.isArray(v)) throw new Error(`"${name}" must be a list`)
  return v.slice(0, max).map(f)
}
/** Only https links to the four Google web apps survive. */
export const safeUrl = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && HOSTS.has(u.hostname) && !u.username && !u.password && !u.port ? u.href.slice(0, 500) : undefined
  } catch { return undefined }
}
const person = (v: unknown) => ({ ...(ot(rec(v).name, 100) ? { name: ot(rec(v).name, 100) } : {}), email: t(rec(v).email, 200, 'email') })
/** The account stamped on a card at post time (cards from before multiple accounts have none and still parse). */
const acct = (d: Record<string, unknown>): { account?: AcctRef } => {
  if (d.account === undefined) return {}
  const a = rec(d.account)
  return { account: { id: t(a.id, 200, 'id'), email: t(a.email, 200, 'email'), ...(ot(a.label, 30) ? { label: ot(a.label, 30) } : {}), color: t(a.color, 20, 'color') } }
}
const url = (d: Record<string, unknown>) => ({ ...(safeUrl(d.url) ? { url: safeUrl(d.url) } : {}) })

export interface EmailData { id: string; threadId: string; from: { name?: string; email: string }; subject: string; snippet: string; date: number; unread: boolean; url?: string; account?: AcctRef }
export interface DraftData {
  draftId: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string; threadId?: string; replyToId?: string; account?: AcctRef
  /** Replies: the quoted thread as read-only plain text (at most 4 KB). */
  quoted?: string
  /** Characters of the stored body the card does not show: Send needs an Expand first. */
  more?: number
  /** Replies: names of the attachments on the message being answered (nothing is re-attached). */
  attachments?: { name: string; size: number }[]
}
export interface EventData {
  id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean; location?: string
  attendees: { name?: string; email: string; status: string }[]; myResponse?: string; organizerIsMe: boolean; url?: string; account?: AcctRef
  /** That day's events, for the mini time grid (this event is highlighted). */
  grid?: GridData
  color?: string
}
/** One block in a time grid. `color` is the calendar's colour. */
export interface GridEvent { id: string; title: string; start: string; end: string; allDay: boolean; calendarId?: string; /** Calendar name. */ calendar?: string; color?: string; location?: string; url?: string}
export interface GridData { date: string; tz: string; events: GridEvent[] }
export interface TasksData { listId: string; title: string; tasks: { id: string; title: string; due?: string; done: boolean }[]; account?: AcctRef }

const parseEmail = (v: unknown): EmailData => {
  const d = rec(v)
  return { id: t(d.id, 100, 'id'), threadId: t(d.threadId, 100, 'threadId'), from: person(d.from), subject: t(d.subject, 300, 'subject'), snippet: t(d.snippet ?? '', 200), date: num(d.date, 'date'), unread: !!d.unread, ...url(d), ...acct(d) }
}
const parseThread = (v: unknown) => {
  const d = rec(v)
  return {
    threadId: t(d.threadId, 100, 'threadId'), subject: t(d.subject, 300, 'subject'), count: num(d.count, 'count'), ...url(d), ...acct(d),
    messages: list(d.messages, 5, (m) => ({ id: t(rec(m).id, 100, 'id'), from: person(rec(m).from), date: num(rec(m).date, 'date'), snippet: t(rec(m).snippet ?? '', 200) }), 'messages'),
  }
}
const parseDraft = (v: unknown): DraftData => {
  const d = rec(v)
  return { draftId: t(d.draftId, 200, 'draftId'), to: list(d.to, 20, (x) => t(x, 200, 'to'), 'to'), ...(d.cc !== undefined ? { cc: list(d.cc, 20, (x) => t(x, 200, 'cc'), 'cc') } : {}), ...(d.bcc !== undefined ? { bcc: list(d.bcc, 20, (x) => t(x, 200, 'bcc'), 'bcc') } : {}), subject: t(d.subject, 300, 'subject'), body: t(d.body ?? '', DRAFT_MAX), ...(typeof d.more === 'number' && d.more > 0 ? { more: d.more } : {}), ...(ot(d.threadId, 100) ? { threadId: ot(d.threadId, 100) } : {}), ...(ot(d.replyToId, 100) ? { replyToId: ot(d.replyToId, 100) } : {}),
    ...(ot(d.quoted, PREVIEW_MAX) ? { quoted: ot(d.quoted, PREVIEW_MAX) } : {}),
    ...(d.attachments !== undefined ? { attachments: list(d.attachments, 20, (a) => ({ name: t(rec(a).name, 200, 'name'), size: num(rec(a).size, 'size') }), 'attachments') } : {}),
    ...acct(d) }
}
const parseGridEvent = (v: unknown): GridEvent => {
  const e = rec(v)
  return {
    id: t(e.id, 200, 'id'), title: t(e.title ?? '', 300), start: t(e.start, 40, 'start'), end: t(e.end, 40, 'end'), allDay: !!e.allDay,
    ...(ot(e.calendarId, 200) ? { calendarId: ot(e.calendarId, 200) } : {}), ...(ot(e.calendar, 100) ? { calendar: ot(e.calendar, 100) } : {}), ...(hex(e.color) ? { color: hex(e.color) } : {}),
    ...(ot(e.location, 200) ? { location: ot(e.location, 200) } : {}), ...url(e),
  }
}
const parseGrid = (v: unknown): GridData => {
  const d = rec(v)
  return { date: t(d.date, 40, 'date'), tz: t(d.tz, 64, 'tz'), events: list(d.events, 40, parseGridEvent, 'events') }
}
const parseEvent = (v: unknown): EventData => {
  const d = rec(v)
  return {
    id: t(d.id, 200, 'id'), calendarId: t(d.calendarId, 200, 'calendarId'), title: t(d.title ?? '', 300), start: t(d.start, 40, 'start'), end: t(d.end, 40, 'end'), allDay: !!d.allDay,
    ...(ot(d.location, 200) ? { location: ot(d.location, 200) } : {}),
    attendees: list(d.attendees ?? [], 10, (a) => ({ ...(ot(rec(a).name, 100) ? { name: ot(rec(a).name, 100) } : {}), email: t(rec(a).email, 200, 'email'), status: t(rec(a).status ?? 'needsAction', 20) }), 'attendees'),
    ...(ot(d.myResponse, 20) ? { myResponse: ot(d.myResponse, 20) } : {}), organizerIsMe: !!d.organizerIsMe, ...url(d), ...acct(d),
    ...(d.grid ? { grid: parseGrid(d.grid) } : {}), ...(hex(d.color) ? { color: hex(d.color) } : {}),
  }
}
const parseAgenda = (v: unknown) => {
  const d = rec(v)
  return {
    date: t(d.date, 40, 'date'), ...acct(d),
    events: list(d.events, 40, parseGridEvent, 'events'),
    ...(typeof d.freeMinutes === 'number' ? { freeMinutes: d.freeMinutes } : {}),
    ...(ot(d.tz, 64) ? { tz: ot(d.tz, 64) } : {}), ...(d.view === 'week' ? { view: 'week' } : {}),
    ...(Array.isArray(d.days) ? { days: list(d.days, 7, (x) => t(x, 10, 'day'), 'days') } : {}), ...(ot(d.calendarId, 200) ? { calendarId: ot(d.calendarId, 200) } : {}),
  }
}
const parseTasks = (v: unknown): TasksData => {
  const d = rec(v)
  return {
    listId: t(d.listId, 200, 'listId'), title: t(d.title ?? 'Tasks', 200), ...acct(d),
    tasks: list(d.tasks, 30, (k) => ({ id: t(rec(k).id, 200, 'id'), title: t(rec(k).title ?? '', 300), ...(ot(rec(k).due, 40) ? { due: ot(rec(k).due, 40) } : {}), done: !!rec(k).done }), 'tasks'),
  }
}

// ---- actions ----
const re = (s: string) => (/^re:/i.test(s) ? s : `Re: ${s}`)
const BODY = { body: { type: 'string', max: DRAFT_MAX } } as const
const gone = (e: unknown): never => {
  const m = e instanceof Error ? e.message : String(e)
  throw new Error(/Google API 404/.test(m) ? 'That message is gone' : m)
}

type RunTool = (tool: string, input: Record<string, unknown>, trusted?: Record<string, unknown>) => Promise<string>
/** The account a stored id (or a card/draft from before multiple accounts: 'main', else the only one) names; a clear 409 when it is gone. */
export function acctFor(ctx: Ctx, id: string | undefined, email?: string): Account {
  const rows = accounts(ctx).list()
  const a = id ? accounts(ctx).get(id) : accounts(ctx).get('main') ?? (rows.length === 1 ? rows[0] : undefined)
  if (!a) throw new HttpError(409, `${email ?? 'That Google account'} is no longer connected`)
  if (a.invalid) throw new HttpError(409, relogin(a))
  return a
}
type CardEntry = Parameters<typeof targetOf>[1]
/**
 * The card's own account, if its Bot may still use it: stored card data must never reach an account the owner has since taken away from that Bot
 * (409). Cards from before multiple accounts name none and resolve to the legacy account.
 */
function cardAccount(ctx: Ctx, w: CardEntry, d: { account?: AcctRef }): Account {
  const a = acctFor(ctx, d.account?.id, d.account?.email)
  if (!allowedFor(ctx, targetOf(ctx, w).agent.id).some((x) => x.id === a.id)) throw new HttpError(409, `This Bot is no longer allowed to use ${a.email}`)
  return a
}
/** runTool pinned to the card's own account: the tool input says it, and the trusted value (not model input) is what the tool obeys. */
const asCard = (ctx: Ctx, w: CardEntry, d: { account?: AcctRef }, runTool: RunTool) => {
  const a = cardAccount(ctx, w, d)
  return (tool: string, input: Record<string, unknown>) => runTool(tool, { ...input, account: a.email }, { account: a.id })
}

const replyAction = (toOf: (d: any) => string, subjectOf: (d: any) => string, threadOf: (d: any) => string) =>
  ({
    input: BODY,
    async run(ctx: Ctx, w: CardEntry & { body: { data: any } }, input: Record<string, unknown>, runTool: RunTool) {
      if (typeof input.body !== 'string' || !input.body.trim()) throw new HttpError(400, 'Write a reply first')
      const d = w.body.data
      await asCard(ctx, w, d, runTool)('gmail_draft', { to: toOf(d), subject: re(subjectOf(d)), body: input.body, threadId: threadOf(d) }).catch(gone)
      return {}
    },
  })
const archiveAction = (idsOf: (d: any) => string[]) =>
  ({
    async run(ctx: Ctx, w: CardEntry & { body: { data: any } }, _i: Record<string, unknown>, runTool: RunTool) {
      await asCard(ctx, w, w.body.data, runTool)('gmail_modify', { ids: idsOf(w.body.data), archive: true }).catch(gone)
      return { state: 'done' as const, note: 'Archived' }
    },
  })

const RSVP: Record<string, string> = { yes: 'accepted', maybe: 'tentative', no: 'declined' }
const dropDraft = async (ctx: Ctx, row: Draft) => {
  await g(ctx, `${GMAIL}/drafts/${enc(row.id)}`, { method: 'DELETE' }, row.accountId ?? 'main').catch(() => {}) // best effort: an orphaned draft is harmless
  drafts(ctx).del(row.id)
}

export const googleWidgets: Record<string, WidgetType> = {
  'google.email': {
    parse: parseEmail,
    actions: {
      reply: replyAction((d: EmailData) => d.from.email, (d: EmailData) => d.subject, (d: EmailData) => d.threadId),
      archive: archiveAction((d: EmailData) => [d.id]),
    },
  },
  'google.thread': {
    parse: parseThread,
    actions: {
      reply: replyAction((d) => d.messages.at(-1)!.from.email, (d) => d.subject, (d) => d.threadId),
      archive: archiveAction((d) => d.messages.map((m: { id: string }) => m.id)),
    },
  },
  'google.draft': {
    parse: parseDraft,
    actions: {
      save: {
        input: { to: { type: 'string', max: 2000 }, cc: { type: 'string', max: 2000 }, bcc: { type: 'string', max: 2000 }, account: { type: 'string', max: 200 }, subject: { type: 'string', max: 300 }, ...BODY },
        async run(ctx, w, input) {
          const d = w.body.data as DraftData
          const row = drafts(ctx).get(d.draftId)
          if (!row) throw new HttpError(409, 'That draft is gone')
          const bad = (f: () => string[]) => { try { return f() } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'Bad recipients') } }
          const to = typeof input.to === 'string' ? bad(() => recipients(input.to)) : undefined
          const cc = typeof input.cc === 'string' ? bad(() => optRecipients(input.cc, 'cc')) : undefined
          const bcc = typeof input.bcc === 'string' ? bad(() => optRecipients(input.bcc, 'bcc')) : undefined
          // From: the owner may pick any connected, signed-in account (not limited by the Bot's list)
          let from: Account | undefined
          if (typeof input.account === 'string' && input.account.trim()) {
            try { from = pickConnected(ctx, input.account) } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'Bad account') }
          }
          const next: Draft = {
            ...row,
            ...(to ? { to } : {}),
            ...(cc ? { cc } : {}),
            ...(bcc ? { bcc } : {}),
            ...(typeof input.subject === 'string' && input.subject.trim() ? { subject: input.subject } : {}),
            // an untouched 4 KB preview must not cut a longer stored body
            ...(typeof input.body === 'string' && !(row.body.length > PREVIEW_MAX && input.body === row.body.slice(0, PREVIEW_MAX)) ? { body: input.body } : {}),
          }
          if (!next.cc?.length) delete next.cc
          if (!next.bcc?.length) delete next.bcc
          const message = { raw: rfc822(next.to, next.subject, next.body, { cc: next.cc, bcc: next.bcc }), ...(next.threadId ? { threadId: next.threadId } : {}) }
          const oldAcct = acctFor(ctx, row.accountId ?? 'main', d.account?.email)
          const { more: _m, ...d0 } = d
          const shown = { ...d0, to: next.to, cc: next.cc ?? [], bcc: next.bcc ?? [], subject: next.subject, body: next.body.slice(0, PREVIEW_MAX), ...moreOf(next.body) }
          if (from && from.id !== oldAcct.id) {
            // a draft lives in one mailbox: make it in the new account, then drop the old one
            const made = (await g(ctx, `${GMAIL}/drafts`, { body: { message } }, from.id)) as { id?: string }
            await dropDraft(ctx, row)
            drafts(ctx).put({ ...next, id: String(made.id), accountId: from.id })
            ctx.audit.log('google_from_override', row.agentId, { from: from.email, previous: oldAcct.email, via: 'draft' }) // the owner's own choice, not limited by the Bot's list
            return { data: { ...shown, draftId: String(made.id), account: refOf(from) }, note: 'Saved' }
          }
          await g(ctx, `${GMAIL}/drafts/${enc(row.id)}`, { method: 'PUT', body: { message } }, oldAcct.id)
          drafts(ctx).put(next)
          return { data: shown, note: 'Saved' }
        },
      },
      // The card caps its body at PREVIEW_MAX; the owner must see the whole text before it goes out.
      expand: {
        async run(ctx, w) {
          const { more: _m, ...d } = w.body.data as DraftData
          const row = drafts(ctx).get(d.draftId)
          if (!row) throw new HttpError(409, 'That draft is gone')
          return { data: { ...d, body: row.body } }
        },
      },
      send: {
        confirm: true,
        async run(ctx, w) {
          if (ctx.plugins.policy('google', 'gmail_send') === 'block') throw new HttpError(403, 'Blocked in Apps')
          if (ctx.settings.get().halted) throw new HttpError(403, 'Everything is halted')
          const row = drafts(ctx).get((w.body.data as DraftData).draftId)
          if (!row) throw new HttpError(409, 'That draft is gone')
          if (row.body.length > PREVIEW_MAX && String((w.body.data as DraftData).body ?? '').length < row.body.length) throw new HttpError(409, 'This draft is longer than the preview. Show the full text before sending.')
          const a = acctFor(ctx, row.accountId ?? 'main', (w.body.data as DraftData).account?.email)
          // The same gate the tool path uses: an old card must not send through an account the Bot lost, or one whose Gmail level dropped below Full.
          if (!allowedFor(ctx, targetOf(ctx, w).agent.id).some((x) => x.id === a.id)) throw new HttpError(409, `This Bot is no longer allowed to use ${a.email}`)
          try { assertAllowed(a, 'gmail', 'full') } catch (e) { throw new HttpError(409, errMsg(e)) }
          const r = await holdSend({ ctx, t: targetOf(ctx, w) }, a, { to: row.to, cc: row.cc, bcc: row.bcc, subject: row.subject, body: row.body, threadId: row.threadId })
          await dropDraft(ctx, row)
          return { state: 'done', note: r.startsWith('Queued') ? `Queued, sends in ${(a.holdSeconds ?? 90)} s` : r }
        },
      },
      discard: {
        async run(ctx, w) {
          const row = drafts(ctx).get((w.body.data as DraftData).draftId)
          if (row) await dropDraft(ctx, row)
          return { state: 'done', note: 'Discarded' }
        },
      },
    },
  },
  'google.event': {
    parse: parseEvent,
    actions: {
      rsvp: {
        input: { response: { type: 'string', enum: Object.keys(RSVP) } },
        confirm: true,
        async run(ctx, w, input, runTool) {
          const d = w.body.data as EventData
          if (d.organizerIsMe || !d.myResponse) throw new HttpError(400, "You can't respond to this event")
          const response = input.response as string | undefined
          if (!response) throw new HttpError(400, 'Choose Yes, Maybe or No')
          await asCard(ctx, w, d, runTool)('calendar_rsvp', { id: d.id, calendarId: d.calendarId, response })
          return { data: { ...d, myResponse: RSVP[response] }, note: `You said ${response}` }
        },
      },
    },
  },
  'google.agenda': {
    parse: parseAgenda,
    actions: {
      // Day -> Week: fetch the Monday-Sunday week around the card's day, same calendar. A read, so no tool_call card; the owner's Apps policy still applies.
      week: {
        async run(ctx, w) {
          if (ctx.plugins.policy('google', 'calendar_events') === 'block') throw new HttpError(403, 'Blocked in Apps')
          if (ctx.settings.get().halted) throw new HttpError(403, 'Everything is halted')
          const d = w.body.data as { date: string; calendarId?: string; account?: AcctRef }
          const z = ctx.settings.timezone()
          const [y, m, dd] = d.date.slice(0, 10).split('-').map(Number)
          const dow = new Date(Date.UTC(y!, m! - 1, dd!)).getUTCDay()
          const days = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(y!, m! - 1, dd! - ((dow + 6) % 7) + i)).toISOString().slice(0, 10))
          const next = new Date(Date.UTC(y!, m! - 1, dd! - ((dow + 6) % 7) + 7)).toISOString().slice(0, 10)
          const acct = cardAccount(ctx, w, d).id // the account the card was made for (cards from before multiple accounts: the legacy one)
          const cals = await calendars(ctx, acct)
          const items = await rangeEvents(ctx, acct, withZone(days[0]!, z), withZone(next, z), z, d.calendarId ? pick(cals, d.calendarId) : visible(cals), 50)
          return { data: { ...agendaCard(items.slice(0, 50), d.date.slice(0, 10), z, { days, ...(d.calendarId ? { calendarId: d.calendarId } : {}) }).data, ...(d.account ? { account: d.account } : {}) } }
        },
      },
    },
  },
  'google.tasks': {
    parse: parseTasks,
    actions: {
      toggle: {
        input: { taskId: { type: 'string', max: 200 }, done: { type: 'boolean' } },
        async run(ctx, w, input, runTool) {
          const d = w.body.data as TasksData
          if (!d.tasks.some((k) => k.id === input.taskId) || typeof input.done !== 'boolean') throw new HttpError(400, 'That task is not on this card')
          await asCard(ctx, w, d, runTool)(input.done ? 'tasks_complete' : 'tasks_update', { id: input.taskId, list: d.listId, ...(input.done ? {} : { status: 'needsAction' }) })
          return { data: { ...d, tasks: d.tasks.map((k) => (k.id === input.taskId ? { ...k, done: input.done } : k)) } }
        },
      },
    },
  },
}

// ---- builders: widget data from the raw API response a tool already fetched ----
const when = (ms: number, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(ms)
const clock = (iso: string, tz: string) => (/T/.test(iso) ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(Date.parse(iso)) : 'all day')
const plain = (s: string) => s.replace(/[<>]/g, '')

/** `Sam Lee <sam@x.com>` -> {name, email}. */
export function fromHeader(h: string): { name?: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(h)
  const name = m?.[1]?.trim()
  return m ? { ...(name ? { name } : {}), email: m[2]!.trim() } : { email: h.trim() }
}

type GMsg = { id?: string; threadId?: string; snippet?: string; labelIds?: string[]; internalDate?: string }
export function emailCard(m: GMsg, from: string, subject: string, tz: string): { data: EmailData; fallback: string } {
  const f = fromHeader(from)
  const data: EmailData = {
    id: String(m.id), threadId: String(m.threadId ?? m.id), from: f, subject: subject || '(no subject)', snippet: (m.snippet ?? '').slice(0, 200),
    date: Number(m.internalDate) || Date.now(), unread: !!m.labelIds?.includes('UNREAD'), url: `https://mail.google.com/mail/u/0/#all/${enc(String(m.threadId ?? m.id))}`,
  }
  return { data, fallback: plain(`Email from ${f.name ?? f.email}: "${data.subject}" (${when(data.date, tz)})`) }
}
const moreOf = (body: string): { more?: number } => (body.length > PREVIEW_MAX ? { more: body.length - PREVIEW_MAX } : {})
export const draftCard = (row: Draft): { data: DraftData; fallback: string } => ({
  data: { draftId: row.id, to: row.to, ...(row.cc?.length ? { cc: row.cc } : {}), ...(row.bcc?.length ? { bcc: row.bcc } : {}), subject: row.subject, body: row.body.slice(0, PREVIEW_MAX), ...moreOf(row.body), ...(row.threadId ? { threadId: row.threadId } : {}) },
  fallback: plain(`Draft to ${row.to.join(', ')}: "${row.subject}"`).slice(0, 500),
})

const WIDGET_SOFT_MAX = 15_000
const gridEvent = (e: GEv, color?: string, calendarId?: string): GridEvent => ({
  id: String(e.id), title: (e.summary ?? '(no title)').slice(0, 120), start: e.start?.dateTime ?? e.start?.date ?? '', end: e.end?.dateTime ?? e.end?.date ?? '', allDay: !e.start?.dateTime,
  ...((calendarId ?? e.calendarId) ? { calendarId: calendarId ?? e.calendarId } : {}), ...(e.calendarName ? { calendar: e.calendarName } : {}), ...(hex(color ?? e.color) ? { color: hex(color ?? e.color) } : {}), ...(e.location ? { location: e.location.slice(0, 80) } : {}), ...(safeUrl(e.htmlLink) ? { url: safeUrl(e.htmlLink) } : {}),
})
export function eventCard(e: GEv, calendarId: string, tz: string, grid?: { date: string; events: GEv[] }, color?: string): { data: EventData; fallback: string } {
  const me = e.attendees?.find((a) => a.self)
  const start = e.start?.dateTime ?? e.start?.date ?? ''
  const data: EventData = {
    id: String(e.id), calendarId, title: e.summary ?? '(no title)', start, end: e.end?.dateTime ?? e.end?.date ?? '', allDay: !e.start?.dateTime,
    ...(e.location ? { location: e.location.slice(0, 200) } : {}),
    attendees: (e.attendees ?? []).slice(0, 10).map((a) => ({ ...(a.displayName ? { name: a.displayName } : {}), email: a.email, status: a.responseStatus ?? 'needsAction' })),
    ...(me ? { myResponse: me.responseStatus ?? 'needsAction' } : {}), organizerIsMe: !!e.organizer?.self, ...(safeUrl(e.htmlLink) ? { url: safeUrl(e.htmlLink) } : {}),
    ...(hex(color) ? { color: hex(color) } : {}),
    ...(grid ? { grid: { date: grid.date, tz, events: grid.events.slice(0, 25).map((x) => gridEvent(x)) } } : {}),
  }
  while (data.grid && data.grid.events.length > 1 && JSON.stringify(data).length > WIDGET_SOFT_MAX) data.grid.events.pop()
  return { data, fallback: plain(`Event: ${data.title}, ${start.slice(0, 10)} ${clock(start, tz)}`) }
}
/** `days` (more than one) makes it a week card. Events are trimmed to fit a card (16 KB). */
export function agendaCard(items: GEv[], date: string, tz: string, o: { days?: string[]; color?: string; calendarId?: string } = {}): { data: any; fallback: string } {
  const events = items.slice(0, 40).map((e) => gridEvent(e, o.color, o.calendarId))
  const week = !!o.days && o.days.length > 1
  const data: Record<string, unknown> = { date, tz, events, ...(week ? { view: 'week', days: o.days } : {}), ...(o.calendarId ? { calendarId: o.calendarId } : {}) }
  while (events.length > 1 && JSON.stringify(data).length > WIDGET_SOFT_MAX) events.pop()
  return { data, fallback: plain(`${week ? `${o.days![0]} to ${o.days!.at(-1)}` : date}: ${events.length ? events.map((e) => `${week ? `${e.start.slice(5, 10)} ` : ''}${clock(e.start, tz)} ${e.title}`).join('; ') : 'nothing scheduled'}`).slice(0, 590) }
}
type GTask = { id?: string; title?: string; due?: string; status?: string }
export function tasksCard(items: GTask[], listId: string): { data: TasksData; fallback: string } {
  const tasks = items.slice(0, 30).map((k) => ({ id: String(k.id), title: (k.title ?? '').slice(0, 300), ...(k.due ? { due: k.due.slice(0, 10) } : {}), done: k.status === 'completed' }))
  return { data: { listId, title: 'Tasks', tasks }, fallback: plain(`Tasks: ${tasks.map((k) => `[${k.done ? 'x' : ' '}] ${k.title}`).join('; ') || 'none'}`).slice(0, 590) }
}
