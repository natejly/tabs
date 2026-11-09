import { log } from '../../log.js';
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { localMinutes, toMinutes } from '../../heartbeat.js'
import { clean } from '../../inbox.js'
import { calendars, rangeEvents, visible, type GEv } from '../google/calendar.js'
import { pickReadable } from '../google/accounts.js'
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
  morning: { enabled: true, time: '08:00', weekdaysOnly: false, notify: false, sections: { calendar: true, email: true, tasks: true, routines: true, inbox: true } },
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
    for (const a of safe(() => pickReadable(ctx, agentId, 'calendar'), [])) {
      try {
        const cals = visible(await calendars(ctx, a.id))
        for (const e of await rangeEvents(ctx, a.id, new Date(from).toISOString(), new Date(to).toISOString(), tz, cals)) {
          const ev = toEv(e, tz)
          if (ev) out.set(`${ev.title}|${ev.start}`, ev)
        }
      } catch (e) { log.error('briefings', `[briefings] calendar failed: ${e instanceof Error ? e.message : e}`) }
    }
    return [...out.values()].sort((x, y) => x.start - y.start)
  },
  async mail(ctx: Ctx, agentId: string): Promise<Mail | undefined> {
    const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
    const rows: { at: number; from: string; subject: string }[] = []
    let count = 0, any = false
    for (const a of safe(() => pickReadable(ctx, agentId, 'gmail'), [])) {
      try {
        const l = await g(ctx, GMAIL, { query: { q: 'is:unread in:inbox', maxResults: 5 } }, a.id)
        count += Number(l.resultSizeEstimate) || (l.messages?.length ?? 0)
        any = true
        for (const { id } of (l.messages ?? []) as { id: string }[]) {
          const m = await g(ctx, `${GMAIL}/${encodeURIComponent(id)}`, { query: { format: 'metadata' } }, a.id)
          const h = (n: string): string => (m.payload?.headers ?? []).find((x: { name: string }) => x.name.toLowerCase() === n)?.value ?? ''
          rows.push({ at: Number(m.internalDate) || 0, from: h('from').replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || h('from'), subject: h('subject') })
        }
      } catch (e) { log.error('briefings', `[briefings] gmail failed: ${e instanceof Error ? e.message : e}`) }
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
/** Files, memory and meeting notes from the `retrieval` slot; no provider ready means no related section. */
export const slotRetriever = (ctx: Ctx): Retriever => ({
  async search(q, { owners, k = 3 }) {
    return (await ctx.slots.get('retrieval').search(q, { owners: [...owners, 'owner'], k })).map((h) => ({ title: h.title, chunk: h.chunk, ref: h.ref, kind: h.kind }))
  },
})

// ---- text ----

const hm = (ms: number, tz: string): string => { const m = localMinutes(new Date(ms), tz); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
const dateOf = (ms: number, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
const nextDate = (d: string): string => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1)).toISOString().slice(0, 10)
const weekend = (ms: number, tz: string): boolean => /^S/.test(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(ms))
export interface MorningBits {
  events: { title: string; when: string; /** A timed event whose start has passed. */ started?: boolean }[]
  mail?: { count: number; recent: { from: string; subject: string }[] }
  waiting: number
}

/** One short morning text. Missing calendar or mail is left out. Nothing to say returns undefined. */
export function morningNote(b: MorningBits): string | undefined {
  const parts: string[] = []
  const ev = b.events.filter((e) => e.title)
  if (ev.length) {
    const bit = (e: { title: string; when: string }) => e.when === 'all day' ? `${e.title} (all day)` : e.when ? `${e.title} at ${e.when}` : e.title
    const next = ev.find((e) => !e.started)
    parts.push(ev.length <= 3 ? `Today: ${ev.map(bit).join(', ')}.` : ev[0]!.started && next ? `You have ${ev.length} things today, next up ${bit(next)}.` : `You have ${ev.length} things today, starting with ${bit(ev[0]!)}.`)
  }
  if (b.mail && b.mail.count > 0) {
    const n = b.mail.count
    const word = n === 1 ? 'email' : 'emails'
    const top = b.mail.recent.find((m) => m.from || m.subject)
    parts.push(top ? `You have ${n} unread ${word}${top.from ? `, including one from ${top.from}` : ''}${top.subject ? `: ${top.subject}` : ''}.` : `You have ${n} unread ${word}.`)
  }
  if (b.waiting > 0) parts.push(b.waiting === 1 ? 'One thing needs your attention.' : `${b.waiting} things need your attention.`)
  if (!parts.length) return undefined
  return `Good morning. ${parts.join(' ')}`
}

export interface Built { text: string; headline: string }

export async function buildMorning(ctx: Ctx, agent: Agent, cfg: Config, now: number): Promise<Built | undefined> {
  const tz = ctx.settings.timezone(), day = dateOf(now, tz), s = cfg.morning.sections
  const from = Date.parse(withZone(day, tz)), end = Date.parse(withZone(nextDate(day), tz))
  const evs = (s.calendar ? await sources.events(ctx, agent.id, from, end).catch(() => []) : []).filter((e) => !e.declined)
  const mail = s.email ? await sources.mail(ctx, agent.id).catch(() => undefined) : undefined
  const waiting = s.inbox ? ctx.inbox.list().filter((i) => i.actionable).length : 0
  const text = morningNote({
    events: evs.map((e) => ({ title: clean(e.title, 100), when: e.allDay ? 'all day' : hm(e.start, tz), started: !e.allDay && e.start <= now })),
    ...(mail?.count ? { mail: { count: mail.count, recent: mail.recent.map((m) => ({ from: clean(m.from, 40), subject: clean(m.subject, 80) })) } } : {}),
    waiting,
  })
  if (!text) return undefined
  const bits = [evs.length ? `${evs.length} event${evs.length === 1 ? '' : 's'}` : '', mail?.count ? `${mail.count} unread` : ''].filter(Boolean)
  return { text, headline: `Morning briefing${bits.length ? `: ${bits.join(', ')}` : ''}` }
}

export async function buildMeeting(ctx: Ctx, agent: Agent, cfg: Config, e: Ev, now: number, retriever: Retriever = slotRetriever(ctx)): Promise<Built> {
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

async function post(ctx: Ctx, agent: Agent, b: Built, why: string, notify: boolean, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return // Stop all landed while the digest was being built
  // plain: the text carries email subjects and event titles written by other people.
  ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'assistant_text', text: b.text, streaming: false, plain: true, proactive: { source: 'routine', why } })
  if (notify) await push(ctx, agent.id, { title: 'Boathouse', message: b.headline }).catch(() => undefined)
}

export interface State { fetchedAt: number; events: Ev[] }
const EVENT_TTL = 10 * 60_000, LOOKAHEAD = 2 * 3_600_000

export async function tick(ctx: Ctx, now: number, st: State, retriever?: Retriever, signal?: AbortSignal): Promise<void> {
  const cfg = getConfig(ctx)
  if ((!cfg.morning.enabled && !cfg.meetings.enabled) || ctx.settings.get().halted) return
  const agent = target(ctx, cfg), tz = ctx.settings.timezone()
  if (cfg.morning.enabled && !(cfg.morning.weekdaysOnly && weekend(now, tz))) {
    const m = localMinutes(new Date(now), tz), t = toMinutes(cfg.morning.time), day = dateOf(now, tz)
    if (m >= t && m < t + 60 && kvGet(ctx.db, 'briefings:morning:last') !== day) {
      kvSet(ctx.db, 'briefings:morning:last', day)
      const b = await buildMorning(ctx, agent, cfg, now)
      if (b) await post(ctx, agent, b, 'Morning briefing', cfg.morning.notify, signal)
    }
  }
  if (cfg.meetings.enabled) {
    if (now - st.fetchedAt >= EVENT_TTL) { st.events = await sources.events(ctx, agent.id, now, now + LOOKAHEAD); st.fetchedAt = now }
    for (const e of st.events) {
      const key = `briefings:meet:${e.id}:${e.start}`
      if (e.allDay || e.declined || e.start <= now || e.start - now > cfg.meetings.leadMinutes * 60_000 || kvGet(ctx.db, key)) continue
      kvSet(ctx.db, key, '1')
      await post(ctx, agent, await buildMeeting(ctx, agent, cfg, e, now, retriever), `Before ${clean(e.title, 80)}`, cfg.meetings.notify, signal)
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
