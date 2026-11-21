import assert from 'node:assert/strict'
import { test } from 'node:test'
import Anthropic from '@anthropic-ai/sdk'
import { createClaude, describeApiError, errorDetails, STRICT_REJECTED, guardTiming, isTransient, retryDelay, withGuards, type ClaudeClient, type TurnRequest } from './claude.js'
import { createFireworks } from './providers/fireworks.js'
import { createOpenAI } from './providers/openai.js'
import { ProviderError, StreamStall, TtftTimeout, failure } from './providers/wire.js'
import { HttpError } from './util.js'
import { log } from './log.js'

guardTiming.retryMs = 1
guardTiming.scale = 0.001
const msg = { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } as any
const guards = () => ({
  usage: { check: () => undefined, record() {}, pause() {} } as any,
  settings: () => ({ halted: false }) as any, onBudgetRefusal() {}, audit() {},
})
const R = (o: Partial<TurnRequest> = {}) => ({ model: 'anthropic:x', system: [], messages: [], tools: [], ...o }) as unknown as TurnRequest
const H = { start() {}, delta() {} } as any
const drop = () => Object.assign(new TypeError('terminated'), { cause: Object.assign(new Error('other side closed'), { name: 'SocketError', code: 'UND_ERR_SOCKET' }) })
const clientFailing = (errs: unknown[], streamFirst = false) => {
  let n = 0
  const c: ClaudeClient = { async stream(_r, h) { n++; if (streamFirst && n === 1) h.start('text'); const e = errs.shift(); if (e) throw e; return msg }, review: async () => ({}) as any }
  return { c, calls: () => n }
}

test('retries once on a transient pre-output failure', async () => {
  const { c, calls } = clientFailing([drop()])
  await withGuards(c, guards()).stream(R(), H)
  assert.equal(calls(), 2)
})
test('gives up after 4 retries (5 attempts)', async () => {
  const { c, calls } = clientFailing(Array.from({ length: 9 }, drop))
  await assert.rejects(withGuards(c, guards()).stream(R(), H))
  assert.equal(calls(), 5)
})
test('emits model_retry per retry and model_error on final failure', async () => {
  const rows: any[] = []
  const { c } = clientFailing(Array.from({ length: 9 }, drop))
  await assert.rejects(withGuards(c, { ...guards(), trace: (r) => rows.push(r) }).stream(R(), H))
  assert.deepEqual(rows.map((r) => r.type), ['model_retry', 'model_retry', 'model_retry', 'model_retry', 'model_error'])
  assert.equal(rows[0].attempt, 1)
  assert.equal(rows[4].terminal, true)
})
test('a retry re-checks the budget', async () => {
  let checks = 0
  const g = { ...guards(), usage: { check: () => (++checks === 2 ? ({ message: 'over budget', scope: 'feature', key: 'k' } as any) : undefined), record() {}, pause() {} } as any }
  const { c, calls } = clientFailing([drop(), drop()])
  await assert.rejects(withGuards(c, g).stream(R(), H), /over budget/)
  assert.equal(calls(), 1)
})
test('abort during backoff stops promptly', async () => {
  guardTiming.retryMs = 5000
  try {
    const ac = new AbortController()
    const { c, calls } = clientFailing([drop(), drop()])
    const t0 = Date.now()
    const p = withGuards(c, guards()).stream(R({ signal: ac.signal }), H)
    setTimeout(() => ac.abort(), 20)
    await assert.rejects(p)
    assert.ok(Date.now() - t0 < 1000)
    assert.equal(calls(), 1)
  } finally { guardTiming.retryMs = 1 }
})
test('no retry once output streamed', async () => {
  const { c, calls } = clientFailing([drop()], true)
  await assert.rejects(withGuards(c, guards()).stream(R(), H))
  assert.equal(calls(), 1)
})
test('no retry on 400/401, usage limit, or abort', async () => {
  for (const e of [new ProviderError('OpenAI', 400, 'bad'), new ProviderError('OpenAI', 401, 'no'), new ProviderError('OpenAI', 500, 'You hit your usage limit', { code: 'usage_limit_reached' })]) {
    const { c, calls } = clientFailing([e])
    await assert.rejects(withGuards(c, guards()).stream(R(), H))
    assert.equal(calls(), 1)
  }
  const ac = new AbortController()
  ac.abort()
  const { c, calls } = clientFailing([drop()])
  await assert.rejects(withGuards(c, guards()).stream(R({ signal: ac.signal }), H))
  assert.equal(calls(), 1)
})

test('an owner Stop is not logged as a model failure; a real failure still warns', async (t) => {
  const warn = t.mock.method(log, 'warn', () => {})
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(withGuards(clientFailing([Object.assign(new Error('x'), { name: 'AbortError' })]).c, guards()).stream(R({ signal: ac.signal }), H))
  await assert.rejects(withGuards(clientFailing([new ProviderError('OpenAI', 400, 'bad')]).c, guards()).stream(R(), H))
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments[1]), ['model stream failed']) // only the 400
})

test('isTransient', () => {
  assert.ok(isTransient(new Anthropic.APIConnectionError({ message: 'x' })))
  assert.ok(isTransient(new Anthropic.APIError(undefined, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', new Headers())))
  assert.ok(isTransient(Anthropic.APIError.generate(529, undefined, 'x', new Headers())))
  assert.ok(!isTransient(Anthropic.APIError.generate(400, undefined, 'x', new Headers())))
  assert.ok(isTransient(new ProviderError('OpenAI', undefined, 'ended')))
  assert.ok(isTransient(new ProviderError('OpenAI', 502, 'x')))
  assert.ok(!isTransient(new ProviderError('OpenAI', undefined, 'x', { code: 'invalid_prompt' })))
  assert.ok(!isTransient(Object.assign(new Error('a'), { name: 'AbortError' })))
  assert.ok(isTransient(drop()))
})

test('openai error event keeps message, code and request id', async () => {
  const body = 'data: ' + JSON.stringify({ type: 'error', error: { message: 'Server hiccup', code: 'server_error' } }) + '\n\n'
  const f = (async () => new Response(body, { status: 200, headers: { 'x-request-id': 'req_1' } })) as unknown as typeof fetch
  const c = createOpenAI({ key: () => 'k', fetch: f })
  const e: any = await c.stream(R({ model: 'openai:gpt-5' }), H).catch((x) => x)
  assert.ok(e instanceof ProviderError)
  assert.equal(e.message, 'Server hiccup')
  assert.equal(e.code, 'server_error')
  assert.equal(e.requestId, 'req_1')
  assert.deepEqual(describeApiError(e), { message: 'OpenAI error: Server hiccup (server_error)', code: 'api_error' })
  assert.equal((errorDetails(e) as any).requestId, 'req_1')
})
test('openai error event without message keeps the raw event', async () => {
  const body = 'data: ' + JSON.stringify({ type: 'error', foo: 1 }) + '\n\n'
  const c = createOpenAI({ key: () => 'k', fetch: (async () => new Response(body)) as unknown as typeof fetch })
  const e: any = await c.stream(R({ model: 'openai:gpt-5' }), H).catch((x) => x)
  assert.match(e.message, /stream error .*"foo":1/)
})

test('describeApiError', () => {
  const ov = new Anthropic.APIError(undefined, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', new Headers())
  assert.deepEqual(describeApiError(ov), { message: 'Model provider is overloaded', code: 'overloaded' })
  assert.deepEqual(describeApiError(drop()), { message: 'Lost connection to the model provider (other side closed); try again', code: 'network' })
  assert.equal(describeApiError(new Anthropic.APIConnectionError({ message: 'x', cause: new Error('boom') })).message, 'Lost connection to the model provider (boom); try again')
  assert.deepEqual(describeApiError(new ProviderError('OpenAI', 400, 'bad')), { message: 'Model error (400): bad', code: 'api_error' })
  assert.deepEqual(describeApiError(new ProviderError('OpenAI', 429, 'x')), { message: 'Rate limited by the model provider; try again shortly', code: 'rate_limited' })
  assert.ok(!/network/.test(describeApiError(new ProviderError('OpenAI', undefined, 'The stream ended')).message))
})

test('describeApiError keeps transcript text short and safe (E1-E3)', async () => {
  const mk = (status: number, type: string, message: string) => new Anthropic.APIError(status, { type: 'error', error: { type, message }, request_id: 'req_x' }, `${status} {"type":"error"}`, new Headers())
  assert.equal(describeApiError(mk(400, 'invalid_request_error', 'messages.0: bad')).message, 'The model provider rejected the request')
  assert.equal(describeApiError(mk(400, 'invalid_request_error', 'Your credit balance is too low')).message, 'The Claude account has a billing problem')
  assert.equal(describeApiError(mk(403, 'permission_error', 'nope')).message, 'The Claude API key is not allowed to do that')
  assert.equal(describeApiError(mk(404, 'not_found_error', 'model: x')).message, 'The model provider could not find that model or resource')
  const u = describeApiError(mk(418, 'weird_error', `see ${process.env.HOME}/secret sk-ant-${'a'.repeat(40)} ${'z'.repeat(400)}`))
  assert.ok(u.message.length < 260 && !u.message.includes(process.env.HOME!) && !u.message.includes('sk-ant-aaaa') && !u.message.includes('req_x'), u.message)
  assert.equal(u.code, 'api_error')
  assert.equal(describeApiError(new ProviderError('OpenAI', 502, '<html>bad gateway</html>')).message.includes('<'), false)
  assert.deepEqual(describeApiError(new Error('SQLITE_ERROR /Users/me/x.db')), { message: 'Something went wrong; try again', code: 'internal' })
  assert.deepEqual(describeApiError(new HttpError(404, 'No such file')), { message: 'No such file', code: 'internal' })
  const res = new Response('<html>' + 'x'.repeat(500), { status: 502 })
  assert.equal((await failure('OpenAI', res)).message, '')
})

test('retryDelay: backoff grows, jitters within 20%, caps at 8s', () => {
  guardTiming.retryMs = 500
  try {
    const e = Anthropic.APIError.generate(529, undefined, 'x', new Headers())
    for (const [n, base] of [[1, 500], [2, 1000], [3, 2000], [4, 4000]] as const) {
      const d = retryDelay(e, n)!
      assert.ok(d >= base * 0.8 - 1 && d <= base * 1.2 + 1, `${n}: ${d}`)
    }
    assert.equal(retryDelay(e, 5), null)
  } finally { guardTiming.retryMs = 1 }
})
test('retryDelay honors Retry-After up to 30s, gives up beyond', () => {
  guardTiming.scale = 1
  try {
    const mk = (status: number, h: Record<string, string>) => Anthropic.APIError.generate(status, undefined, 'x', new Headers(h))
    assert.equal(retryDelay(mk(529, { 'retry-after': '3' }), 1), 3000)
    assert.equal(retryDelay(mk(529, { 'retry-after-ms': '1500' }), 1), 1500)
    assert.equal(retryDelay(mk(529, { 'retry-after': '30' }), 1), 30000)
    assert.equal(retryDelay(mk(529, { 'retry-after': '31' }), 1), null)
    assert.equal(retryDelay(new ProviderError('OpenAI', 503, 'x', { retryAfter: 2 }), 1), 2000)
  } finally { guardTiming.scale = 0.001 }
})
test('retryDelay: Anthropic 429 gets two guard retries', () => {
  const a = Anthropic.APIError.generate(429, undefined, 'slow', new Headers({ 'retry-after': '2' }))
  assert.ok(retryDelay(a, 1) !== null)
  assert.ok(retryDelay(a, 2) !== null)
  assert.equal(retryDelay(a, 3), null)
  assert.ok(retryDelay(Anthropic.APIError.generate(429, undefined, 'slow', new Headers()), 1)! >= 4) // floor of 4 steps
})
const TPM = 'Rate limit reached for gpt-6.1-sol in organization org-test on tokens per min (TPM): Limit 1000000, Used 918766, Requested 100510. Please try again in 1.156s. Visit https://platform.openai.com/account/rate-limits to learn more.'
const inStream = (message = TPM, o: ConstructorParameters<typeof ProviderError>[3] = { code: 'rate_limit_exceeded' }) => new ProviderError('OpenAI', undefined, message, o)
test('retryDelay: in-stream TPM limit (no status) retries twice, waiting the hint but at least 4 steps', () => {
  guardTiming.scale = 1
  try {
    const w = retryDelay(inStream(), 1)!
    assert.ok(w >= 1156 && w < 1200)
    assert.ok(retryDelay(inStream(), 2)! >= 1156)
    assert.equal(retryDelay(inStream(), 3), null)
    assert.equal(retryDelay(inStream('Please try again in 20ms.'), 1), 20)
    assert.equal(retryDelay(inStream('Please try again in 2ms.'), 1), 4) // floor: 4 steps of 1ms
    assert.equal(retryDelay(inStream('try again in 1m3s'), 1), null) // 63s is over the 30s cap
    assert.ok(retryDelay(inStream('rate limited'), 1)! >= 4) // no hint: backoff, same floor
    assert.equal(retryDelay(new ProviderError('OpenAI', 429, 'slow', { retryAfter: 2 }), 1), 2000)
    assert.equal(retryDelay(new ProviderError('OpenAI', 429, 'slow', { retryAfter: 120 }), 1), null)
    assert.equal(retryDelay(inStream('Please try again in 6m0s.'), 1), null)
  } finally { guardTiming.scale = 0.001 }
})
test('retryDelay: rate-limit codes that are really quota or plan limits are not retried', () => {
  for (const e of [inStream('x', { code: 'insufficient_quota' }), inStream('You exceeded your current quota', { code: 'rate_limit_exceeded' }), inStream('You hit your usage limit'), new ProviderError('OpenAI', 429, 'slow', { resetsInSeconds: 60 }), new ProviderError('OpenAI', 429, 'slow', { resetsAt: 1 }), new ProviderError('OpenAI', 429, 'You have hit your usage limit')]) assert.equal(retryDelay(e, 1), null)
  assert.equal(retryDelay(Object.assign(new Error('a'), { name: 'AbortError' }), 1), null)
})
test('describeApiError: in-stream rate limit is friendly and leaks no org id', () => {
  const d = describeApiError(inStream())
  assert.equal(d.code, 'rate_limited')
  assert.doesNotMatch(d.message, /org-/)
})
test('withGuards: an in-stream rate limit is retried, with the budget re-checked', async () => {
  const { c, calls } = clientFailing([inStream()])
  let checks = 0
  const g = { ...guards(), usage: { check: () => { checks++; return undefined }, record() {}, pause() {} } as any }
  assert.equal(await withGuards(c, g).stream(R(), H), msg)
  assert.equal(calls(), 2)
  assert.equal(checks, 2)
  const t = clientFailing([inStream(), inStream(), inStream()])
  await assert.rejects(withGuards(t.c, guards()).stream(R(), H))
  assert.equal(t.calls(), 3)
})
test('retryDelay: terminal errors', () => {
  for (const e of [Anthropic.APIError.generate(400, undefined, 'bad', new Headers()), Anthropic.APIError.generate(401, undefined, 'no', new Headers()), new ProviderError('OpenAI', 403, 'no'), new ProviderError('OpenAI', 400, 'ctx', { code: 'context_length_exceeded' }), Object.assign(new Error('a'), { name: 'AbortError' })]) assert.equal(retryDelay(e, 1), null)
})
test('a typed stream stall is transient and retried', async () => {
  assert.ok(isTransient(new StreamStall(90_000)))
  const { c, calls } = clientFailing([new StreamStall(90_000)])
  await withGuards(c, guards()).stream(R(), H)
  assert.equal(calls(), 2)
})
test('sse idle watchdog throws the typed StreamStall', async () => {
  const { sse } = await import('./providers/wire.js')
  const res = new Response(new ReadableStream({ start() {} }))
  await assert.rejects(async () => { for await (const _ of sse(res, 20)) void _ }, (e) => e instanceof StreamStall && /stalled/.test((e as Error).message))
})

const sseRes = (chunks: { at: number; text: string }[], open = true) => new Response(new ReadableStream({
  start(c) { const e = new TextEncoder(); for (const k of chunks) setTimeout(() => c.enqueue(e.encode(k.text)), k.at); if (!open) setTimeout(() => c.close(), Math.max(...chunks.map((k) => k.at)) + 5) },
}))
async function logged<T>(fn: () => Promise<T>): Promise<{ r: PromiseSettledResult<T>; lines: any[] }> {
  const orig = process.stderr.write.bind(process.stderr)
  const lines: any[] = []
  process.stderr.write = ((x: any) => { try { lines.push(JSON.parse(String(x))) } catch { /* not ours */ } return true }) as any
  const r = await fn().then((value) => ({ status: 'fulfilled', value }) as const, (reason) => ({ status: 'rejected', reason }) as const)
  process.stderr.write = orig as any
  return { r, lines: lines.filter((l) => l.msg === 'model stream timing') }
}
test('TTFT cap: keepalives alone do not count as a first token', async () => {
  const { sse } = await import('./providers/wire.js')
  const res = sseRes([{ at: 5, text: ': ping\n\n' }, { at: 15, text: 'event: ping\ndata: {}\n\n' }, { at: 30, text: 'data: {"type":"response.created"}\n\n' }, { at: 45, text: 'data: {"type":"response.in_progress"}\n\n' }])
  const { r, lines } = await logged(async () => { for await (const _ of sse(res, 1000, { provider: 'openai', model: 'openai:x', source: 'user', ttftMs: 80 })) void _ })
  assert.equal(r.status, 'rejected')
  const e = (r as PromiseRejectedResult).reason
  assert.ok(e instanceof TtftTimeout && e instanceof StreamStall && /no first token after/.test(e.message))
  assert.ok(isTransient(e))
  assert.match(describeApiError(new TtftTimeout(180_000)).message, /didn't start answering within 3 minutes/)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].fields.outcome, 'ttft_timeout')
  assert.equal(lines[0].fields.ttftMs, undefined)
  assert.deepEqual(lines[0].fields.events, { ping: 1, 'response.created': 1, 'response.in_progress': 1 })
})
test('TTFT cap: a real event before the cap succeeds and logs ttftMs without content @quarantine', { skip: !process.env.QUARANTINE && 'quarantined' }, async () => {
  const { sse } = await import('./providers/wire.js')
  const res = sseRes([{ at: 5, text: 'data: {"type":"response.created"}\n\n' }, { at: 30, text: 'data: {"type":"response.output_text.delta","delta":"SECRET"}\n\n' }, { at: 400, text: 'data: [DONE]\n\n' }], false)
  const { r, lines } = await logged(async () => { let n = 0; for await (const _ of sse(res, 1000, { provider: 'openai', model: 'openai:x', ttftMs: 150 })) n++; return n })
  assert.equal(r.status, 'fulfilled')
  assert.equal(lines.length, 1)
  assert.equal(lines[0].fields.outcome, 'ok')
  assert.ok(lines[0].fields.ttftMs >= 25 && lines[0].fields.ttftMs < 150)
  assert.ok(lines[0].fields.totalMs >= 400)
  assert.doesNotMatch(JSON.stringify(lines[0]), /SECRET/)
})

test('budget and halted refusals show their real text', async () => {
  const over = { message: 'Daily spend limit reached ($5.00 of $5.00).', scope: 'total', key: 'k' }
  const budget = withGuards(clientFailing([]).c, { ...guards(), usage: { check: () => over, record() {}, pause() {} } as any })
  await assert.rejects(budget.stream(R(), H), (e: unknown) => { assert.deepEqual(describeApiError(e), { message: over.message, code: 'budget' }); return true })
  const halted = withGuards(clientFailing([]).c, { ...guards(), settings: () => ({ halted: true }) as any })
  await assert.rejects(halted.stream(R(), H), (e: unknown) => { assert.deepEqual(describeApiError(e), { message: 'Boathouse is stopped. Resume in Settings.', code: 'halted' }); return true })
})

test('a missing Claude key shows the real hint (Settings → Models)', async () => {
  const c = createClaude(undefined)
  await assert.rejects(c.stream(R(), H), (e: unknown) => {
    const d = describeApiError(e)
    assert.equal(d.code, 'config')
    assert.match(d.message, /Settings → Models/)
    assert.doesNotMatch(d.message, /Dev mode|Providers/)
    return true
  })
})

test('strict fallback regex: a bare tools.N 400 does not disable strict', () => {
  assert.ok(!STRICT_REJECTED.test('tools.3.custom.input_schema: invalid'))
  assert.ok(STRICT_REJECTED.test('strict tool use is not supported'))
  assert.ok(STRICT_REJECTED.test('tools.0: additionalproperties must be false'))
  assert.ok(STRICT_REJECTED.test('Schemas contains too many optional parameters (45), which would make grammar compilation inefficient. Reduce the number of optional parameters in your tool schemas (limit: 24).'.toLowerCase()))
})

test('review: the caller signal aborts the Anthropic call; withGuards forwards it', async () => {
  const real = globalThis.fetch
  let seen: AbortSignal | undefined
  globalThis.fetch = ((_u: unknown, init: any) => new Promise((_, no) => { seen = init.signal; init.signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))) })) as typeof fetch
  try {
    const c = createClaude('sk-test')
    const ac = new AbortController()
    const p = withGuards(c, guards()).review({ model: 'claude-haiku-5-5', system: 's', user: 'u', schema: {}, signal: ac.signal })
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(seen && !seen.aborted)
    ac.abort()
    await assert.rejects(p)
    assert.equal(seen!.aborted, true)
    const pre = new AbortController(); pre.abort()
    await assert.rejects(withGuards(c, guards()).review({ model: 'claude-haiku-5-5', system: 's', user: 'u', schema: {}, signal: pre.signal })) // already aborted: never completes
  } finally { globalThis.fetch = real }
})

test('review: the caller signal aborts OpenAI and Fireworks calls', async () => {
  for (const make of [
    (f: typeof fetch) => createOpenAI({ key: () => 'k', fetch: f }),
    (f: typeof fetch) => createFireworks({ key: () => 'k', fetch: f }),
  ]) {
    let seen: AbortSignal | undefined
    const f = ((_u: unknown, init: any) => new Promise((_, no) => { seen = init.signal; init.signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))) })) as typeof fetch
    const ac = new AbortController()
    const p = make(f).review({ model: 'openai:gpt-5-mini', system: 's', user: 'u', schema: {}, signal: ac.signal })
    await new Promise((r) => setTimeout(r, 10))
    ac.abort()
    await assert.rejects(p)
    assert.equal(seen!.aborted, true)
  }
})
