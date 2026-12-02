import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Meeting, type MeetingAssistEvent, type RetrievalHit } from '@boathouse/protocol'
import crypto from 'node:crypto'
import { sessionCount } from '../../auth.js'
import { createApp } from '../../http.js'
import { setRetrieval } from '../retrieval/filesearch.js'
import type { Transcriber } from '../../slots.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { FakeEmbedder } from '../retrieval/fake.js'
import { noLlamaHint } from '../retrieval/llama.js'
import { setQcheckEmbedder } from './qcheck.js'
import { meetings, segments } from './store.js'
const BACKGROUND_DEFAULT = 'claude-cli:claude-sonnet-5-5' // the Claude plan's low tier (the default Bot's provider)
import { setTranscriber } from './slots.js'

class FakeTranscriber implements Transcriber {
  id = 'fake'
  async transcribe() { return { text: 'x' } }
}
const hit: RetrievalHit = { source: 'file', title: 'Pricing.md', snippet: 'Pro plan is 20 dollars', score: 3, fileId: 'f1' }

function setup(script: ConstructorParameters<typeof FakeClaude>[0] = [[text('- one'), text('Follow-ups:')]]) {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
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
  assert.deepEqual(ev.at(-1), { done: true, model: BACKGROUND_DEFAULT })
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

test('the answer model is the Background model: provider low tier by default, the owner pick when set', async () => {
  const s = setup([[text('a')], [text('b')]])
  const m = await s.start()
  setRetrieval(s.ctx, { search: async () => [] })
  await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'say' }))
  assert.equal(s.claude.calls[0]!.model, BACKGROUND_DEFAULT)
  s.ctx.settings.put({ reviewerModel: 'openai:gpt-5-mini' }, 'owner')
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
  assert.deepEqual(eb.at(-1), { done: true, model: BACKGROUND_DEFAULT })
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

// qcheck: the fake embedder is a bag of words, so an exemplar's own text is its nearest neighbour.
const NOT_Q = 'yeah that makes sense', REAL_Q = 'can you explain how the billing works'
function veto(embedder: FakeEmbedder, script?: Parameters<typeof setup>[0]) {
  setQcheckEmbedder(embedder)
  const s = setup(script)
  // hold generation until the check has had time to finish (the fake claude ignores the signal)
  const inner = s.claude.stream.bind(s.claude)
  s.claude.stream = async (r, h) => (await new Promise((res) => setTimeout(res, 150)), inner(r, h))
  setRetrieval(s.ctx, { search: async () => [] })
  return s
}
const counting = (fail = false) => { const e = Object.assign(new FakeEmbedder(), { n: 0 }); const embed = e.embed.bind(e); e.embed = async (t, k) => { e.n++; if (fail) throw new Error('down'); return embed(t, k) }; return e }

test('a vetoed auto question aborts the stream, writes {veto:true}, never done', async () => {
  const s = veto(counting())
  const m = await s.start()
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: NOT_Q, segId: 's1' }))
  assert.ok(ev.some((e) => 'veto' in e))
  assert.ok(ev.every((e) => !('done' in e) && !('t' in e)))
  s.cleanup()
})

test('a real question passes the local check', async () => {
  const s = veto(counting())
  const m = await s.start()
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: REAL_Q, segId: 's1' }))
  assert.deepEqual(ev.at(-1), { done: true, model: BACKGROUND_DEFAULT })
  assert.ok(ev.every((e) => !('veto' in e)))
  s.cleanup()
})

test('a failing check means no veto', async () => {
  const s = veto(counting(true))
  const m = await s.start()
  const ev = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: NOT_Q, segId: 's1' }))
  assert.deepEqual(ev.at(-1), { done: true, model: BACKGROUND_DEFAULT })
  s.cleanup()
})

test('the Background-model question check: a low yes vetoes, an unanswerable check does not', async () => {
  const s = veto(counting(), [[text('a')], [text('b')]])
  await s.req('/prefs', 'PUT', { questionCheck: 'openai' })
  const m = await s.start()
  s.claude.reviewer = () => ({ answer: 'yes', confidence: 0.01 })
  const on = await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: NOT_Q, segId: 's2' }))
  assert.ok(s.claude.reviews.length >= 1)
  assert.ok(on.some((e) => 'veto' in e))
  const m2 = await s.start()
  s.claude.reviewer = () => { throw new Error('no key') }
  const off = await s.events(await s.req(`/${m2.id}/assist`, 'POST', { kind: 'question', q: NOT_Q, segId: 's3' }))
  assert.ok(!off.some((e) => 'veto' in e))
  s.cleanup()
})

test('an owner-typed question (no segId) and questionCheck off run no check', async () => {
  const e = counting()
  const s = veto(e, [[text('a')], [text('b')]])
  const m = await s.start()
  assert.deepEqual((await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: NOT_Q }))).at(-1), { done: true, model: BACKGROUND_DEFAULT })
  await s.req('/prefs', 'PUT', { questionCheck: 'off' })
  assert.deepEqual((await s.events(await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: NOT_Q, segId: 's1' }))).at(-1), { done: true, model: BACKGROUND_DEFAULT })
  assert.equal(e.n, 0)
  s.cleanup()
})

test('classify route: question, regex fallback when the embedder is cold, local only', async () => {
  const s = setup()
  const m = await s.start()
  setQcheckEmbedder(new FakeEmbedder())
  const hot = (await (await s.req(`/${m.id}/classify`, 'POST', { text: REAL_Q })).json()) as { question: boolean }
  assert.ok(hot.question)
  const no = (await (await s.req(`/${m.id}/classify`, 'POST', { text: NOT_Q })).json()) as { question: boolean }
  assert.ok(!no.question)
  setQcheckEmbedder(Object.assign(new FakeEmbedder(), { ready: () => false }))
  assert.deepEqual(await (await s.req(`/${m.id}/classify`, 'POST', { text: REAL_Q })).json(), { question: false }) // regex misses the indirect ask
  // llama-server missing: embedding throws, so the regex detector decides and still catches an obvious question
  setQcheckEmbedder(Object.assign(new FakeEmbedder(), { embed: async () => { throw new Error(noLlamaHint()) } }))
  assert.deepEqual(await (await s.req(`/${m.id}/classify`, 'POST', { text: 'what is the status of the launch?' })).json(), { question: true })
  assert.equal((await s.req(`/${m.id}/classify`, 'POST', { text: 'x'.repeat(1001) })).status, 400)
  s.cleanup()
})

test('a finished assist call from a paired device leaves no tracked session (and so no re-check timer) behind', async () => {
  const s = setup([[text('a')], [text('b')]])
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '20'
  try {
    const m = await s.start()
    setRetrieval(s.ctx, { search: async () => [] })
    const token = 'device-token-for-assist'
    s.ctx.store<any>('devices').put({ id: 'm-dev', label: 'Mac', platform: 'darwin', tokenHash: crypto.createHash('sha256').update(token).digest('hex'), createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: Date.now() + 86_400_000, grant: 'owner' })
    const app = createApp(s.ctx, 'tok')
    const call = () => app.request(`/api/meetings/${m.id}/assist`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'say' }) })
    const ev = await s.events(await call())
    assert.equal((ev.at(-1) as { done?: boolean }).done, true) // the stream ended normally, not by an abort
    assert.equal(sessionCount(s.ctx, 'm-dev'), 0)
    await s.events(await call())
    assert.equal(sessionCount(s.ctx, 'm-dev'), 0)
  } finally { delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS; s.cleanup() }
})
