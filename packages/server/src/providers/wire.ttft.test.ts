import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { guardTiming, retryDelay, withGuards, type TurnRequest } from '../claude.js'
import { initLog } from '../log.js'
import { createOpenAI } from './openai.js'
import { sse, StreamStall, TtftTimeout, ttftCapMs } from './wire.js'

guardTiming.retryMs = 1
guardTiming.scale = 0.001
const enc = new TextEncoder()
const stream = (chunks: { at: number; text: string }[], o: { open?: boolean; onCancel?: () => void; headers?: Record<string, string> } = {}) => new Response(new ReadableStream({
  start(c) { for (const k of chunks) setTimeout(() => { try { c.enqueue(enc.encode(k.text)) } catch { /* cancelled */ } }, k.at); if (o.open === false) setTimeout(() => { try { c.close() } catch { /* cancelled */ } }, Math.max(...chunks.map((k) => k.at)) + 5) },
  cancel() { o.onCancel?.() },
}), { headers: o.headers })
const drain = async (res: Response, tag: Parameters<typeof sse>[2]) => { const out: string[] = []; for await (const e of sse(res, 1000, tag)) out.push(e.data); return out }
const tag = { provider: 'openai', model: 'openai:x', source: 'user', ttftMs: 80 }
const quiet = async <T>(fn: () => Promise<T>): Promise<T> => { const o = process.stderr.write.bind(process.stderr); process.stderr.write = (() => true) as any; try { return await fn() } finally { process.stderr.write = o as any } }
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ttft-'))

test('default cap is 180000 and BOATHOUSE_TTFT_MS overrides', () => {
  const was = process.env.BOATHOUSE_TTFT_MS
  delete process.env.BOATHOUSE_TTFT_MS
  assert.equal(ttftCapMs(), 180_000)
  process.env.BOATHOUSE_TTFT_MS = '123'
  assert.equal(ttftCapMs(), 123)
  if (was === undefined) delete process.env.BOATHOUSE_TTFT_MS; else process.env.BOATHOUSE_TTFT_MS = was
})

test('pings, keepalives, comments, rate limits and empty deltas never count as a first token', async () => {
  const chat = (d: object) => `data: ${JSON.stringify({ id: 'c', choices: [{ index: 0, delta: d }] })}\n\n`
  const res = stream([
    { at: 5, text: ': keepalive\n\n' }, { at: 10, text: 'event: ping\ndata: {}\n\n' }, { at: 15, text: 'event: keepalive\ndata: {}\n\n' },
    { at: 20, text: 'data: {"type":"rate_limits"}\n\n' }, { at: 25, text: 'data: {"type":"codex.rate_limits"}\n\n' }, { at: 30, text: 'data: {"type":"heartbeat"}\n\n' },
    { at: 35, text: 'data: {"type":"response.metadata"}\n\n' }, { at: 40, text: chat({ role: 'assistant' }) }, { at: 45, text: chat({ role: 'assistant', content: '' }) }, { at: 50, text: chat({ content: null, tool_calls: [] }) },
  ])
  await quiet(() => assert.rejects(drain(res, tag), (e) => e instanceof TtftTimeout))
})

test('a real delta before the cap succeeds (chat content, unparseable data and responses events count)', async () => {
  for (const real of ['data: {"choices":[{"delta":{"content":"hi"}}]}\n\n', 'data: {"choices":[{"delta":{"reasoning_content":"hm"}}]}\n\n', 'data: not json\n\n', 'data: {"type":"response.output_item.added","item":{"type":"reasoning"}}\n\n']) {
    const out = await quiet(() => drain(stream([{ at: 5, text: ': ping\n\n' }, { at: 20, text: real }, { at: 200, text: 'data: [DONE]\n\n' }], { open: false }), { ...tag, ttftMs: 120 }))
    assert.equal(out.length, 2)
  }
})

const KEY = 'sk-' + 'a1B2c3D4e5F6g7H8i9J0kLmN'
async function stalled(root: string, kind: 'ttft' | 'stall'): Promise<void> {
  initLog(root)
  const body = [{ at: 5, text: `: keepalive ${KEY.slice(0, 12)}` }, { at: 15, text: `${KEY.slice(12)}\n\n` }, { at: 25, text: 'event: ping\ndata: {"auth":"Bearer abcdefghijklmnopqrstuvwxyz0123"}\n\n' }]
  const res = stream(body, { headers: { 'content-type': 'text/event-stream', 'x-request-id': 'req-1', authorization: 'Bearer SHOULDNOTSTORE0123456789', 'set-cookie': 'a=b' } })
  const gen = sse(res, kind === 'stall' ? 60 : 1000, { ...tag, ttftMs: kind === 'ttft' ? 80 : 5000 })
  await quiet(() => assert.rejects((async () => { for await (const _ of gen) void _ })(), kind === 'ttft' ? TtftTimeout : (e) => e instanceof StreamStall && !(e instanceof TtftTimeout)))
}
const captures = (root: string) => { const d = path.join(root, 'stream-captures'); return fs.existsSync(d) ? fs.readdirSync(d).sort().map((f) => path.join(d, f)) : [] }

test('stall and ttft timeout each write one redacted capture (split key, bearer, no auth headers, 0600)', async () => {
  for (const kind of ['ttft', 'stall'] as const) {
    const root = tmp()
    try {
      await stalled(root, kind)
      const [f, ...rest] = captures(root)
      assert.ok(f && !rest.length)
      assert.equal(fs.statSync(f).mode & 0o777, 0o600)
      assert.equal(fs.statSync(path.dirname(f)).mode & 0o777, 0o700)
      const txt = fs.readFileSync(f, 'utf8')
      const j = JSON.parse(txt)
      assert.equal(j.outcome, kind === 'ttft' ? 'ttft_timeout' : 'stall')
      assert.equal(j.provider, 'openai')
      assert.equal(j.headers['x-request-id'], 'req-1')
      assert.deepEqual(Object.keys(j.headers).sort(), ['content-type', 'x-request-id'])
      assert.equal(j.chunks.length, 3)
      assert.match(j.raw, /keepalive/) // comments are kept: the point of the capture
      for (const secret of [KEY, KEY.slice(12), 'abcdefghijklmnopqrstuvwxyz0123', 'SHOULDNOTSTORE']) assert.ok(!txt.includes(secret), secret)
    } finally { initLog(':memory:'); fs.rmSync(root, { recursive: true, force: true }) }
  }
})

test('capture retention keeps the newest 20; none on success, abort or without a data root', async () => {
  const root = tmp()
  try {
    initLog(root)
    const dir = path.join(root, 'stream-captures')
    fs.mkdirSync(dir)
    for (let i = 0; i < 25; i++) fs.writeFileSync(path.join(dir, `2020-01-01T00-00-${String(i).padStart(2, '0')}.000Z-openai.json`), '{}')
    await stalled(root, 'ttft')
    const names = fs.readdirSync(dir).sort()
    assert.equal(names.length, 20)
    assert.ok(!names.includes('2020-01-01T00-00-00.000Z-openai.json') && names.some((n) => !n.startsWith('2020')))
    const before = names.length
    await quiet(() => drain(stream([{ at: 5, text: 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n' }, { at: 20, text: 'data: [DONE]\n\n' }], { open: false }), tag))
    assert.equal(fs.readdirSync(dir).length, before)
  } finally { initLog(':memory:'); fs.rmSync(root, { recursive: true, force: true }) }
  await stalled(':memory:', 'ttft') // no data root: still the same error, no files
})

test('an unwritable capture dir still throws TtftTimeout', async () => {
  const root = tmp()
  try {
    fs.writeFileSync(path.join(root, 'stream-captures'), 'a file, not a dir')
    await stalled(root, 'ttft')
  } finally { initLog(':memory:'); fs.rmSync(root, { recursive: true, force: true }) }
})

// retry end to end: openai client -> withGuards
const guards = () => ({ usage: { check: () => undefined, record() {}, pause() {} } as any, settings: () => ({ halted: false }) as any, onBudgetRefusal() {}, audit() {} })
const R = { model: 'openai:gpt-5', system: [], messages: [{ role: 'user', content: 'hi' }], tools: [] } as unknown as TurnRequest
const text = (t: string) => [
  { at: 5, text: 'data: {"type":"response.created"}\n\n' },
  { at: 10, text: 'data: {"type":"response.output_item.added","item":{"type":"message"}}\n\n' },
  { at: 15, text: `data: {"type":"response.output_text.delta","delta":${JSON.stringify(t)}}\n\n` },
  { at: 20, text: `data: {"type":"response.completed","response":{"output":[{"type":"message","content":[{"type":"output_text","text":${JSON.stringify(t)}}]}],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n` },
]
const client = (bodies: Array<Response>) => {
  let calls = 0
  const f = (async () => { calls++; return bodies.shift()! }) as unknown as typeof fetch
  return { c: withGuards(createOpenAI({ key: () => 'sk-test', fetch: f }), guards()), calls: () => calls }
}
const keepalives = (onCancel: () => void) => stream([{ at: 5, text: ': ping\n\n' }, { at: 25, text: 'event: ping\ndata: {}\n\n' }], { onCancel })

test('TtftTimeout is retried: keepalive-only first attempt, tokens on the second, one clean text', async () => {
  const was = process.env.BOATHOUSE_TTFT_MS
  process.env.BOATHOUSE_TTFT_MS = '80'
  try {
    let cancelled = 0
    const { c, calls } = client([keepalives(() => cancelled++), stream(text('hello'), { open: false })])
    const started: string[] = [], deltas: string[] = []
    const m = await quiet(() => c.stream(R, { start: (k: string) => started.push(k), delta: (_k: string, t: string) => deltas.push(t) } as any))
    assert.equal(calls(), 2)
    assert.equal(cancelled, 1) // the stalled body was cancelled before the retry
    assert.deepEqual(started, ['text'])
    assert.deepEqual(deltas, ['hello'])
    assert.deepEqual((m.content as any[]).filter((b) => b.type === 'text').map((b) => b.text), ['hello'])
  } finally { if (was === undefined) delete process.env.BOATHOUSE_TTFT_MS; else process.env.BOATHOUSE_TTFT_MS = was }
})

test('every attempt timing out ends with one TtftTimeout after 2 calls, all bodies cancelled, nothing streamed', async () => {
  const was = process.env.BOATHOUSE_TTFT_MS
  process.env.BOATHOUSE_TTFT_MS = '40'
  try {
    let cancelled = 0
    const { c, calls } = client(Array.from({ length: 6 }, () => keepalives(() => cancelled++)))
    const seen: string[] = []
    await quiet(() => assert.rejects(c.stream(R, { start: (k: string) => seen.push(k), delta: (_k: string, t: string) => seen.push(t) } as any), (e) => e instanceof TtftTimeout))
    assert.equal(calls(), 2)
    assert.equal(cancelled, 2)
    assert.deepEqual(seen, [])
  } finally { if (was === undefined) delete process.env.BOATHOUSE_TTFT_MS; else process.env.BOATHOUSE_TTFT_MS = was }
})

test('retryDelay: TtftTimeout and a plain StreamStall both get one retry', () => {
  assert.ok(retryDelay(new TtftTimeout(180_000), 1) !== null)
  assert.equal(retryDelay(new TtftTimeout(180_000), 2), null)
  assert.ok(retryDelay(new StreamStall(90_000), 1) !== null)
  assert.equal(retryDelay(new StreamStall(90_000), 2), null)
})
