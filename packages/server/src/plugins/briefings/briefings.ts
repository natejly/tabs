import { log } from '../../log.js';
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { localMinutes } from '../../heartbeat.js'
import { clean } from '../../inbox.js'
import { calendars, rangeEvents, visible, type GEv } from '../google/calendar.js'
import { pickReadable } from '../google/accounts.js'
import { g } from '../google/client.js'
import { withZone } from '../google/time.js'
import { push } from '../notify/push.js'

/** The morning brief is a routine now (brief.ts); what is left here is the card before each meeting. */
export interface Config {
  agentId: string | null
  meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean }
}
export const DEFAULTS: Config = {
  agentId: null,
  meetings: { enabled: false, leadMinutes: 10, notify: false, related: true },
}

export interface Ev { id: string; title: string; start: number; end?: number; allDay: boolean; declined: boolean; location?: string; link?: string; attendees: string[]; htmlLink?: string }
export interface Mail { count: number; recent: { from: string; subject: string; threadId?: string; link?: string }[] }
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
  /** Unread mail that Gmail itself marks important or starred, last 3 days: a short list, not an inbox dump. */
  async mail(ctx: Ctx, agentId: string): Promise<Mail | undefined> {
    const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
    const rows: { at: number; from: string; subject: string; threadId?: string; link?: string }[] = []
    let count = 0, any = false
    for (const a of safe(() => pickReadable(ctx, agentId, 'gmail'), [])) {
      try {
        const l = await g(ctx, GMAIL, { query: { q: 'is:unread in:inbox (is:important OR is:starred) newer_than:3d', maxResults: 8 } }, a.id)
        count += Number(l.resultSizeEstimate) || (l.messages?.length ?? 0)
        any = true
        for (const { id } of (l.messages ?? []) as { id: string }[]) {
          const m = await g(ctx, `${GMAIL}/${encodeURIComponent(id)}`, { query: { format: 'metadata' } }, a.id)
          const h = (n: string): string => (m.payload?.headers ?? []).find((x: { name: string }) => x.name.toLowerCase() === n)?.value ?? ''
          rows.push({ at: Number(m.internalDate) || 0, from: h('from').replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || h('from'), subject: h('subject'), ...(m.threadId ? { threadId: String(m.threadId), link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(a.email)}#inbox/${m.threadId}` } : {}) })
        }
      } catch (e) { log.error('briefings', `[briefings] gmail failed: ${e instanceof Error ? e.message : e}`) }
    }
    return any ? { count, recent: rows.sort((x, y) => y.at - x.at).slice(0, 6).map(({ at: _, ...r }) => r) } : undefined
  },
  /** Which Google sources this Bot can read; an empty list means that source is not connected. */
  connected(ctx: Ctx, agentId: string): { calendar: boolean; gmail: boolean } {
    return { calendar: safe(() => pickReadable(ctx, agentId, 'calendar'), []).length > 0, gmail: safe(() => pickReadable(ctx, agentId, 'gmail'), []).length > 0 }
  },
}

function toEv(e: GEv, tz: string): Ev | undefined {
  const s = e.start?.dateTime ?? e.start?.date
  if (!s) return undefined
  const allDay = !e.start?.dateTime
  const start = Date.parse(allDay ? withZone(s, tz) : s)
  if (Number.isNaN(start)) return undefined
  return {
    id: e.id ?? s, title: e.summary ?? '(no title)', start, allDay, ...(e.end?.dateTime && !Number.isNaN(Date.parse(e.end.dateTime)) ? { end: Date.parse(e.end.dateTime) } : {}), ...(e.htmlLink ? { htmlLink: e.htmlLink } : {}), declined: !!e.attendees?.some((x) => x.self && x.responseStatus === 'declined'),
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

export const hm = (ms: number, tz: string): string => { const m = localMinutes(new Date(ms), tz); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
export const dateOf = (ms: number, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
export const nextDate = (d: string): string => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1)).toISOString().slice(0, 10)

export interface Built { text: string; headline: string }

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

/** What the pre-routine config stored for the morning brief; read once by the seed. */
export interface OldMorning { enabled: boolean; time: string; weekdaysOnly: boolean; notify: boolean; sections: Record<'calendar' | 'email' | 'tasks' | 'routines' | 'inbox', boolean> }
const cfgStore = (ctx: Ctx) => ctx.store<Config & { id: string }>('briefings_config')
/** Old documents still carry `morning`; it is inert (the brief routine was seeded from it once, see brief.ts) and dropped on the next save. */
export const getConfig = (ctx: Ctx): Config => { const c = cfgStore(ctx).get('main'); return { agentId: c?.agentId ?? null, meetings: { ...DEFAULTS.meetings, ...c?.meetings } } }
export const rawConfig = (ctx: Ctx): (Partial<Config> & { morning?: OldMorning }) | undefined => cfgStore(ctx).get('main') as never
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
  if (!cfg.meetings.enabled || ctx.settings.get().halted) return
  const agent = target(ctx, cfg)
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

/** The meeting card text right now, or null when there is nothing to say. */
export async function preview(ctx: Ctx, now = Date.now()): Promise<string | null> {
  const cfg = getConfig(ctx), agent = target(ctx, cfg)
  const e = (await sources.events(ctx, agent.id, now, now + 24 * 3_600_000)).find((x) => !x.allDay && !x.declined && x.start > now)
  return e ? (await buildMeeting(ctx, agent, cfg, e, now)).text : null
}
