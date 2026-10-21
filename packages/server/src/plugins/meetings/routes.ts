import type { Meeting, UpcomingMeeting } from '@grokbot/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg, uid } from '../../util.js'
import { account, creds, g } from '../google/client.js'
import { mergeSegments } from './merge.js'
import { captureSetup, getTranscriber } from './slots.js'
import { env, meetings, pub, segments, segsOf, syncCard, type Rec } from './store.js'
import { summarize } from './summarize.js'

const MAX_CHUNK = 5 * 1024 * 1024
const TOO_BIG = 'Audio chunk is too large; max 5 MB'
export const NO_KEY = 'Add an OpenAI key to record meetings'
const inflight = new Map<string, Set<Promise<unknown>>>()
const jobs = new Map<string, Promise<void>>()
const hits = new Map<string, number[]>()
/** The running summary job of a meeting, for tests. */
export const jobOf = (id: string): Promise<void> | undefined => jobs.get(id)

/** Wait (up to env.endWaitMs) for chunks being transcribed, then summarize. Runs in the background; never rejects. */
export function finish(ctx: Ctx, id: string, wait = true): Promise<void> {
  const job = (async () => {
    const pending = wait ? [...(inflight.get(id) ?? [])] : []
    if (pending.length) {
      let t: NodeJS.Timeout
      await Promise.race([Promise.allSettled(pending), new Promise((r) => (t = setTimeout(r, env.endWaitMs)))]).finally(() => clearTimeout(t))
    }
    await summarize(ctx, id)
  })().catch((e) => console.error('[meetings] summary job failed:', errMsg(e))).finally(() => jobs.delete(id))
  jobs.set(id, job)
  return job
}

const get = (ctx: Ctx, id: string): Rec => meetings(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such meeting') })()
const sec = (v: string | undefined) => (v !== undefined && /^\d{1,9}$/.test(v) ? Number(v) : undefined)

type Ev = { id?: string; summary?: string; status?: string; start?: { dateTime?: string }; hangoutLink?: string; location?: string; description?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }; attendees?: { email: string; self?: boolean; responseStatus?: string }[] }
const VIDEO = /https?:\/\/[^\s"<>]*(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com)[^\s"<>]*/i
/** Calendar events starting in [now, now+10 min] that have another attendee or a video link. */
export function pickUpcoming(items: Ev[], now: number): UpcomingMeeting[] {
  return items.flatMap((e): UpcomingMeeting[] => {
    const at = e.start?.dateTime ? Date.parse(e.start.dateTime) : NaN
    if (!e.id || !(at >= now && at <= now + 600_000) || e.status === 'cancelled') return []
    const others = (e.attendees ?? []).filter((a) => !a.self && a.responseStatus !== 'declined').map((a) => a.email)
    const link = e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ?? VIDEO.exec(`${e.location ?? ''} ${e.description ?? ''}`)?.[0]
    if (!others.length && !link) return []
    return [{ id: e.id, title: e.summary || 'Meeting', startsAt: at, attendees: others, ...(link ? { link } : {}) }]
  }).sort((a, b) => a.startsAt - b.startsAt)
}

async function upcoming(ctx: Ctx): Promise<UpcomingMeeting[]> {
  const a = account(ctx)
  if (!creds() || !a || a.invalid) return []
  const now = env.now()
  try {
    const r = await g(ctx, 'https://www.googleapis.com/calendar/v3/calendars/primary/events', { query: { timeMin: new Date(now).toISOString(), timeMax: new Date(now + 600_000).toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 10 } })
    return pickUpcoming((r.items ?? []) as Ev[], now)
  } catch {
    return []
  }
}

export function meetingRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/meetings/upcoming', async (c) => c.json(await upcoming(ctx)))
  app.get('/api/meetings/setup', (c) => {
    const t = getTranscriber(ctx)
    return c.json({ transcriber: t ? { ready: true } : { ready: false, hint: NO_KEY }, ...captureSetup(c.req.query('client') || undefined) })
  })

  app.post('/api/meetings', async (c) => {
    const b = z.object({ agentId: z.string().optional(), title: z.string().max(200).optional(), calendarEventId: z.string().max(300).optional(), attendees: z.array(z.string().max(320)).max(100).optional(), system: z.enum(['sck', 'loopback', 'pipewire', 'device', 'mic', 'none']).default('none') }).parse(await c.req.json().catch(() => ({})))
    const agent = b.agentId ? ctx.agents.get(b.agentId) : ctx.agents.ensureMain()
    if (!agent) throw new HttpError(404, 'No such Bot')
    if (!getTranscriber(ctx)) throw new HttpError(400, NO_KEY)
    if (meetings(ctx).list().some((m) => m.state === 'recording')) throw new HttpError(409, 'A meeting is already being recorded')
    const m: Rec = {
      id: uid(), agentId: agent.id, title: b.title?.trim() || 'Meeting', state: 'recording', startedAt: env.now(), notes: '', tracks: { me: true, them: b.system === 'mic' ? 'none' : b.system },
      ...(b.calendarEventId ? { calendarEventId: b.calendarEventId } : {}), ...(b.attendees?.length ? { attendees: b.attendees } : {}),
    }
    meetings(ctx).put(m)
    syncCard(ctx, m)
    return c.json(pub(m))
  })

  app.get('/api/meetings', (c) => c.json(meetings(ctx).list().map(pub).sort((a: Meeting, b: Meeting) => b.startedAt - a.startedAt)))
  app.get('/api/meetings/:id', (c) => c.json(pub(get(ctx, c.req.param('id')))))
  app.delete('/api/meetings/:id', (c) => {
    const m = get(ctx, c.req.param('id'))
    for (const s of segsOf(ctx, m.id)) segments(ctx).del(s.id)
    meetings(ctx).del(m.id)
    return c.json({ ok: true })
  })

  app.put('/api/meetings/:id/notes', async (c) => {
    const m = get(ctx, c.req.param('id'))
    const { text } = z.object({ text: z.string() }).parse(await c.req.json().catch(() => ({})))
    if (Buffer.byteLength(text) > 200_000) return c.json({ error: 'Notes are too long; max 200 KB' }, 413)
    return c.json(pub(meetings(ctx).put({ ...m, notes: text })))
  })

  app.post('/api/meetings/:id/chunks', async (c) => {
    // Not Hono's bodyLimit middleware: plugin routes may declare a path only once.
    if (Number(c.req.header('content-length') ?? 0) > MAX_CHUNK) return c.json({ error: TOO_BIG }, 413)
    const m = get(ctx, c.req.param('id'))
    if (m.state !== 'recording' && m.state !== 'processing') throw new HttpError(409, 'This meeting is not recording')
    const type = (c.req.header('content-type') ?? '').toLowerCase()
    if (!type.startsWith('audio/') && !type.startsWith('video/webm')) return c.json({ error: 'Send the audio as audio/webm' }, 415)
    const now = env.now()
    const recent = (hits.get(m.id) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= 60) return c.json({ error: 'Too many audio chunks; slow down' }, 429)
    hits.set(m.id, [...recent, now])
    const track = c.req.query('track'), seq = sec(c.req.query('seq')), t0 = sec(c.req.query('t0'))
    if ((track !== 'me' && track !== 'them') || seq === undefined || t0 === undefined) throw new HttpError(400, 'track (me|them), seq and t0 are required')
    const t = getTranscriber(ctx)
    if (!t) return c.json({ error: 'provider', message: NO_KEY }, 502)
    const bytes = Buffer.from(await c.req.arrayBuffer())
    if (bytes.length > MAX_CHUNK) return c.json({ error: TOO_BIG }, 413)
    const tail = segsOf(ctx, m.id).filter((s) => s.track === track && s.seq < seq).sort((a, b) => a.seq - b.seq).map((s) => s.text).join(' ').slice(-200)
    meetings(ctx).put({ ...(meetings(ctx).get(m.id) ?? m), lastChunkAt: now })
    const run = t.transcribe({ bytes, mime: type }, { prompt: `${m.title}. ${tail}`.trim() })
    const set = inflight.get(m.id) ?? inflight.set(m.id, new Set()).get(m.id)!
    set.add(run)
    try {
      const text = (await run).text.trim()
      if (text) segments(ctx).put({ id: `${m.id}:${track}:${seq}`, meetingId: m.id, track, seq, t0, text })
      return c.json({ text })
    } catch (e) {
      return c.json({ error: 'provider', message: errMsg(e) }, 502)
    } finally {
      set.delete(run)
    }
  })

  // ponytail: `after` is accepted and ignored; transcripts are small, so the whole merged list is returned.
  app.get('/api/meetings/:id/segments', (c) => c.json(mergeSegments(segsOf(ctx, get(ctx, c.req.param('id')).id))))

  const start = (id: string, wait: boolean): Rec => {
    const m = { ...get(ctx, id), state: 'processing' as const, endedAt: env.now() }
    meetings(ctx).put(m)
    syncCard(ctx, m)
    void finish(ctx, id, wait)
    return m
  }
  app.post('/api/meetings/:id/end', (c) => {
    const m = get(ctx, c.req.param('id'))
    return c.json(pub(m.state === 'recording' ? start(m.id, true) : m))
  })
  app.post('/api/meetings/:id/summarize', (c) => {
    const m = get(ctx, c.req.param('id'))
    if (m.state === 'recording' || m.state === 'processing') throw new HttpError(409, 'Still working on this meeting')
    return c.json(pub(start(m.id, false)))
  })
}
