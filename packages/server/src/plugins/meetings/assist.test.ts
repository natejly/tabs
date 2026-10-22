import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REVIEWER_MODEL, type Meeting, type MeetingAssistEvent, type RetrievalHit } from '@grokbot/protocol'
import { createApp } from '../../http.js'
import fs from 'node:fs'
import { ragPlugin } from '../../ragtest.js'
import { setRetrieval } from '../../retrieval.js'
import { createFile } from '../files/tools.js'
import type { Transcriber } from '../../slots.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { meetings, segments } from './store.js'
import { setTranscriber } from './slots.js'

class FakeTranscriber implements Transcriber {
  id = 'fake'
  async transcribe() { return { text: 'x' } }
}
const hit: RetrievalHit = { source: 'file', title: 'Pricing.md', snippet: 'Pro plan is 20 dollars', score: 3, fileId: 'f1' }

function setup(script: ConstructorParameters<typeof FakeClaude>[0] = [[text('- one'), text('Follow-ups:')]], slot = false) {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = slot ? makeCtx(claude, undefined, [ragPlugin()], { retrieval: 'test' }) : makeCtx(claude)
  setTranscriber(ctx, new FakeTranscriber())
  const app = createApp(ctx, 'tok')
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const req = (path: string, method = 'GET', body?: unknown) => app.request(`/api/meetings${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const start = async () => (await (await req('', 'POST', { title: 'Sync', system: 'device' })).json()) as Meeting
  const seed = (id: string, seq: number, textv: string) => segments(ctx).put({ id: `${id}:them:${seq}`, meetingId: id, track: 'them', seq, t0: seq * 1000, text: textv })
  const events = async (r: Response) => (await r.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as MeetingAssistEvent)
  return { ctx, claude, req, start, seed, events, cleanup }
}
const userText = (c: FakeClaude) => { const x = c.calls[0]!.messages[0]!.content; return typeof x === 'string' ? x : (x as { type: string; text?: string }[]).find((b) => b.type === 'text')!.text! }

test('assist streams sources, deltas and done; prompt carries notes, documents, transcript', async () => {
  const s = setup()
  const m = await s.start()
  meetings(s.ctx).put({ ...meetings(s.ctx).get(m.id)!, notes: 'my shorthand notes' })
  s.seed(m.id, 0, 'what does the pro plan cost')
  setRetrieval(s.ctx, { search: async () => [hit] })
  const r = await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: 'pro plan price?' })
  assert.equal(r.status, 200)
  const ev = await s.events(r)
  assert.deepEqual(ev[0], { sources: [{ title: 'Pricing.md', fileId: 'f1' }] })
  assert.deepEqual(ev.filter((e) => 't' in e).map((e) => (e as { t: string }).t), ['- one', 'Follow-ups:'])
  assert.deepEqual(ev.at(-1), { done: true, model: REVIEWER_MODEL })
  const u = userText(s.claude)
  assert.match(u, /my shorthand notes/)
  assert.match(u, /Pricing\.md: Pro plan is 20 dollars/)
  assert.match(u, /Them: what does the pro plan cost/)
  assert.match(u, /They asked: pro plan price\?/)
  s.cleanup()
})

test('say uses the last them lines as the query and speaks first person', async () => {
  const s = setup()
  const m = await s.start()
  s.seed(m.id, 0, 'first line')
  s.seed(m.id, 5, 'last line')
  const qs: string[] = []
  setRetrieval(s.ctx, { search: async (q) => (qs.push(q), []) })
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'say' }))
  assert.deepEqual(ev[0], { sources: [] })
  assert.match(qs[0]!, /last line/)
  assert.match(s.claude.calls[0]!.system[0]!.text, /first person/)
  s.cleanup()
})

test('default model is the provider fast model; prefs assistModel overrides', async () => {
  const s = setup([[text('a')], [text('b')]])
  const m = await s.start()
  setRetrieval(s.ctx, { search: async () => [] })
  await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'say' }))
  assert.equal(s.claude.calls[0]!.model, REVIEWER_MODEL)
  await s.req('/prefs', 'PUT', { assistModel: 'openai:gpt-5-mini' })
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'say' }))
  assert.equal(s.claude.calls[1]!.model, 'openai:gpt-5-mini')
  assert.deepEqual(ev.at(-1), { done: true, model: 'openai:gpt-5-mini' })
  s.cleanup()
})

test('screen passes the image block through', async () => {
  const s = setup()
  const m = await s.start()
  await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'screen', image: { mediaType: 'image/jpeg', data: 'AAAA' } }))
  const c = s.claude.calls[0]!.messages[0]!.content as { type: string }[]
  assert.equal(c[0]!.type, 'image')
  assert.equal(c[1]!.type, 'text')
  s.cleanup()
})

test('409 when the meeting has ended', async () => {
  const s = setup()
  const m = await s.start()
  await s.req(`/${m.id}/end`, 'POST')
  assert.equal((await s.req(`/${m.id}/assist`, 'POST', { kind: 'say' })).status, 409)
  s.cleanup()
})

test('bad bodies are 400', async () => {
  const s = setup()
  const m = await s.start()
  assert.equal((await s.req(`/${m.id}/assist`, 'POST', { kind: 'question' })).status, 400)
  assert.equal((await s.req(`/${m.id}/assist`, 'POST', { kind: 'screen' })).status, 400)
  assert.equal((await s.req(`/${m.id}/assist`, 'POST', { kind: 'nope' })).status, 400)
  s.cleanup()
})

test('a second request aborts the first, which ends without done or error', async () => {
  const s = setup([[text('A')], [text('B')]])
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const inner = s.claude.stream.bind(s.claude)
  s.claude.stream = async (r, h) => (await gate, inner(r, h)) // the fake ignores the signal, so hold both calls until B has replaced A
  const m = await s.start()
  setRetrieval(s.ctx, { search: async () => [] })
  const a = s.req(`/${m.id}/assist`, 'POST', { kind: 'say' })
  await new Promise((r) => setTimeout(r, 50))
  const b = s.req(`/${m.id}/assist`, 'POST', { kind: 'say' })
  await new Promise((r) => setTimeout(r, 50))
  release()
  const [ea, eb] = await Promise.all([s.events(await a), s.events(await b)])
  assert.ok(ea.every((e) => !('done' in e) && !('error' in e)))
  assert.deepEqual(eb.at(-1), { done: true, model: REVIEWER_MODEL })
  s.cleanup()
})

test('a model error becomes an error event', async () => {
  const s = setup([])
  const m = await s.start()
  setRetrieval(s.ctx, { search: async () => [] })
  const r = await s.req(`/${m.id}/assist`, 'POST', { kind: 'say' })
  assert.equal(r.status, 200)
  const ev = await s.events(r)
  assert.match((ev.at(-1) as { error: string }).error, /script exhausted/)
  s.cleanup()
})

const hasRg = ['/opt/homebrew/bin/rg', '/usr/local/bin/rg', ...(process.env.PATH ?? '').split(':').map((d) => `${d}/rg`)].some((p) => fs.existsSync(p))

test('assist grounds in the retrieval slot (the shared getRetrieval), not a private search', async () => {
  const s = setup(undefined, true)
  const m = await s.start()
  const f = createFile(s.ctx, m.agentId, 'notes/pricing.md', 'x', 'owner')
  s.ctx.slots.get('retrieval').upsert({ id: 'file:f1', owner: m.agentId, kind: 'file', ref: f.id, title: 'notes/pricing.md', text: 'The enterprise pricing tier costs more.', updatedAt: Date.now() })
  await s.ctx.slots.get('retrieval').idle()
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: 'enterprise pricing tier' }))
  assert.deepEqual(ev[0], { sources: [{ title: 'pricing.md', fileId: f.id }] })
  assert.match(userText(s.claude), /pricing\.md: The enterprise pricing tier costs more\./)
  s.cleanup()
})

test('assist falls back to keyword search when the slot search errors', { skip: !hasRg }, async () => {
  const s = setup(undefined, true)
  const m = await s.start()
  createFile(s.ctx, m.agentId, 'notes/pricing.md', 'The enterprise pricing tier costs more.', 'owner')
  s.ctx.slots.get('retrieval').search = async () => { throw new Error('engine down') }
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: 'enterprise pricing tier' }))
  assert.equal(ev[0] && 'sources' in ev[0] && ev[0].sources[0]?.title, 'pricing.md')
  assert.ok(!ev.some((e) => 'error' in e))
  s.cleanup()
})
