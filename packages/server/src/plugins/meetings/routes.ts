import { SETTINGS_PATHS } from '@boathouse/protocol'
import { log } from '../../log.js';
import type { Meeting, MeetingSegment, MeetingSpeaker, Principal, UpcomingMeeting } from '@boathouse/protocol'
import type { Hono, MiddlewareHandler } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { denyNonOwner, trackSession, bearerOf } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg, uid } from '../../util.js'
import { calendars, rangeEvents, visible } from '../google/calendar.js'
import { accounts, creds } from '../google/client.js'
import { deleteFile } from '../files/tools.js'
import { askMeetings } from './ask.js'
import { assist, clearAssist } from './assist.js'
import { stampSegs } from '../../overlayLatency.js'
import { clearSpeakers, diarizeChunk, diarizeOn, purgeSpeakers } from './diarize.js'
import { expandNotes } from './expand.js'
import { clearLive, liveBrief } from './live.js'
import { notesView, saveBrief } from './notesView.js'
import { clearHints, delHints, hints, maybeHint } from './hints.js'
import { mergeSegments } from './merge.js'
import { classifierStatus, isQuestion } from './qcheck.js'
import { meetingPrefs, setMeetingPrefs } from './prefs.js'
import { getRetrieval } from '../retrieval/filesearch.js'
import { captureSetup, getTranscriber, transcriberHint } from './slots.js'
import { env, meetings, pub, segBus, segments, segsOf, speakers, syncCard, type Rec } from './store.js'
import { unindexMeeting } from './rag.js'
import { cancelNotesFile, queueMeeting, scheduleNotesFile, summarize } from './summarize.js'

export const STALE_MS = 180_000
const MAX_CHUNK = 5 * 1024 * 1024
const TOO_BIG = 'Audio chunk is too large; max 5 MB'
const inflight = new Map<string, Set<Promise<unknown>>>()
const jobs = new Map<string, Promise<void>>()
const hits = new Map<string, number[]>()
/** The running summary job of a meeting, for tests. */
export const jobOf = (id: string): Promise<void> | undefined => jobs.get(id)

/** Read a request body, giving up past `max` bytes (a chunked upload has no Content-Length to check up front). Null = too big. */
async function readCapped(req: Request, max: number): Promise<Buffer | null> {
  if (!req.body) return Buffer.alloc(0)
  const parts: Uint8Array[] = []
  let n = 0
  const r = req.body.getReader()
  for (;;) {
    const { done, value } = await r.read()
    if (done) break
    n += value.length
    if (n > max) {
      void r.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }
  return Buffer.concat(parts)
}

/** A meeting still recording with no chunk for 3 minutes (the app died) is finalized with what exists. */
export function recoverStale(ctx: Ctx): void {
  for (const m of meetings(ctx).list()) {
    if (m.state === 'recording' && env.now() - (m.lastChunkAt ?? m.startedAt) < STALE_MS) continue
    if (m.state !== 'recording' && !(m.state === 'processing' && !jobs.has(m.id))) continue // processing with no running job: the server restarted mid-summary
    const next = { ...m, state: 'processing' as const, endedAt: m.endedAt ?? m.lastChunkAt ?? env.now() }
    meetings(ctx).put(next)
    syncCard(ctx, next)
    void finish(ctx, m.id, false)
  }
}

/** Wait (up to env.endWaitMs) for chunks being transcribed, then summarize. Runs in the background; never rejects. */
export function finish(ctx: Ctx, id: string, wait = true): Promise<void> {
  const job = (async () => {
    const pending = wait ? [...(inflight.get(id) ?? [])] : []
    if (pending.length) {
      let t: NodeJS.Timeout
      await Promise.race([Promise.allSettled(pending), new Promise((r) => (t = setTimeout(r, env.endWaitMs)))]).finally(() => clearTimeout(t))
    }
    await summarize(ctx, id)
  })().catch((e) => log.error('meetings', '[meetings] summary job failed:', { extra: errMsg(e) })).finally(() => { jobs.delete(id); clearSpeakers(id); clearHints(id); clearAssist(id); clearLive(id) })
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
  if (!creds(ctx)) return []
  const now = env.now()
  const found = await Promise.all(accounts(ctx).list().filter((a) => !a.invalid).map(async (a) => { // every signed-in account, every calendar it shows
    try {
      return await rangeEvents(ctx, a.id, new Date(now).toISOString(), new Date(now + 600_000).toISOString(), 'UTC', visible(await calendars(ctx, a.id)), 10)
    } catch {
      return []
    }
  }))
  const seen = new Set<string>() // one meeting on two accounts shows once
  return pickUpcoming(found.flat().filter((e) => { const k = `${e.iCalUID ?? e.id}|${e.start?.dateTime}`; return !seen.has(k) && !!seen.add(k) }), now)
}

export function meetingRoutes(app: Hono, ctx: Ctx): void {
  const guard: MiddlewareHandler = async (c, next) => ctx.plugins.isOff('meetings') ? c.json({ error: 'off', message: `Meetings is off. Turn it on in ${SETTINGS_PATHS.meetings}.` }, 404) : next()
  app.use('/api/meetings', guard)
  app.use('/api/meetings/*', guard)
  app.get('/api/meetings/upcoming', async (c) => c.json(await upcoming(ctx)))
  app.get('/api/meetings/setup', (c) => {
    const t = getTranscriber(ctx)
    return c.json({ transcriber: t ? { ready: true } : { ready: false, hint: transcriberHint(ctx) }, ...captureSetup(c.req.query('client') || undefined) })
  })

  app.post('/api/meetings', async (c) => {
    const b = z.object({ agentId: z.string().optional(), title: z.string().max(200).optional(), calendarEventId: z.string().max(300).optional(), attendees: z.array(z.string().max(320)).max(100).optional(), system: z.enum(['sck', 'loopback', 'pipewire', 'device', 'mic', 'none']).default('none') }).parse(await c.req.json().catch(() => ({})))
    const agent = b.agentId ? ctx.agents.get(b.agentId) : ctx.agents.ensureMain()
    if (!agent) throw new HttpError(404, 'No such Bot')
    if (!getTranscriber(ctx)) throw new HttpError(400, transcriberHint(ctx))
    recoverStale(ctx) // a dead app must not block the next meeting forever
    if (meetings(ctx).list().some((m) => m.state === 'recording')) throw new HttpError(409, 'A meeting is already being recorded')
    const m: Rec = {
      id: uid(), agentId: agent.id, title: b.title?.trim() || 'Meeting', state: 'recording', startedAt: env.now(), notes: '', tracks: { me: true, them: b.system === 'mic' ? 'none' : b.system },
      ...(b.calendarEventId ? { calendarEventId: b.calendarEventId } : {}), ...(b.attendees?.length ? { attendees: b.attendees } : {}),
    }
    meetings(ctx).put(m)
    syncCard(ctx, m)
    return c.json(pub(m))
  })

  // Before the /:id routes so "speakers" is never read as a meeting id.
  app.put('/api/meetings/speakers/:id', async (c) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(await c.req.json().catch(() => ({})))
    const row = speakers(ctx).get(c.req.param('id'))
    if (!row) throw new HttpError(404, 'No such speaker')
    const { print: _p, ...out } = speakers(ctx).put({ ...row, name, updatedAt: env.now() })
    return c.json(out)
  })

  app.get('/api/meetings/prefs', (c) => c.json(meetingPrefs(ctx)))
  app.get('/api/meetings/classifier', (c) => c.json(classifierStatus()))
  app.put('/api/meetings/prefs', async (c) => denyNonOwner(c) ?? c.json(setMeetingPrefs(ctx, await c.req.json().catch(() => null))))
  app.post('/api/meetings/ask', async (c) => {
    const b = z.object({ q: z.string().trim().min(1).max(1000), meetingIds: z.array(z.string().max(100)).max(50).optional(), agentId: z.string().max(100).optional() }).parse(await c.req.json().catch(() => ({})))
    return c.json(await askMeetings(ctx, b))
  })

  app.get('/api/meetings', (c) => c.json(meetings(ctx).list().map(pub).sort((a: Meeting, b: Meeting) => b.startedAt - a.startedAt)))
  app.get('/api/meetings/:id', (c) => c.json({ ...pub(get(ctx, c.req.param('id'))), pending: inflight.get(c.req.param('id'))?.size ?? 0 }))
  app.delete('/api/meetings/:id', (c) => {
    const m = get(ctx, c.req.param('id'))
    if (m.state === 'recording') throw new HttpError(409, 'Stop the meeting before deleting it')
    // Audio is never stored; this purges everything else: transcript, notes, the enhanced notes file and its versions, and the voiceprints no other meeting uses.
    const spk = segsOf(ctx, m.id).flatMap((s) => (s.speaker ? [s.speaker] : []))
    for (const s of segsOf(ctx, m.id)) segments(ctx).del(s.id)
    if (m.fileId) deleteFile(ctx, m.fileId)
    meetings(ctx).del(m.id)
    unindexMeeting(ctx, m.id)
    hits.delete(m.id)
    clearSpeakers(m.id)
    purgeSpeakers(ctx, spk)
    clearHints(m.id)
    clearAssist(m.id)
    clearLive(m.id)
    delHints(ctx, m.id)
    inflight.delete(m.id)
    return c.json({ ok: true })
  })

  app.put('/api/meetings/:id/notes', async (c) => {
    const id = c.req.param('id')
    get(ctx, id)
    const { text } = z.object({ text: z.string() }).parse(await c.req.json().catch(() => ({})))
    if (Buffer.byteLength(text) > 200_000) return c.json({ error: 'Notes are too long; max 200 KB' }, 413)
    const saved = await queueMeeting(id, () => {
      const m = get(ctx, id)
      const next = meetings(ctx).put({ ...m, notes: text })
      if (next.state === 'recording' || next.state === 'processing') scheduleNotesFile(ctx, id)
      return next
    })
    return c.json(pub(saved))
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
    if (!t) return c.json({ error: 'provider', message: transcriberHint(ctx) }, 502)
    const bytes = await readCapped(c.req.raw, MAX_CHUNK)
    if (!bytes) return c.json({ error: TOO_BIG }, 413)
    const tail = segsOf(ctx, m.id).filter((s) => s.track === track && s.seq < seq).sort((a, b) => a.seq - b.seq).map((s) => s.text).join(' ').slice(-200)
    meetings(ctx).put({ ...(meetings(ctx).get(m.id) ?? m), lastChunkAt: now })
    const received = Date.now(), speechEnd = /^\d{13}$/.test(c.req.query('end') ?? '') ? Number(c.req.query('end')) : undefined, fast = c.req.query('fast') === '1' // a fast cut (pause) takes the warm server, without speaker turns
    const run = t.transcribe({ bytes, mime: type }, { prompt: `${m.title}. ${tail}`.trim(), fast })
    const set = inflight.get(m.id) ?? inflight.set(m.id, new Set()).get(m.id)!
    set.add(run)
    try {
      const res = await run, text = res.text.trim(), transcribed = Date.now()
      if (!meetings(ctx).get(m.id)) throw new HttpError(404, 'No such meeting') // deleted while this chunk was being transcribed: keep nothing
      for (const o of segsOf(ctx, m.id)) if (o.track === track && o.seq === seq) segments(ctx).del(o.id) // a retried chunk replaces its earlier rows
      const stored: MeetingSegment[] = []
      if (track === 'them' && res.turns?.length && res.wav && diarizeOn(ctx)) {
        diarizeChunk(ctx, m, { turns: res.turns, wav: res.wav }, t0).forEach((d, i) => stored.push(segments(ctx).put({ id: `${m.id}:them:${seq}:${i}`, meetingId: m.id, track, seq, ...d })))
      } else if (text) stored.push(segments(ctx).put({ id: `${m.id}:${track}:${seq}`, meetingId: m.id, track, seq, t0, text }))
      stampSegs(stored.map((s) => s.id), { ...(speechEnd ? { speechEnd } : {}), received, transcribed: transcribed - received, stored: Date.now(), ...(res.engine ? { engine: res.engine } : {}) })
      if (stored.length) segBus.emit(m.id)
      const before = segsOf(ctx, m.id).filter((s) => s.track === track && s.seq < seq).sort((a, b) => b.seq - a.seq)[0]
      stored.forEach((s, i) => void maybeHint(ctx, m, s, stored[i - 1] ?? before)) // fire and forget: never delays or fails the chunk
      return c.json({ text })
    } catch (e) {
      if (e instanceof HttpError) throw e
      return c.json({ error: 'provider', message: errMsg(e) }, 502)
    } finally {
      set.delete(run)
    }
  })

  app.get('/api/meetings/:id/speakers', (c) => {
    const ids = new Set(segsOf(ctx, get(ctx, c.req.param('id')).id).flatMap((s) => s.speaker ?? []))
    return c.json(speakers(ctx).list().filter((p) => ids.has(p.id)).map(({ print: _p, ...p }) => p) as Omit<MeetingSpeaker, 'print'>[])
  })

  app.post('/api/meetings/:id/expand', async (c) => c.json({ markdown: await expandNotes(ctx, get(ctx, c.req.param('id')).id) }))

  app.get('/api/meetings/:id/hints', (c) => {
    const after = Number(c.req.query('after') ?? -1) || -1, id = get(ctx, c.req.param('id')).id
    return c.json(hints(ctx).list().filter((h) => h.meetingId === id && h.createdAt > after).sort((a, b) => a.createdAt - b.createdAt))
  })
  app.post('/api/meetings/:id/assist', async (c) => {
    const b = z.object({ kind: z.enum(['question', 'say', 'screen']), q: z.string().trim().max(1000).optional(), image: z.object({ mediaType: z.enum(['image/jpeg', 'image/png']), data: z.string().max(4_000_000) }).optional(), segId: z.string().max(200).optional() })
      .refine((v) => v.kind !== 'question' || v.q, { message: 'q is required for a question' }).refine((v) => v.kind !== 'screen' || v.image, { message: 'image is required for screen' })
      .parse(await c.req.json().catch(() => ({})))
    const m = get(ctx, c.req.param('id'))
    if (m.state !== 'recording') throw new HttpError(409, 'This meeting is not recording')
    return streamSSE(c, async (stream) => {
      const ac = new AbortController()
      stream.onAbort(() => ac.abort())
      const untrack = trackSession(ctx, c.get('principal' as never) as Principal | undefined, () => stream.abort(), bearerOf(c))
      stream.onAbort(untrack)
      try { await assist(ctx, m, b, (ev) => stream.writeSSE({ data: JSON.stringify(ev) }).catch(() => {}), ac.signal) } finally { untrack() } // the abort hook only runs when the client goes; a finished answer must not leave its re-check timer behind
    })
  })
  // The live screen: typed suggestion cards and running notes in one cheap Background-model call, rate limited per meeting (live.ts).
  app.post('/api/meetings/:id/live', async (c) => {
    const m = get(ctx, c.req.param('id'))
    if (m.state !== 'recording') throw new HttpError(409, 'This meeting is not recording')
    try {
      return c.json(await liveBrief(ctx, m))
    } catch (e) {
      return c.json({ error: 'provider', message: errMsg(e) }, 502)
    }
  })
  // The end-of-meeting notes as sections, read from the notes file.
  app.get('/api/meetings/:id/notes-view', (c) => {
    const v = notesView(ctx, get(ctx, c.req.param('id')))
    if (!v) throw new HttpError(409, 'The notes are not ready yet')
    return c.json(v)
  })
  // Save the sections as a short markdown file in the Bot's library.
  app.post('/api/meetings/:id/brief', (c) => {
    const m = get(ctx, c.req.param('id'))
    const v = notesView(ctx, m)
    if (!v) throw new HttpError(409, 'The notes are not ready yet')
    const { fileId: _f, ...sections } = v
    const f = saveBrief(ctx, m, sections)
    return c.json({ fileId: f.id, path: f.path ?? f.name })
  })
  // Local only (nothing leaves the Mac, whatever questionCheck says). Falls back to the regex detector while the embedder is cold or broken.
  app.post('/api/meetings/:id/classify', async (c) => {
    const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(await c.req.json().catch(() => ({})))
    get(ctx, c.req.param('id'))
    return c.json({ question: await isQuestion(text, { signal: c.req.raw.signal }) })
  })
  app.post('/api/meetings/:id/lookup', async (c) => {
    const { q } = z.object({ q: z.string().trim().min(1).max(500) }).parse(await c.req.json().catch(() => ({})))
    return c.json({ hits: await getRetrieval(ctx).search(q, { agentId: get(ctx, c.req.param('id')).agentId, limit: 5 }) })
  })

  // Pushes the merged list on connect and whenever a segment is stored; the overlay falls back to polling if this drops.
  app.get('/api/meetings/:id/segments/stream', (c) => {
    const id = get(ctx, c.req.param('id')).id
    return streamSSE(c, async (stream) => {
      let open = true
      const send = () => void stream.writeSSE({ data: JSON.stringify(mergeSegments(segsOf(ctx, id))) }).catch(() => {})
      segBus.on(id, send)
      stream.onAbort(() => { open = false; segBus.off(id, send) })
      stream.onAbort(trackSession(ctx, c.get('principal' as never) as Principal | undefined, () => stream.abort(), bearerOf(c)))
      send()
      while (open) { await stream.sleep(15_000); if (open) await stream.writeSSE({ event: 'ping', data: '' }).catch(() => {}) }
    })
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
  app.post('/api/meetings/:id/end', async (c) => {
    const id = c.req.param('id')
    const b = z.object({ text: z.string().optional() }).parse(await c.req.json().catch(() => ({})))
    if (b.text !== undefined && Buffer.byteLength(b.text) > 200_000) return c.json({ error: 'Notes are too long; max 200 KB' }, 413)
    let m = get(ctx, id)
    if (b.text !== undefined) m = await queueMeeting(id, () => meetings(ctx).put({ ...get(ctx, id), notes: b.text! }))
    cancelNotesFile(id)
    return c.json({ ...pub(m.state === 'recording' ? start(m.id, true) : m), pending: inflight.get(m.id)?.size ?? 0 })
  })
  app.post('/api/meetings/:id/summarize', (c) => {
    const m = get(ctx, c.req.param('id'))
    if (m.state === 'recording' || m.state === 'processing') throw new HttpError(409, 'Still working on this meeting')
    return c.json(pub(start(m.id, false)))
  })
}
