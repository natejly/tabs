import { log } from '../../log.js'
import type { Agent } from '@boathouse/protocol'
import { proactivityOf } from '../../agents.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { predicate } from '../../decisions.js'
import { inActiveHours } from '../../heartbeat.js'
import { errMsg } from '../../util.js'
import { pickReadable } from '../google/accounts.js'
import { calendars, rangeEvents, visible, type GEv } from '../google/calendar.js'
import { g } from '../google/client.js'
import { withZone } from '../google/time.js'
import { classify, isBulk, type Candidate, type Signal } from './rules.js'
import { postCheckin } from './checkin.js'
import { expired, fingerprint, near, nudges, prioritize, shouldSurface, type Nudge } from './state.js'
import { CtxWeakSet } from '../../rawctx.js'

export interface Config { enabled: boolean; everyHours: number; idleCheckin: boolean }
/** Off until the owner turns it on: reading mail, calendar and tasks on a timer is theirs to opt into. An owner who saved a choice keeps it. */
export const DEFAULTS: Config = { enabled: false, everyHours: 3, idleCheckin: false }
export const HOURS = [1, 2, 3, 4, 6, 12]

const HOUR = 3_600_000
const IDLE_MS = 6 * HOUR
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const TASKS = 'https://tasks.googleapis.com/tasks/v1'
const safe = <T>(f: () => T, d: T): T => { try { return f() } catch { return d } }
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string): string => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''
const nameOf = (from: string): string => from.replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || from

export { nudges }
const cfgStore = (ctx: Ctx) => ctx.store<Config & { id: string }>('proactive_config')
export const getConfig = (ctx: Ctx): Config => { const { id: _, ...c } = cfgStore(ctx).get('main') ?? { id: 'main' }; return { ...DEFAULTS, ...c } }
export const setConfig = (ctx: Ctx, c: Config): void => void cfgStore(ctx).put({ id: 'main', ...c })

export const calSignal = (e: GEv, start: number, end: number): Signal => {
  const title = e.summary ?? '(no title)'
  return {
    source: 'calendar', key: `cal:${e.id ?? `${title}|${start}`}`, title, text: [title, e.location, e.description?.slice(0, 200)].filter(Boolean).join('. '), at: start, start, end,
    declined: !!e.attendees?.some((x) => x.self && x.responseStatus === 'declined'), ...(e.htmlLink ? { link: e.htmlLink } : {}),
  }
}

/** Everything that reaches Google; tests replace these. A failing source is logged and skipped. Reads only. */
export const sources = {
  /** Is there any account to read? With none, a sweep has nothing to do and must not wake. */
  readable(ctx: Ctx, agentId: string): boolean { return safe(() => pickReadable(ctx, agentId, 'gmail').length + pickReadable(ctx, agentId, 'calendar').length > 0, false) },
  /** Last 14 days of inbox threads, newest message of each. */
  async gmail(ctx: Ctx, agentId: string, _now: number): Promise<Signal[]> {
    const out: Signal[] = []
    for (const a of safe(() => pickReadable(ctx, agentId, 'gmail'), [])) {
      const l = await g(ctx, `${GMAIL}/threads`, { query: { q: 'in:inbox newer_than:14d', maxResults: 25 } }, a.id)
      for (const { id } of (l.threads ?? []) as { id: string }[]) {
        const t = await g(ctx, `${GMAIL}/threads/${encodeURIComponent(id)}`, { query: { format: 'metadata' } }, a.id)
        const last = (t.messages ?? []).at(-1)
        if (!last) continue
        const from = hdr(last, 'from')
        const subject = hdr(last, 'subject') || '(no subject)'
        out.push({
          source: 'gmail', key: `gmail:${a.id}:${id}`, title: subject, text: String(last.snippet ?? t.snippet ?? ''), from: nameOf(from), at: Number(last.internalDate) || 0, threadId: id, account: a.email,
          link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(a.email)}#inbox/${id}`,
          lastFromMe: (last.labelIds ?? []).includes('SENT') || from.toLowerCase().includes(a.email.toLowerCase()),
          bulk: isBulk(from) || !!hdr(last, 'list-unsubscribe'),
        })
      }
    }
    return out
  },
  /** Timed events, next 7 days. */
  async calendar(ctx: Ctx, agentId: string, now: number): Promise<Signal[]> {
    const tz = ctx.settings.timezone()
    const out = new Map<string, Signal>()
    for (const a of safe(() => pickReadable(ctx, agentId, 'calendar'), [])) {
      const cals = visible(await calendars(ctx, a.id))
      for (const e of await rangeEvents(ctx, a.id, new Date(now).toISOString(), new Date(now + 7 * 24 * HOUR).toISOString(), tz, cals)) {
        const s = e.start?.dateTime, f = e.end?.dateTime
        if (!s || !f) continue
        const start = Date.parse(s), end = Date.parse(f)
        const title = e.summary ?? '(no title)'
        if (Number.isNaN(start) || Number.isNaN(end)) continue
        out.set(`${title}|${start}`, calSignal(e, start, end))
      }
    }
    return [...out.values()]
  },
  /** Open tasks due within 3 days. ponytail: the default list only; walk tasklists if people use several. */
  async gtasks(ctx: Ctx, agentId: string, now: number): Promise<Signal[]> {
    const tz = ctx.settings.timezone()
    const out: Signal[] = []
    for (const a of safe(() => pickReadable(ctx, agentId, 'calendar'), [])) {
      const r = await g(ctx, `${TASKS}/lists/@default/tasks`, { query: { showCompleted: false, dueMax: new Date(now + 3 * 24 * HOUR).toISOString() } }, a.id)
      for (const t of (r.items ?? []) as { id: string; title?: string; due?: string; notes?: string; webViewLink?: string; updated?: string }[]) {
        if (!t.due) continue
        const day = t.due.slice(0, 10)
        const due = Date.parse(withZone(`${day}T23:59`, tz))
        out.push({ source: 'gtasks', key: `gtask:${a.id}:${t.id}`, title: t.title || '(untitled task)', text: t.notes ?? '', at: Date.parse(t.updated ?? '') || now, due: Number.isNaN(due) ? now : due, account: a.email, ...(t.webViewLink ? { link: t.webViewLink } : {}) })
      }
    }
    return out
  },
}

/** One-time startup cleanup: the calendar-overlap check was removed, so drop any stored 'conflict' cards and retract their Inbox rows. */
export function dropConflicts(ctx: Ctx): void {
  const store = nudges(ctx)
  for (const n of store.list()) {
    if ((n.kind as string) !== 'conflict') continue
    store.del(n.id)
    if (n.status === 'open') ctx.inbox.retract(n.id)
  }
}

const mainOf = (ctx: Ctx): Agent | undefined => ctx.agents.list().find((a) => a.isMain)

/** The cheap yes/no on rule hits only. No model (no key, timeout) keeps the rule verdict. */
async function gate(ctx: Ctx, c: Candidate): Promise<boolean> {
  try {
    const p = await predicate(ctx, `${c.title}\n${c.why}`, 'Is someone waiting on the owner, or is there a real cutoff the owner could miss?', { source: 'proactive', timeoutMs: 3000 })
    return p == null || p >= 0.3
  } catch { return true }
}

const running = new CtxWeakSet()
const lastFail = new Map<string, string>()
const num = (ctx: Ctx, k: string): number => Number(kvGet(ctx.db, k)) || 0

/** One pass over the sources. Messages the owner once about at most 5 new or changed findings, and says nothing when nothing is new. Returns how many findings. Never sends or books anything. */
export async function runSweep(ctx: Ctx, now = Date.now()): Promise<number> {
  const cfg = getConfig(ctx)
  const main = mainOf(ctx)
  if (!cfg.enabled || ctx.settings.get().halted || !main || running.has(ctx) || !sources.readable(ctx, main.id)) return 0
  running.add(ctx)
  try {
    kvSet(ctx.db, 'proactive:lastSweep', String(now))
    const signals: Signal[] = []
    for (const name of ['gmail', 'calendar', 'gtasks'] as const) {
      try { signals.push(...(await sources[name](ctx, main.id, now))); lastFail.delete(name) } catch (e) {
        const m = errMsg(e)
        if (lastFail.get(name) !== m) log.error('proactive', `[proactive] ${name} failed: ${m}`) // the same failure (e.g. a service set to Off) logs once until the source succeeds
        lastFail.set(name, m)
      }
    }
    const store = nudges(ctx)
    const cands = classify(signals, now, ctx.settings.timezone())
    for (const rec of store.list()) {
      if (rec.status !== 'open' || !expired(rec, now)) continue
      store.put({ ...rec, status: 'handled', updatedAt: now })
    }
    const recOf = (c: Candidate, status: Nudge['status']): Nudge => {
      const { key, ...rest } = c
      const prev = store.get(`nudge:${key}`)
      return { ...rest, id: `nudge:${key}`, agentId: main.id, fp: fingerprint(c), status, near: near(c.deadline, now), firstSeenAt: prev?.firstSeenAt ?? now, surfacedAt: now, updatedAt: now }
    }
    const fresh: Candidate[] = []
    for (const c of cands) {
      if (shouldSurface(store.get(`nudge:${c.key}`), c, now) !== 'surface') continue
      if (await gate(ctx, c)) fresh.push(c)
      else store.put(recOf(c, 'handled')) // the model said no: not again until it changes
    }
    const recs = prioritize(fresh).map((c) => recOf(c, 'open'))
    postCheckin(ctx, main, recs, now) // one message, however many findings
    return recs.length
  } finally { running.delete(ctx) }
}

/** Time for a sweep: every N hours inside active hours, or one check-in after the owner has been quiet. */
export function sweepDue(ctx: Ctx, now: number): boolean {
  const cfg = getConfig(ctx)
  const main = mainOf(ctx)
  if (!cfg.enabled || ctx.settings.get().halted || !main || running.has(ctx) || !sources.readable(ctx, main.id)) return false
  if (!inActiveHours(new Date(now), ctx.settings.timezone(), proactivityOf(main).activeHours)) return false
  const last = num(ctx, 'proactive:lastSweep'), owner = num(ctx, 'proactive:lastOwner')
  if (now - last >= cfg.everyHours * HOUR) return true
  return cfg.idleCheckin && owner > 0 && now - owner >= IDLE_MS && last < owner
}

/** The owner just wrote: the idle check-in measures quiet from here. */
export function recordOwnerMessage(ctx: Ctx, now = Date.now()): void {
  kvSet(ctx.db, 'proactive:lastOwner', String(now))
}

/**
 * One-time cleanup of the retired repeated-ask routine offer: drop its kv log and dismiss its still-open cards.
 * Cards are found through the `pattern:*` records it left (title = the card's routine name); only an open 'routine'
 * card of that Bot with that name at the fixed '0 9 * * *' cron and the offer's own reason text qualifies. Idempotent.
 */
export function dropRepeatOffers(ctx: Ctx): void {
  const store = nudges(ctx)
  ctx.db.prepare('DELETE FROM settings WHERE key=?').run('proactive:msgs')
  for (const rec of store.list().filter((r) => r.id.startsWith('pattern:'))) {
    for (const s of ctx.suggestions.list(rec.agentId, 'open')) {
      if (s.payload.kind !== 'routine' || s.payload.cron !== '0 9 * * *' || s.payload.name !== rec.title || !s.reason.startsWith('You asked this on ')) continue
      try { ctx.suggestions.dismiss(s.id) } catch (e) { log.error('proactive', `[proactive] drop repeat offer: ${errMsg(e)}`) }
    }
    store.del(rec.id)
  }
}

const CARDS_DONE = 'proactive:checkins-as-messages'
/**
 * Once: check-ins used to be Inbox cards with buttons. Their cards are closed by the Inbox reconcile (`inbox.reconcile` returns nothing).
 * Open ones go out as a single Bot message when check-ins are on; with check-ins off they stay in the store, silent. The flag makes this
 * run once, so a later restart never posts again. Muted and dismissed records are untouched.
 */
export function cardsToMessage(ctx: Ctx, now = Date.now()): void {
  if (kvGet(ctx.db, CARDS_DONE)) return
  const main = mainOf(ctx)
  const old = nudges(ctx).list().filter((n) => n.status === 'open' && n.posted == null)
  if (old.length && !main) return // no Bot to post to yet: try again next boot
  if (old.length && getConfig(ctx).enabled) {
    if (ctx.settings.get().halted) return // stopped: say it when running again
    postCheckin(ctx, main!, prioritize(old, 8), now)
  }
  kvSet(ctx.db, CARDS_DONE, '1')
}
