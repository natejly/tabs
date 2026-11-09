import { log } from '../../log.js'
import type { Agent, InboxAction, InboxPublish } from '@boathouse/protocol'
import { proactivityOf } from '../../agents.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { predicate } from '../../decisions.js'
import { inActiveHours } from '../../heartbeat.js'
import { clean } from '../../inbox.js'
import { errMsg } from '../../util.js'
import { pickReadable } from '../google/accounts.js'
import { calendars, rangeEvents, visible, type GEv } from '../google/calendar.js'
import { g } from '../google/client.js'
import { withZone } from '../google/time.js'
import { classify, isBulk, type Candidate, type Signal } from './rules.js'
import { expired, fingerprint, near, prioritize, shouldSurface, type Nudge } from './state.js'
import { CtxWeakSet } from '../../rawctx.js'

export interface Config { enabled: boolean; everyHours: number; idleCheckin: boolean }
export const DEFAULTS: Config = { enabled: true, everyHours: 3, idleCheckin: true }
export const HOURS = [1, 2, 3, 4, 6, 12]

const HOUR = 3_600_000
const IDLE_MS = 6 * HOUR
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const TASKS = 'https://tasks.googleapis.com/tasks/v1'
const safe = <T>(f: () => T, d: T): T => { try { return f() } catch { return d } }
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string): string => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''
const nameOf = (from: string): string => from.replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || from

export const nudges = (ctx: Ctx) => ctx.store<Nudge>('nudges')
const cfgStore = (ctx: Ctx) => ctx.store<Config & { id: string }>('proactive_config')
export const getConfig = (ctx: Ctx): Config => { const { id: _, ...c } = cfgStore(ctx).get('main') ?? { id: 'main', ...DEFAULTS }; return c }
export const setConfig = (ctx: Ctx, c: Config): void => void cfgStore(ctx).put({ id: 'main', ...c })

export const calSignal = (e: GEv, start: number, end: number): Signal => {
  const title = e.summary ?? '(no title)'
  return {
    source: 'calendar', key: `cal:${e.id ?? `${title}|${start}`}`, title, text: [title, e.location, e.description?.slice(0, 200)].filter(Boolean).join('. '), at: start, start, end,
    declined: !!e.attendees?.some((x) => x.self && x.responseStatus === 'declined'), ...(e.htmlLink ? { link: e.htmlLink } : {}), ...(e.recurringEventId ? { series: e.recurringEventId } : {}),
  }
}

/** Everything that reaches Google; tests replace these. A failing source is logged and skipped. Reads only. */
export const sources = {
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

export const overlapOn = (ctx: Ctx): boolean => ctx.settings.pluginSetting('proactive', 'calendarOverlap') !== false

/** Open conflict cards that no longer apply: the rule is off, or a pre-series per-occurrence row. Deleted, not handled, so nothing stays suppressed; the owner's dismissed/muted records survive. */
export function retireConflicts(ctx: Ctx): void {
  const off = !overlapOn(ctx), store = nudges(ctx)
  for (const n of store.list()) {
    if (n.status === 'open' && n.kind === 'conflict' && (off || (n.seriesFp == null && /_\d{8}T\d{6}Z/.test(n.id)))) { store.del(n.id); ctx.inbox.retract(n.id) }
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

export function actionsOf(n: Nudge): InboxAction[] {
  return [
    { id: 'remind', label: 'Remind me', style: 'primary' },
    ...(n.threadId ? [{ id: 'draft', label: 'Draft reply' }] : []),
    ...(n.link ? [{ id: 'open', label: 'Open', url: n.link }] : []),
    { id: 'done', label: 'Done' },
    { id: 'dismiss', label: 'Dismiss' },
    { id: 'mute', label: "Don't show again" },
  ]
}

export function rowOf(ctx: Ctx, n: Nudge): InboxPublish {
  const tz = ctx.settings.timezone()
  const when = n.deadline == null ? '' : ` · due ${new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(n.deadline)}`
  return { id: n.id, pluginId: 'proactive', agentId: n.agentId, kind: 'info', title: clean(n.title, 120), summary: clean(`${n.why}${when} · next: ${n.next}`, 300), actionable: true, href: `chat/${n.agentId}`, actions: actionsOf(n) }
}

const running = new CtxWeakSet()
const lastFail = new Map<string, string>()
const num = (ctx: Ctx, k: string): number => Number(kvGet(ctx.db, k)) || 0

/** One pass over the sources. Posts at most 5 new or bumped rows, and nothing when nothing is new. Returns how many. Never sends or books anything. */
export async function runSweep(ctx: Ctx, now = Date.now()): Promise<number> {
  const cfg = getConfig(ctx)
  const main = mainOf(ctx)
  if (!cfg.enabled || ctx.settings.get().halted || !main || running.has(ctx)) return 0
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
    retireConflicts(ctx)
    const cands = classify(signals, now, ctx.settings.timezone()).filter((c) => c.kind !== 'conflict' || overlapOn(ctx))
    for (const c of cands) { // an open series card follows its next occurrence; no retract, so read state stays
      const rec = c.seriesFp != null ? store.get(`nudge:${c.key}`) : undefined
      if (rec?.status !== 'open' || rec.deadline === c.deadline) continue
      const next = { ...rec, title: c.title, why: c.why, at: c.at, deadline: c.deadline, updatedAt: now }
      store.put(next)
      ctx.inbox.publish(rowOf(ctx, next))
    }
    const live = new Set(cands.map((c) => `nudge:${c.key}`)) // a running multi-day series occurrence keeps its card
    for (const rec of store.list()) {
      if (rec.status !== 'open' || !expired(rec, now) || (rec.seriesFp != null && live.has(rec.id))) continue
      if (rec.seriesFp != null) store.del(rec.id) // 'handled' would silence the series forever (stable fp); it can come back
      else store.put({ ...rec, status: 'handled', updatedAt: now })
      ctx.inbox.retract(rec.id)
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
    let posted = 0
    for (const c of prioritize(fresh)) {
      const rec = recOf(c, 'open')
      store.put(rec)
      ctx.inbox.retract(rec.id)
      ctx.inbox.publish(rowOf(ctx, rec))
      posted++
    }
    offerPatterns(ctx, main, now)
    return posted
  } finally { running.delete(ctx) }
}

/** Time for a sweep: every N hours inside active hours, or one check-in after the owner has been quiet. */
export function sweepDue(ctx: Ctx, now: number): boolean {
  const cfg = getConfig(ctx)
  const main = mainOf(ctx)
  if (!cfg.enabled || ctx.settings.get().halted || !main || running.has(ctx)) return false
  if (!inActiveHours(new Date(now), ctx.settings.timezone(), proactivityOf(main).activeHours)) return false
  const last = num(ctx, 'proactive:lastSweep'), owner = num(ctx, 'proactive:lastOwner')
  if (now - last >= cfg.everyHours * HOUR) return true
  return cfg.idleCheckin && owner > 0 && now - owner >= IDLE_MS && last < owner
}

// ---- pattern -> automation offers ----

interface Seen { text: string; agentId: string; days: string[] }
const KEEP_DAYS = 14

const dayOf = (ctx: Ctx, now: number): string => new Intl.DateTimeFormat('en-CA', { timeZone: ctx.settings.timezone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
const hashOf = (s: string): string => { let h = 5381; for (const ch of s) h = ((h * 33) ^ ch.codePointAt(0)!) >>> 0; return h.toString(36) }
const readSeen = (ctx: Ctx): Record<string, Seen> => { try { return JSON.parse(kvGet(ctx.db, 'proactive:msgs') ?? '{}') } catch { return {} } }

/** Owner messages kept 14 days (normalized, one entry per distinct day) so the sweep can see a slow repeat. */
export function recordOwnerMessage(ctx: Ctx, agentId: string, text: string, now = Date.now()): void {
  kvSet(ctx.db, 'proactive:lastOwner', String(now))
  const t = norm(text)
  if (t.split(' ').length < 3) return
  const seen = readSeen(ctx), day = dayOf(ctx, now), cutoff = dayOf(ctx, now - KEEP_DAYS * 24 * HOUR)
  const h = hashOf(t)
  const cur = seen[h] ?? { text: t, agentId, days: [] }
  if (!cur.days.includes(day)) cur.days.push(day)
  seen[h] = cur
  for (const [k, v] of Object.entries(seen)) { v.days = v.days.filter((d) => d >= cutoff); if (!v.days.length) delete seen[k] }
  kvSet(ctx.db, 'proactive:msgs', JSON.stringify(seen))
}

/** An exact repeat on 3+ different days becomes one routine offer; nothing is scheduled until the owner says yes. ponytail: exact text only. */
function offerPatterns(ctx: Ctx, main: Agent, now: number): void {
  const store = nudges(ctx)
  for (const [h, s] of Object.entries(readSeen(ctx))) {
    const id = `pattern:${h}`
    const agent = ctx.agents.get(s.agentId) ?? main
    if (s.days.length < 3 || store.get(id)) continue
    try {
      const name = s.text.slice(0, 80)
      ctx.suggestions.create(
        { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId },
        { quiet: false, tainted: false, sources: new Set(), source: 'user' },
        { kind: 'routine', name, prompt: s.text, cron: '0 9 * * *' },
        `You asked this on ${s.days.length} different days. Run it every morning? ${name}`.slice(0, 200),
      )
    } catch { /* duplicate or at the open limit */ }
    store.put({ id, agentId: agent.id, kind: 'pattern', source: 'app', title: s.text.slice(0, 80), why: 'Repeated ask', next: 'Offered a routine', at: now, fp: '', status: 'handled', near: false, firstSeenAt: now, surfacedAt: now, updatedAt: now })
  }
}
