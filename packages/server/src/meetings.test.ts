import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile, Meeting, MeetingSegment, MeetingSetup } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import { mergeSegments } from './plugins/meetings/merge.js'
import { jobOf, pickUpcoming } from './plugins/meetings/routes.js'
import { captureSetup, setTranscriber } from './plugins/meetings/slots.js'
import { env, meetings, segments } from './plugins/meetings/store.js'
import { limits } from './plugins/meetings/summarize.js'
import { openAiTranscriber, type Transcriber } from './plugins/meetings/transcriber.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx, waitFor } from './testutil.js'
import type { ReviewRequest } from './claude.js'

class FakeTranscriber implements Transcriber {
  id = 'fake'
  prompts: (string | undefined)[] = []
  script: Array<string | Error | undefined> = []
  gate?: Promise<void>
  async transcribe(_a: unknown, o: { prompt?: string }) {
    this.prompts.push(o.prompt)
    await this.gate
    const s = this.script.shift()
    if (s instanceof Error) throw s
    return { text: s ?? `t${this.prompts.length}` }
  }
}
const echo = (r: ReviewRequest) => ({ markdown: `# Notes\n${/Owner's notes:\n([\s\S]*?)\n\nTranscript:/.exec(r.user)?.[1] ?? ''}\n\n## Decisions\n## Action items` })

function setup(review: (r: ReviewRequest) => unknown = echo) {
  const claude = new FakeClaude([], review)
  const { ctx, cleanup } = makeCtx(claude)
  const tr = new FakeTranscriber()
  setTranscriber(ctx, tr)
  const app = createApp(ctx, 'tok')
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const req = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = H) =>
    app.request(`/api/meetings${path}`, { method, headers, body: body === undefined ? undefined : typeof body === 'string' || body instanceof Buffer ? (body as never) : JSON.stringify(body) })
  const start = async (o: Record<string, unknown> = {}) => (await (await req('', 'POST', { title: 'Standup', system: 'device', ...o })).json()) as Meeting
  const chunk = (id: string, track: string, seq: number, t0 = seq * 1000, type = 'audio/webm', body: Buffer = Buffer.from('x')) =>
    req(`/${id}/chunks?track=${track}&seq=${seq}&t0=${t0}`, 'POST', body, { authorization: 'Bearer tok', 'content-type': type })
  const done = async (id: string) => { await waitFor(() => !jobOf(id)); return meetings(ctx).get(id)! }
  return { ctx, claude, tr, app, req, start, chunk, done, cleanup }
}
const seg = (track: 'me' | 'them', seq: number, t0: number, text: string): MeetingSegment => ({ id: `m:${track}:${seq}`, meetingId: 'm', track, seq, t0, text })
const call = (ctx: Ctx, agentId: string, name: string, input: Record<string, unknown>) =>
  ctx.plugins.get('meetings')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(agentId)!, tAgentId: agentId, tSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } } as never)

test('chunks: idempotent upsert, blank stores nothing, prompt carries title and previous tail', async () => {
  const s = setup()
  const m = await s.start()
  s.tr.script = ['hello there', 'hello there', '   ', 'second part']
  assert.equal((await s.chunk(m.id, 'me', 0)).status, 200)
  assert.equal((await s.chunk(m.id, 'me', 0)).status, 200)
  assert.equal(segments(s.ctx).list().length, 1)
  assert.equal((await s.chunk(m.id, 'me', 1)).status, 200)
  assert.equal(segments(s.ctx).list().length, 1)
  await s.chunk(m.id, 'me', 2)
  assert.equal(s.tr.prompts[0], 'Standup.')
  assert.equal(s.tr.prompts[3], 'Standup. hello there')
  assert.equal(segments(s.ctx).list().length, 2)
  s.cleanup()
})

test('chunks: 413 over 5 MB, 415 bad type, 429 over 60/min, 502 without the key', async () => {
  const s = setup()
  const m = await s.start()
  assert.equal((await s.chunk(m.id, 'me', 0, 0, 'audio/webm', Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413)
  assert.equal((await s.chunk(m.id, 'me', 0, 0, 'text/plain')).status, 415)
  assert.equal((await s.chunk(m.id, 'me', 0, 0, 'video/webm;codecs=opus')).status, 200)
  for (let i = 1; i < 59; i++) assert.equal((await s.chunk(m.id, 'them', i)).status, 200)
  assert.equal((await s.chunk(m.id, 'them', 99)).status, 429)
  // a real OpenAI transcriber whose upstream echoes the key in its error body
  const s2 = setup()
  const m2 = await s2.start()
  setTranscriber(s2.ctx, openAiTranscriber('sk-secret-123', async () => new Response('bad key sk-secret-123', { status: 500 })))
  const r = await s2.chunk(m2.id, 'me', 0)
  assert.equal(r.status, 502)
  const body = await r.text()
  assert.match(body, /"error":"provider"/)
  assert.doesNotMatch(body, /sk-secret|bad key/)
  s.cleanup(); s2.cleanup()
})

test('openAiTranscriber falls back to whisper-1 on a 4xx model error', async () => {
  const models: string[] = []
  const t = openAiTranscriber('k', async (_u, init) => {
    models.push(((init!.body as FormData).get('model')) as string)
    return models.length === 1 ? new Response('no', { status: 404 }) : Response.json({ text: 'hi' })
  })
  assert.deepEqual(await t.transcribe({ bytes: Buffer.from('x'), mime: 'audio/webm' }, {}), { text: 'hi' })
  assert.deepEqual(models, ['gpt-4o-transcribe', 'whisper-1'])
})

test('merge: ordering and echo dedupe', () => {
  const out = mergeSegments([
    seg('me', 0, 1000, 'we should ship the release on friday'),
    seg('them', 0, 1000, 'We should ship the release on Friday.'),
    seg('me', 1, 2000, 'no wait that clashes with the offsite'),
    seg('them', 1, 500, 'hi all'),
    seg('me', 2, 500, 'hello'),
  ])
  assert.deepEqual(out.map((x) => x.text), ['hi all', 'hello', 'We should ship the release on Friday.', 'no wait that clashes with the offsite'])
})

test('summary: guard re-adds a dropped owner line, file source and versions', async () => {
  const s = setup(() => ({ markdown: '# Notes\nkept line\n## Decisions' }))
  const m = await s.start()
  await s.req(`/${m.id}/notes`, 'PUT', { text: 'kept line\nlost line\n\n  ' })
  s.tr.script = ['we talked']
  await s.chunk(m.id, 'them', 0)
  await s.req(`/${m.id}/end`, 'POST')
  const e = await s.done(m.id)
  assert.equal(e.state, 'ended')
  const files = s.ctx.store<BotFile>('files')
  const f = files.get(e.fileId!)!
  assert.match(f.name, /^Meeting - Standup - \d{4}-\d\d-\d\d\.md$/)
  assert.equal(f.source, 'plugin:meetings')
  assert.match(f.text, /## Your original notes\nlost line$/)
  assert.doesNotMatch(f.text, /Your original notes\n.*kept line/)
  assert.equal(f.version, 1)
  const again = await (await s.req(`/${m.id}/summarize`, 'POST')).json() as Meeting
  assert.equal(again.state, 'processing')
  await waitFor(() => !jobOf(m.id))
  assert.equal(files.get(e.fileId!)!.version, 2)
  assert.equal(files.list().length, 1)
  assert.equal(meetings(s.ctx).get(m.id)!.fileId, e.fileId)
  // the transcript never lands in the audit trail
  assert.doesNotMatch(JSON.stringify(s.ctx.db.prepare('SELECT * FROM entries').all()), /we talked/)
  s.cleanup()
})

test('summary: mic-only tells the model, slices long transcripts, failure is plain', async () => {
  const s = setup()
  const mic = await s.start({ system: 'mic' })
  assert.equal(mic.tracks.them, 'none')
  await s.req(`/${mic.id}/end`, 'POST')
  await s.done(mic.id)
  assert.match(s.claude.reviews[0]!.system, /microphone-only/)
  // slices
  const s2 = setup()
  const m = await s2.start()
  limits.slice = 50
  try {
    for (let i = 0; i < 6; i++) segments(s2.ctx).put({ id: `${m.id}:me:${i}`, meetingId: m.id, track: 'me', seq: i, t0: i * 1000, text: 'word '.repeat(8).trim() })
    await s2.req(`/${m.id}/end`, 'POST')
    await s2.done(m.id)
    assert.ok(s2.claude.reviews.length >= 4, `slices then merge, got ${s2.claude.reviews.length}`)
    assert.match(s2.claude.reviews.at(-1)!.user, /Slice 1 of/)
  } finally { limits.slice = 100_000 }
  // failure
  const s3 = setup(() => { throw new Error('boom') })
  const f = await s3.start()
  await s3.req(`/${f.id}/end`, 'POST')
  const failed = await s3.done(f.id)
  assert.equal(failed.state, 'failed')
  assert.match(failed.error!, /Could not write the notes: boom/)
  s.cleanup(); s2.cleanup(); s3.cleanup()
})

test('lifecycle: one live meeting, card posted and updated in place', async () => {
  const s = setup()
  const m = await s.start()
  assert.equal((await s.req('', 'POST', { system: 'none' })).status, 409)
  const cards = () => s.ctx.db.prepare("SELECT data FROM entries WHERE kind='widget'").all().map((r) => JSON.parse((r as { data: string }).data).body)
  assert.equal(cards().length, 1)
  assert.equal(cards()[0].type, 'meetings.card')
  assert.match(cards()[0].fallback, /Meeting "Standup": live/)
  await s.req(`/${m.id}/end`, 'POST')
  await s.done(m.id)
  assert.equal(cards().length, 1)
  assert.equal(cards()[0].data.state, 'ended')
  assert.equal(cards()[0].state, 'done')
  assert.equal((await s.chunk(m.id, 'me', 0)).status, 409)
  assert.equal((await s.start()).state, 'recording')
  s.cleanup()
})

test('end waits for in-flight chunks, then times out', async () => {
  const s = setup()
  env.endWaitMs = 60
  try {
    const m = await s.start()
    s.tr.gate = new Promise(() => {})
    void s.chunk(m.id, 'me', 0)
    await waitFor(() => s.tr.prompts.length === 1)
    const t = Date.now()
    const r = (await (await s.req(`/${m.id}/end`, 'POST')).json()) as Meeting
    assert.equal(r.state, 'processing')
    assert.equal(meetings(s.ctx).get(m.id)!.fileId, undefined)
    await waitFor(() => meetings(s.ctx).get(m.id)!.state === 'ended')
    assert.ok(Date.now() - t >= 55)
    // finished chunks do not delay it
    env.endWaitMs = 60_000
    const m2 = await s.start()
    s.tr.gate = undefined
    await s.chunk(m2.id, 'me', 0)
    await s.req(`/${m2.id}/end`, 'POST')
    await s.done(m2.id)
    assert.equal(meetings(s.ctx).get(m2.id)!.state, 'ended')
  } finally { env.endWaitMs = 90_000 }
  s.cleanup()
})

test('migrate finalizes a stale recording only', async () => {
  const s = setup()
  const m = await s.start()
  const plugin = s.ctx.plugins.get('meetings')!
  await plugin.migrate!(s.ctx)
  assert.equal(meetings(s.ctx).get(m.id)!.state, 'recording')
  const real = env.now
  try {
    env.now = () => real() + 181_000
    await plugin.migrate!(s.ctx)
  } finally { env.now = real }
  await s.done(m.id)
  assert.equal(meetings(s.ctx).get(m.id)!.state, 'ended')
  s.cleanup()
})

test('status is needs_connection without a key, ready with one', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = process.env.OPENAI_API_KEY
  delete process.env.OPENAI_API_KEY
  try {
    const p = ctx.plugins.get('meetings')!
    assert.deepEqual(p.status!(ctx), { state: 'needs_connection', hint: 'Add an OpenAI key to record meetings' })
    setTranscriber(ctx, new FakeTranscriber())
    assert.deepEqual(p.status!(ctx), { state: 'ready' })
  } finally { if (saved) process.env.OPENAI_API_KEY = saved; cleanup() }
})

test('routes: notes cap, segments, list/get/delete, upcoming empty, setup', async () => {
  const s = setup()
  const m = await s.start()
  assert.equal((await s.req(`/${m.id}/notes`, 'PUT', { text: 'x'.repeat(200_001) })).status, 413)
  assert.equal((await s.req(`/${m.id}/notes`, 'PUT', { text: 'hi' })).status, 200)
  s.tr.script = ['a', 'b']
  await s.chunk(m.id, 'me', 0, 5000)
  await s.chunk(m.id, 'them', 0, 1000)
  const segs = (await (await s.req(`/${m.id}/segments?after=7`)).json()) as MeetingSegment[]
  assert.deepEqual(segs.map((x) => x.track), ['them', 'me'])
  assert.equal(((await (await s.req('')).json()) as Meeting[]).length, 1)
  assert.equal(((await (await s.req(`/${m.id}`)).json()) as Meeting).notes, 'hi')
  assert.deepEqual(await (await s.req('/upcoming')).json(), [])
  const setupJson = (await (await s.req('/setup?client=darwin')).json()) as MeetingSetup
  assert.equal(setupJson.resolved, 'sck')
  assert.deepEqual(setupJson.transcriber, { ready: true })
  assert.equal((await s.app.request('/api/meetings', { headers: {} })).status, 401)
  await s.req(`/${m.id}`, 'DELETE')
  assert.equal(segments(s.ctx).list().length, 0)
  assert.equal((await s.req(`/${m.id}`)).status, 404)
  s.cleanup()
})

test('pickUpcoming: within 10 min with another attendee or a video link', () => {
  const now = Date.parse('2026-10-22T10:00:00Z')
  const at = (min: number) => ({ dateTime: new Date(now + min * 60000).toISOString() })
  const out = pickUpcoming([
    { id: 'solo', summary: 'Focus', start: at(2) },
    { id: 'past', summary: 'Old', start: at(-5), hangoutLink: 'https://meet.google.com/x' },
    { id: 'far', summary: 'Later', start: at(30), hangoutLink: 'https://meet.google.com/x' },
    { id: 'b', summary: 'Sync', start: at(8), attendees: [{ email: 'me@x.com', self: true }, { email: 'sam@x.com' }] },
    { id: 'a', summary: 'Call', start: at(3), location: 'https://zoom.us/j/123' },
  ], now)
  assert.deepEqual(out.map((x) => x.id), ['a', 'b'])
  assert.deepEqual(out[1]!.attendees, ['sam@x.com'])
})

test('tools: scoped to the owning Bot, transcript taints, no start tool, cleanup on delete', async () => {
  const s = setup()
  const main = s.ctx.agents.ensureMain().id
  const other = s.ctx.agents.create({ name: 'B' }).id
  const m = await s.start()
  s.tr.script = ['spoken words']
  await s.chunk(m.id, 'them', 0, 61_000)
  assert.match(await call(s.ctx, main, 'meeting_list', {}), new RegExp(m.id))
  assert.equal(await call(s.ctx, other, 'meeting_list', {}), 'No meetings.')
  await assert.rejects(call(s.ctx, other, 'meeting_get', { id: m.id }), /No such meeting/)
  await assert.rejects(call(s.ctx, other, 'meeting_transcript', { id: m.id }), /No such meeting/)
  assert.match(await call(s.ctx, main, 'meeting_get', { id: m.id }), /Standup/)
  assert.equal(await call(s.ctx, main, 'meeting_transcript', { id: m.id }), '[01:01] Them: spoken words')
  assert.equal(await call(s.ctx, main, 'meeting_transcript', { id: m.id, to: 0 }), 'No transcript.')
  const p = s.ctx.plugins.get('meetings')!
  assert.deepEqual(p.tools.map((t) => t.name).sort(), ['meeting_get', 'meeting_list', 'meeting_transcript'])
  const a = s.ctx.agents.update(main, { plugins: ['core', 'meetings'] })
  assert.ok(buildSnapshot(s.ctx, a).untrusted.has('meeting_transcript'))
  // onAgentDelete
  meetings(s.ctx).put({ ...meetings(s.ctx).get(m.id)!, id: 'ob', agentId: other })
  segments(s.ctx).put({ id: 'ob:me:0', meetingId: 'ob', track: 'me', seq: 0, t0: 0, text: 'x' })
  assert.equal((await s.app.request(`/api/agents/${other}`, { method: 'DELETE', headers: { authorization: 'Bearer tok' } })).status, 200)
  assert.equal(meetings(s.ctx).get('ob'), undefined)
  assert.deepEqual(segments(s.ctx).list().map((x) => x.id), [`${m.id}:them:0`])
  s.cleanup()
})

test('slots: audio-capture resolution per client platform', () => {
  const r = (c?: string) => captureSetup(c)
  assert.equal(r('darwin').resolved, 'sck')
  assert.equal(r('win32').resolved, 'device')
  assert.equal(r('linux').resolved, 'device')
  assert.equal(r('web').resolved, 'mic')
  assert.equal(r().resolved, 'mic')
  const av = (c: string | undefined, id: string) => r(c).providers.find((p) => p.id === id)!
  for (const c of ['darwin', 'win32', 'linux', undefined]) {
    assert.equal(av(c, 'loopback').available, false)
    assert.equal(av(c, 'pipewire').available, false)
  }
  assert.equal(av('win32', 'loopback').reason, 'Not built yet')
  assert.equal(av('darwin', 'loopback').reason, 'Not built yet')
  assert.equal(av('linux', 'sck').reason, 'Not available on this platform')
  assert.equal(av('web', 'device').available, false)
  assert.equal(av('web', 'mic').available, true)
})
