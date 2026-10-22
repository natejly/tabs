import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { localMinutes, toMinutes } from '../../heartbeat.js'
import { clean } from '../../inbox.js'
import { rank } from '../../toolsearch.js'
import { collect } from '../core/ctxindex.js'
import { calendars, rangeEvents, visible, type GEv } from '../google/calendar.js'
import { pickAll } from '../google/accounts.js'
import { g } from '../google/client.js'
import { withZone } from '../google/time.js'
import { push } from '../notify/push.js'

export interface Config {
  agentId: string | null
  morning: { enabled: boolean; time: string; weekdaysOnly: boolean; notify: boolean; sections: { calendar: boolean; email: boolean; tasks: boolean; routines: boolean; inbox: boolean } }
  meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean }
}
export const DEFAULTS: Config = {
  agentId: null,
  morning: { enabled: false, time: '07:30', weekdaysOnly: false, notify: false, sections: { calendar: true, email: true, tasks: true, routines: true, inbox: true } },
  meetings: { enabled: false, leadMinutes: 10, notify: false, related: true },
}

export interface Ev { id: string; title: string; start: number; allDay: boolean; declined: boolean; location?: string; link?: string; attendees: string[] }
export interface Mail { count: number; recent: { from: string; subject: string }[] }
const safe = <T>(f: () => T, d: T): T => { try { return f() } catch { return d } }

/** Everything that reaches Google; tests replace these. A failing account is logged and skipped. */
export const sources = {
  async events(ctx: Ctx, agentId: string, from: number, to: number): Promise<Ev[]> {
    const tz = ctx.settings.timezone()
    const out = new Map<string, Ev>()
    for (const a of safe(() => pickAll(ctx, agentId), [])) {
      try {
        const cals = visible(await calendars(ctx, a.id))
        for (const e of await rangeEvents(ctx, a.id, new Date(from).toISOString(), new Date(to).toISOString(), tz, cals)) {
          const ev = toEv(e, tz)
          if (ev) out.set(`${ev.title}|${ev.start}`, ev)
        }
      } catch (e) { console.error(`[briefings] calendar failed: ${e instanceof Error ? e.message : e}`) }
    }
    return [...out.values()].sort((x, y) => x.start - y.start)
  },
  async mail(ctx: Ctx, agentId: string): Promise<Mail | undefined> {
    const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
    const rows: { at: number; from: string; subject: string }[] = []
    let count = 0, any = false
    for (const a of safe(() => pickAll(ctx, agentId), [])) {
      try {
        const l = await g(ctx, GMAIL, { query: { q: 'is:unread in:inbox', maxResults: 5 } }, a.id)
        count += Number(l.resultSizeEstimate) || (l.messages?.length ?? 0)
        any = true
        for (const { id } of (l.messages ?? []) as { id: string }[]) {
          const m = await g(ctx, `${GMAIL}/${encodeURIComponent(id)}`, { query: { format: 'metadata' } }, a.id)
          const h = (n: string): string => (m.payload?.headers ?? []).find((x: { name: string }) => x.name.toLowerCase() === n)?.value ?? ''
          rows.push({ at: Number(m.internalDate) || 0, from: h('from').replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || h('from'), subject: h('subject') })
        }
      } catch (e) { console.error(`[briefings] gmail failed: ${e instanceof Error ? e.message : e}`) }
    }
    return any ? { count, recent: rows.sort((x, y) => y.at - x.at).slice(0, 5).map(({ from, subject }) => ({ from, subject })) } : undefined
  },
}

function toEv(e: GEv, tz: string): Ev | undefined {
  const s = e.start?.dateTime ?? e.start?.date
  if (!s) return undefined
  const allDay = !e.start?.dateTime
  const start = Date.parse(allDay ? withZone(s, tz) : s)
  if (Number.isNaN(start)) return undefined
  return {
    id: e.id ?? s, title: e.summary ?? '(no title)', start, allDay, declined: !!e.attendees?.some((x) => x.self && x.responseStatus === 'declined'),
    ...(e.location ? { location: e.location } : {}), ...(e.hangoutLink ? { link: e.hangoutLink } : {}),
    attendees: (e.attendees ?? []).filter((x) => !x.self).map((x) => x.displayName || x.email),
  }
}

// ---- retrieval ----

export interface Retriever { search(q: string, o: { owners: string[]; k?: number }): Promise<{ title: string; chunk: string; ref: string; kind: string }[]> }
// ponytail: keyword BM25 over the context index; swap for the `retrieval` slot provider (hybrid-rag `Retrieval.search`) once it merges.
export const keywordRetriever = (ctx: Ctx): Retriever => ({
  async search(q, { owners, k = 3 }) {
    const agent = ctx.agents.get(owners[0] ?? '')
    if (!agent) return []
    const docs = collect(ctx, agent).filter((i) => !i.untrusted).map((item) => ({ name: item.title, description: item.text, item }))
    const ws = [...new Set(q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2))]
    return rank(docs, q, k).map((d) => {
      const i = (d as (typeof docs)[number]).item
      const low = i.text.toLowerCase()
      const at = Math.min(i.text.length, ...ws.map((w) => low.indexOf(w)).filter((x) => x >= 0))
      return { title: i.title, chunk: clean(i.text.slice(Math.max(0, at - 60), at + 140), 200), ref: `${i.kind}:${i.id}`, kind: i.kind }
    })
  },
})

// ---- text ----

const hm = (ms: number, tz: string): string => { const m = localMinutes(new Date(ms), tz); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
const dateOf = (ms: number, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
const nextDate = (d: string): string => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1)).toISOString().slice(0, 10)
const weekend = (ms: number, tz: string): boolean => /^S/.test(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(ms))
const section = (title: string, lines: string[]): string[] => (lines.length ? [title, ...lines.map((l) => `- ${l}`), ''] : [])

export interface Built { text: string; headline: string }

export async function buildMorning(ctx: Ctx, agent: Agent, cfg: Config, now: number): Promise<Built | undefined> {
  const tz = ctx.settings.timezone(), day = dateOf(now, tz), s = cfg.morning.sections
  const from = Date.parse(withZone(day, tz)), end = Date.parse(withZone(nextDate(day), tz))
  const evs = (s.calendar ? await sources.events(ctx, agent.id, from, end).catch(() => []) : []).filter((e) => !e.declined)
  const mail = s.email ? await sources.mail(ctx, agent.id).catch(() => undefined) : undefined
  const waiting = s.inbox ? ctx.inbox.list().filter((i) => i.actionable).length : 0
  const tasks = s.tasks ? ctx.tasks.list(agent.id).filter((t) => t.status === 'running') : []
  const routines = s.routines ? ctx.scheduler.list(agent.id).filter((r) => !r.paused && r.nextRunAt != null && r.nextRunAt < end).sort((a, b) => a.nextRunAt! - b.nextRunAt!) : []
  const lines = [
    ...section('Calendar', evs.map((e) => `${e.allDay ? 'All day' : hm(e.start, tz)}  ${clean(e.title, 100)}${e.location ? ` (${clean(e.location, 60)})` : ''}`)),
    ...section('Inbox', [
      ...(mail?.count ? [`${mail.count} unread email${mail.count === 1 ? '' : 's'}`, ...mail.recent.map((m) => `${clean(m.from, 40)}: ${clean(m.subject, 80)}`)] : []),
      ...(waiting ? [`${waiting} item${waiting === 1 ? '' : 's'} waiting on you`] : []),
    ]),
    ...section('Running tasks', tasks.slice(0, 5).map((t) => clean(t.title, 100))),
    ...section('Routines today', routines.slice(0, 8).map((r) => `${hm(r.nextRunAt!, tz)}  ${clean(r.name, 100)}`)),
  ]
  if (!lines.length) return undefined
  const bits = [evs.length ? `${evs.length} event${evs.length === 1 ? '' : 's'}` : '', mail?.count ? `${mail.count} unread` : ''].filter(Boolean)
  return { text: ['Good morning. Here is your day.', '', ...lines].join('\n').trimEnd(), headline: `Morning briefing${bits.length ? `: ${bits.join(', ')}` : ''}` }
}

export async function buildMeeting(ctx: Ctx, agent: Agent, cfg: Config, e: Ev, now: number, retriever: Retriever = keywordRetriever(ctx)): Promise<Built> {
  const tz = ctx.settings.timezone()
  const lines = [`${hm(e.start, tz)}  ${clean(e.title, 100)}`]
  if (e.location) lines.push(`Where: ${clean(e.location, 100)}`)
  if (e.link) lines.push(`Meet: ${clean(e.link, 200)}`)
  if (e.attendees.length) lines.push(`With: ${e.attendees.slice(0, 8).map((a) => clean(a, 60)).join(', ')}${e.attendees.length > 8 ? ` and ${e.attendees.length - 8} more` : ''}`)
  const rel = cfg.meetings.related ? await retriever.search([e.title, ...e.attendees].join(' '), { owners: [agent.id], k: 3 }).catch(() => []) : []
  if (rel.length) lines.push('', 'Related', ...rel.map((r) => `- ${clean(r.title, 80)}: ${clean(r.chunk, 200)}`))
  return { text: ['Coming up', '', ...lines].join('\n'), headline: `In ${Math.max(1, Math.round((e.start - now) / 60_000))} min: ${clean(e.title, 80)}` }
}

// ---- config + tick ----

const cfgStore = (ctx: Ctx) => ctx.store<Config & { id: string }>('briefings_config')
export const getConfig = (ctx: Ctx): Config => { const { id: _, ...c } = cfgStore(ctx).get('main') ?? { id: 'main', ...DEFAULTS }; return c }
export const setConfig = (ctx: Ctx, c: Config): void => void cfgStore(ctx).put({ id: 'main', ...c })

const target = (ctx: Ctx, cfg: Config): Agent => { const a = cfg.agentId ? ctx.agents.get(cfg.agentId) : undefined; return a?.kind === 'bot' ? a : ctx.agents.ensureMain() }

async function post(ctx: Ctx, agent: Agent, b: Built, why: string, notify: boolean): Promise<void> {
  // plain: the text carries email subjects and event titles written by other people.
  ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'assistant_text', text: b.text, streaming: false, plain: true, proactive: { source: 'routine', why } })
  if (notify) await push(ctx, agent.id, { title: 'Boathouse', message: b.headline }).catch(() => undefined)
}

export interface State { fetchedAt: number; events: Ev[] }
const EVENT_TTL = 10 * 60_000, LOOKAHEAD = 2 * 3_600_000

export async function tick(ctx: Ctx, now: number, st: State, retriever?: Retriever): Promise<void> {
  const cfg = getConfig(ctx)
  if ((!cfg.morning.enabled && !cfg.meetings.enabled) || ctx.settings.get().halted) return
  const agent = target(ctx, cfg), tz = ctx.settings.timezone()
  if (cfg.morning.enabled && !(cfg.morning.weekdaysOnly && weekend(now, tz))) {
    const m = localMinutes(new Date(now), tz), t = toMinutes(cfg.morning.time), day = dateOf(now, tz)
    if (m >= t && m < t + 60 && kvGet(ctx.db, 'briefings:morning:last') !== day) {
      kvSet(ctx.db, 'briefings:morning:last', day)
      const b = await buildMorning(ctx, agent, cfg, now)
      if (b) await post(ctx, agent, b, 'Morning briefing', cfg.morning.notify)
    }
  }
  if (cfg.meetings.enabled) {
    if (now - st.fetchedAt >= EVENT_TTL) { st.events = await sources.events(ctx, agent.id, now, now + LOOKAHEAD); st.fetchedAt = now }
    for (const e of st.events) {
      const key = `briefings:meet:${e.id}:${e.start}`
      if (e.allDay || e.declined || e.start <= now || e.start - now > cfg.meetings.leadMinutes * 60_000 || kvGet(ctx.db, key)) continue
      kvSet(ctx.db, key, '1')
      await post(ctx, agent, await buildMeeting(ctx, agent, cfg, e, now, retriever), `Before ${clean(e.title, 80)}`, cfg.meetings.notify)
    }
  }
}

/** The text a briefing would post right now, or null when there is nothing to say. */
export async function preview(ctx: Ctx, kind: 'morning' | 'meeting', now = Date.now()): Promise<string | null> {
  const cfg = getConfig(ctx), agent = target(ctx, cfg)
  if (kind === 'morning') return (await buildMorning(ctx, agent, cfg, now))?.text ?? null
  const e = (await sources.events(ctx, agent.id, now, now + 24 * 3_600_000)).find((x) => !x.allDay && !x.declined && x.start > now)
  return e ? (await buildMeeting(ctx, agent, cfg, e, now)).text : null
}
