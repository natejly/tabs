import assert from 'node:assert/strict'
import { test } from 'node:test'
import Anthropic from '@anthropic-ai/sdk'
import { describeApiError, errorDetails, isTransient, withGuards, type ClaudeClient, type TurnRequest } from './claude.js'
import { createOpenAI } from './providers/openai.js'
import { ProviderError } from './providers/wire.js'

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
test('gives up after one retry', async () => {
  const { c, calls } = clientFailing([drop(), drop(), drop()])
  await assert.rejects(withGuards(c, guards()).stream(R(), H))
  assert.equal(calls(), 2)
})
test('no retry once output streamed', async () => {
  const { c, calls } = clientFailing([drop()], true)
  await assert.rejects(withGuards(c, guards()).stream(R(), H))
  assert.equal(calls(), 1)
})
test('no retry on 400/401/429 or abort', async () => {
  for (const e of [new ProviderError('OpenAI', 400, 'bad'), new ProviderError('OpenAI', 401, 'no'), new ProviderError('OpenAI', 429, 'slow')]) {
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
