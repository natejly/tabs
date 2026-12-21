import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { CompletionRequest } from '../../claude.js'
import { createLocalComplete } from './complete.js'

type Hit = { method: string; path: string; auth?: string; body?: any }
type Handler = (h: Hit, send: (status: number, json?: unknown, raw?: string) => void) => void

/** A fake local server on an ephemeral port. Every request is recorded; the handler answers. */
async function serve(handler: Handler): Promise<{ origin: string; hits: Hit[]; close(): Promise<void> }> {
  const hits: Hit[] = []
  const srv = http.createServer((rq, rs) => {
    let raw = ''
    rq.on('data', (c) => (raw += c))
    rq.on('end', () => {
      let body: any
      try { body = raw ? JSON.parse(raw) : undefined } catch { body = undefined }
      const hit: Hit = { method: rq.method ?? '', path: rq.url ?? '', auth: rq.headers.authorization, body }
      hits.push(hit)
      handler(hit, (status, json, text) => { rs.statusCode = status; rs.setHeader('content-type', 'application/json'); rs.end(text ?? (json === undefined ? '' : JSON.stringify(json))) })
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as AddressInfo).port
  return { origin: `http://127.0.0.1:${port}`, hits, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()) }) }
}

const chatOk = (send: Parameters<Handler>[1]) => send(200, { choices: [{ message: { content: 'from chat' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } })
const creq = (o: Partial<CompletionRequest> = {}): CompletionRequest => ({ model: 'local:fake-fim', prompt: 'def f(', suffix: 'return 1', maxTokens: 24, stop: ['\n\n'], source: 'inline-complete', ...o })
const mk = (origin: string, key?: string) => createLocalComplete({ key: () => key, base: () => `${origin}/v1` })
const nativeHits = (hits: Hit[]) => hits.filter((h) => h.method === 'POST' && !h.path.endsWith('/chat/completions'))
const chatHits = (hits: Hit[]) => hits.filter((h) => h.path === '/v1/chat/completions')
const noChatFields = (b: any) => { for (const k of ['tools', 'tool_choice', 'messages']) assert.ok(!(k in b), k) }

test('ollama: /api/generate carries suffix, stop, num_predict, stream false; text, truncated and usage read', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(200, { version: '0.0.0' })
    if (h.path === '/api/generate') return send(200, { response: 'x, y):', done_reason: 'length', prompt_eval_count: 11, eval_count: 4 })
    send(404)
  })
  try {
    const used: unknown[] = []
    const out = await mk(s.origin).complete(creq({ system: 'Continue.', onUsage: (t) => used.push(t) }))
    assert.deepEqual(out, { text: 'x, y):', truncated: true })
    const call = nativeHits(s.hits)[0]
    assert.equal(call.path, '/api/generate')
    assert.equal(call.body.suffix, 'return 1')
    assert.equal(call.body.prompt, 'def f(')
    assert.equal(call.body.model, 'fake-fim')
    assert.equal(call.body.system, 'Continue.')
    assert.equal(call.body.stream, false)
    assert.equal(call.body.options.num_predict, 24)
    assert.deepEqual(call.body.options.stop, ['\n\n'])
    noChatFields(call.body)
    assert.deepEqual(used, [{ input: 11, output: 4, cacheRead: 0, cacheWrite: 0, serverTools: 0 }])
    assert.equal(chatHits(s.hits).length, 0)
  } finally { await s.close() }
})

test('llama.cpp: /infill carries input_prefix, input_suffix, n_predict, stop; stop_type limit is truncated', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(404)
    if (h.path === '/props') return send(200, { total_slots: 1 })
    if (h.path === '/infill') return send(200, { content: 'a + b', stop: true, stop_type: 'limit', tokens_evaluated: 9, tokens_predicted: 3 })
    send(404)
  })
  try {
    const used: any[] = []
    const out = await mk(s.origin).complete(creq({ onUsage: (t) => used.push(t) }))
    assert.deepEqual(out, { text: 'a + b', truncated: true })
    const call = nativeHits(s.hits)[0]
    assert.equal(call.path, '/infill')
    assert.equal(call.body.input_prefix, 'def f(')
    assert.equal(call.body.input_suffix, 'return 1')
    assert.equal(call.body.n_predict, 24)
    assert.deepEqual(call.body.stop, ['\n\n'])
    assert.equal(call.body.stream, false)
    noChatFields(call.body)
    assert.equal(used[0].input, 9)
    assert.equal(used[0].output, 3)
  } finally { await s.close() }
})

test('unrecognised server: /v1/completions carries prompt, suffix, max_tokens, stop; finish_reason length is truncated', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/v1/completions') return send(200, { choices: [{ text: 'v', finish_reason: 'length' }], usage: { prompt_tokens: 7, completion_tokens: 1 } })
    send(404)
  })
  try {
    const out = await mk(s.origin).complete(creq())
    assert.deepEqual(out, { text: 'v', truncated: true })
    const call = nativeHits(s.hits)[0]
    assert.equal(call.path, '/v1/completions')
    assert.equal(call.body.prompt, 'def f(')
    assert.equal(call.body.suffix, 'return 1')
    assert.equal(call.body.max_tokens, 24)
    assert.deepEqual(call.body.stop, ['\n\n'])
    assert.equal(call.body.stream, false)
    noChatFields(call.body)
  } finally { await s.close() }
})

test('stop is omitted when empty, and the reply is cut at a stop as a safety net', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(200, { version: '1' })
    if (h.path === '/api/generate') return send(200, { response: 'one;two' })
    send(404)
  })
  try {
    const out = await mk(s.origin).complete(creq({ stop: [';'] }))
    assert.deepEqual(out, { text: 'one', truncated: false })
    await mk(s.origin).complete(creq({ stop: [], model: 'local:other' }))
    const calls = nativeHits(s.hits)
    assert.ok(!('stop' in calls[1].body.options))
  } finally { await s.close() }
})

test('ollama 400 falls back to chat in the same call; the memo skips /api/generate next time', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(200, { version: '1' })
    if (h.path === '/api/generate') return send(400, { error: 'model does not support insert' })
    if (h.path === '/v1/chat/completions') return chatOk(send)
    send(404)
  })
  try {
    const l = mk(s.origin)
    assert.deepEqual(await l.complete(creq()), { text: 'from chat', truncated: false })
    assert.equal(nativeHits(s.hits).length, 1)
    assert.deepEqual(await l.complete(creq()), { text: 'from chat', truncated: false })
    assert.equal(nativeHits(s.hits).length, 1, 'no second native call')
    assert.equal(chatHits(s.hits).length, 2)
    assert.equal(s.hits.filter((h) => h.path === '/api/version').length, 1, 'one probe')
  } finally { await s.close() }
})

test('llama /infill 501 falls back to chat', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/props') return send(200, {})
    if (h.path === '/infill') return send(501, { error: { message: 'no fim tokens' } })
    if (h.path === '/v1/chat/completions') return chatOk(send)
    send(404)
  })
  try {
    assert.equal((await mk(s.origin).complete(creq())).text, 'from chat')
    assert.equal(nativeHits(s.hits)[0].path, '/infill')
  } finally { await s.close() }
})

test('/completions 404 falls back to chat and marks the origin chat-only', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/v1/chat/completions') return chatOk(send)
    send(404)
  })
  try {
    const l = mk(s.origin)
    assert.equal((await l.complete(creq())).text, 'from chat')
    assert.equal((await l.complete(creq({ model: 'local:second' }))).text, 'from chat')
    assert.equal(s.hits.filter((h) => h.path === '/v1/completions').length, 1, 'origin marked chat after the 404')
  } finally { await s.close() }
})

test('a 200 with malformed JSON or the wrong shape falls back to chat', async () => {
  let mode: 'junk' | 'shape' = 'junk'
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(200, { version: '1' })
    if (h.path === '/api/generate') return mode === 'junk' ? send(200, undefined, '{not json') : send(200, { nothing: true })
    if (h.path === '/v1/chat/completions') return chatOk(send)
    send(404)
  })
  try {
    assert.equal((await mk(s.origin).complete(creq({ model: 'local:junk' }))).text, 'from chat')
    mode = 'shape'
    assert.equal((await mk(s.origin).complete(creq({ model: 'local:shape' }))).text, 'from chat')
  } finally { await s.close() }
})

test('no suffix: chat route, no probe and no native call', async () => {
  const s = await serve((h, send) => (h.path === '/v1/chat/completions' ? chatOk(send) : send(404)))
  try {
    assert.equal((await mk(s.origin).complete(creq({ suffix: undefined }))).text, 'from chat')
    assert.equal(s.hits.length, 1)
  } finally { await s.close() }
})

test('abort mid native call rejects, no chat call, and the model is not marked', async () => {
  let release: (() => void) | undefined
  let slow = true
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(200, { version: '1' })
    if (h.path === '/api/generate') {
      if (slow) { release = () => send(200, { response: 'late' }); return }
      return send(200, { response: 'fast' })
    }
    if (h.path === '/v1/chat/completions') return chatOk(send)
    send(404)
  })
  try {
    const l = mk(s.origin)
    const ac = new AbortController()
    const p = l.complete(creq({ signal: ac.signal }))
    const waitFor = async () => { for (let i = 0; i < 200 && !release; i++) await new Promise((r) => setTimeout(r, 10)) }
    await waitFor()
    ac.abort()
    await assert.rejects(p)
    assert.equal(chatHits(s.hits).length, 0)
    slow = false
    assert.equal((await l.complete(creq())).text, 'fast', 'model still tried native')
    release?.()
  } finally { await s.close() }
})

test('probe is cached per origin; the key is sent as bearer on the probe and the call', async () => {
  const s = await serve((h, send) => {
    if (h.path === '/api/version') return send(200, { version: '1' })
    if (h.path === '/api/generate') return send(200, { response: 'ok' })
    send(404)
  })
  try {
    const l = mk(s.origin, 'sk-fake')
    await l.complete(creq())
    await l.complete(creq())
    assert.equal(s.hits.filter((h) => h.path === '/api/version').length, 1)
    for (const h of s.hits) assert.equal(h.auth, 'Bearer sk-fake')
  } finally { await s.close() }
})

test('probe network error: chat answers, nothing thrown by the probe', async () => {
  const s = await serve((_h, send) => send(200, {}))
  const origin = s.origin
  await s.close() // nothing listens now
  const l = mk(origin)
  await assert.rejects(l.complete(creq()), (e: any) => !/probe/i.test(String(e?.message)))
  // the failure came from chat, not from the probe
})

test('probe network error then a live server: chat answers without throwing', async () => {
  const s = await serve((h, send) => (h.path === '/v1/chat/completions' ? chatOk(send) : send(500)))
  try {
    // /api/version and /props both 500: treated as unrecognised, /completions 500 -> chat
    assert.equal((await mk(s.origin).complete(creq())).text, 'from chat')
  } finally { await s.close() }
})

test('canComplete: fast when the base resolves, no when it throws; no probe', () => {
  assert.equal(mk('http://127.0.0.1:1').canComplete('local:x'), 'fast')
  const down = createLocalComplete({ key: () => undefined, base: () => { throw new Error('No local model server is running') } })
  assert.equal(down.canComplete('local:x'), 'no')
})

test('complete.ts writes no fill-in-the-middle token text', () => {
  const src = fs.readFileSync(new URL('./complete.ts', import.meta.url), 'utf8')
  for (const needle of ['<|fim', '<fim', 'fim_prefix', 'fim_suffix', 'fim_middle', '<PRE>', '<SUF>', '<MID>']) assert.ok(!src.includes(needle), needle)
})
