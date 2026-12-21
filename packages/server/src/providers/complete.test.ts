import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ConfigError, type ClaudeClient, type CompletionRequest } from '../claude.js'
import { createLocalComplete } from '../plugins/local/complete.js'
import { createFireworks, toCompletionBody } from './fireworks.js'
import { createOpenAI } from './openai.js'
import { setProviderCompleter } from './cliclient.js'
import { createRouter } from './router.js'
import { cutAtStop, ProviderError } from './wire.js'

type Seen = { url: string; headers: Record<string, string>; body: any }
const fake = (reply: () => Response, seen: Seen[] = []) => ((async (url: string, init: any) => { seen.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) }); return reply() }) as unknown as typeof fetch)
const chatReply = (text: string, finish = 'stop') => () => new Response(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: finish }], usage: { prompt_tokens: 12, completion_tokens: 3 } }))
const creq = (o: Partial<CompletionRequest> = {}): CompletionRequest => ({ model: 'local:tiny', prompt: 'def f(', maxTokens: 24, stop: ['\n\n'], source: 'inline-complete', ...o })

test('toCompletionBody: small cap and stop, no tools, no tool_choice, no reasoning, not streamed', () => {
  const b = toCompletionBody(creq({ system: 'Continue the code.' }), 'tiny') as any
  assert.equal(b.max_tokens, 24)
  assert.deepEqual(b.stop, ['\n\n'])
  assert.equal(b.stream, false)
  assert.deepEqual(b.messages, [{ role: 'system', content: 'Continue the code.' }, { role: 'user', content: 'def f(' }])
  for (const k of ['tools', 'tool_choice', 'reasoning_effort']) assert.ok(!(k in b), k)
  assert.match(JSON.stringify(toCompletionBody(creq({ suffix: 'return 1' }), 'tiny')), /return 1/)
  assert.ok(!('stop' in (toCompletionBody(creq({ stop: undefined }), 'tiny'))))
})

test('fireworks complete: wire body, reply text, usage reported, finish length is truncated', async () => {
  const seen: Seen[] = []
  const used: unknown[] = []
  const c = createFireworks({ key: () => 'fw', fetch: fake(chatReply('x, y):', 'length'), seen), base: 'http://fw.test/v1' })
  const out = await c.complete!(creq({ model: 'fireworks:m', onUsage: (t) => used.push(t) }))
  assert.deepEqual(out, { text: 'x, y):', truncated: true })
  assert.equal(seen[0].url, 'http://fw.test/v1/chat/completions')
  assert.equal(seen[0].body.max_tokens, 24)
  assert.equal(seen[0].body.stream, false)
  assert.ok(!('tools' in seen[0].body) && !('tool_choice' in seen[0].body))
  assert.deepEqual(used, [{ input: 12, output: 3, cacheRead: 0, cacheWrite: 0, serverTools: 0 }])
  assert.equal(c.canComplete!('fireworks:m'), 'fast')
})

test('fireworks complete: a 400 surfaces as ProviderError with its status', async () => {
  const c = createFireworks({ key: () => 'k', fetch: fake(() => new Response(JSON.stringify({ error: { message: 'bad request' } }), { status: 400 })), base: 'http://fw.test/v1' })
  await assert.rejects(c.complete!(creq()), (e: any) => e instanceof ProviderError && e.status === 400 && /bad request/.test(e.message))
})

test('local complete: wire body on the base it is given, status passthrough, canComplete follows the base', async () => {
  const seen: Seen[] = []
  const l = createLocalComplete({ key: () => undefined, fetch: fake(chatReply('ok'), seen), base: () => 'http://127.0.0.1:48001/v1/' })
  assert.deepEqual(await l.complete(creq()), { text: 'ok', truncated: false })
  assert.equal(seen[0].url, 'http://127.0.0.1:48001/v1/chat/completions')
  assert.equal(seen[0].headers.authorization, 'Bearer local')
  assert.equal(seen[0].body.model, 'tiny')
  assert.equal(seen[0].body.max_tokens, 24)
  assert.deepEqual(seen[0].body.stop, ['\n\n'])
  assert.ok(!('tools' in seen[0].body) && !('tool_choice' in seen[0].body))
  assert.equal(l.canComplete('local:tiny'), 'fast')
  const down = createLocalComplete({ key: () => undefined, base: () => { throw new Error('No local model server is running') } })
  assert.equal(down.canComplete('local:tiny'), 'no')
  const bad = createLocalComplete({ key: () => undefined, fetch: fake(() => new Response('{"error":"nope"}', { status: 400 })), base: () => 'http://127.0.0.1:48001/v1' })
  await assert.rejects(bad.complete(creq()), (e: any) => e instanceof ProviderError && e.status === 400)
})

const sse = (events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')

test('openai complete: Responses body has max_output_tokens, store false, no tools; stop cut client-side; usage recorded', async () => {
  const seen: Seen[] = []
  const body = sse([{ type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'a + b\n\nextra' }] }], usage: { input_tokens: 10, output_tokens: 4 } } }])
  const used: any[] = []
  const r = creq({ model: 'openai:gpt-5', onUsage: (t) => used.push(t) })
  const c = createOpenAI({ key: () => 'sk-test', fetch: fake(() => new Response(body), seen) })
  assert.deepEqual(await c.complete!(r), { text: 'a + b', truncated: false })
  assert.equal(seen[0].url, 'https://api.openai.com/v1/responses')
  assert.equal(seen[0].body.max_output_tokens, 24)
  assert.equal(seen[0].body.store, false)
  assert.ok(!('tools' in seen[0].body) && !('tool_choice' in seen[0].body))
  assert.deepEqual(used, [{ input: 10, output: 4, cacheRead: 0, cacheWrite: 0, serverTools: 0 }])
  assert.equal(r.paid?.billing, 'api_key') // recorded the way review does
  assert.equal(c.canComplete!('openai:gpt-5'), 'slow')
})

test('openai complete: max_output_tokens stop reports truncated', async () => {
  const body = sse([{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'message', content: [{ type: 'output_text', text: 'abc' }] }] } }])
  const c = createOpenAI({ key: () => 'k', fetch: fake(() => new Response(body)) })
  assert.deepEqual(await c.complete!(creq({ model: 'openai:gpt-5', stop: undefined })), { text: 'abc', truncated: true })
})

test('cutAtStop: earliest match wins, the stop is dropped, no stop leaves the text', () => {
  assert.deepEqual(cutAtStop('a;b\nc', [';', '\n']), { text: 'a', stopped: true })
  assert.deepEqual(cutAtStop('abc', undefined), { text: 'abc', stopped: false })
  assert.deepEqual(cutAtStop('abc', ['']), { text: 'abc', stopped: false })
})

setProviderCompleter('local', createLocalComplete)
test('router: with no completer registered, local cannot complete (the router has none of its own)', async () => {
  setProviderCompleter('local', undefined)
  try {
    const r = createRouter(() => undefined, undefined, () => 'http://127.0.0.1:48001/v1')
    assert.equal(r.canComplete!('local:tiny'), 'no')
    await assert.rejects(r.complete!(creq({ model: 'local:tiny' })), ConfigError)
  } finally { setProviderCompleter('local', createLocalComplete) }
})

test('router: canComplete is no for claude-cli, cursor and grok even with no client registered; slow for openai; local follows the base', async () => {
  const none = createRouter(() => undefined, undefined, undefined, undefined, () => undefined, () => undefined)
  for (const m of ['claude-cli:claude-opus-5-5', 'cursor:auto', 'grok:grok-4.7', 'anthropic:claude-opus-5-5']) assert.equal(none.canComplete!(m), 'no', m)
  assert.equal(none.canComplete!('openai:gpt-5'), 'slow')
  assert.equal(none.canComplete!('local:tiny'), 'no') // no local server
  const withLocal = createRouter(() => undefined, undefined, () => 'http://127.0.0.1:48001/v1')
  assert.equal(withLocal.canComplete!('local:tiny'), 'fast')
})

test('router: complete on a cursor, grok or plan model rejects with a ConfigError and never reaches a client', async () => {
  let touched = 0
  const spy = { stream: async () => { touched++; return {} as never }, review: async () => { touched++; return {} }, complete: async () => { touched++; return { text: '', truncated: false } } } as unknown as ClaudeClient
  const r = createRouter(() => undefined, undefined, undefined, undefined, () => spy, () => spy)
  for (const model of ['cursor:auto', 'grok:grok-4.7', 'claude-cli:claude-opus-5-5']) await assert.rejects(r.complete!(creq({ model })), ConfigError, model)
  assert.equal(touched, 0)
})

test('router: a local model completes through the chat-completions wire on the router base', async () => {
  const seen: Seen[] = []
  const r = createRouter(() => undefined, fake(chatReply('hi'), seen), () => 'http://127.0.0.1:48001/v1')
  assert.deepEqual(await r.complete!(creq()), { text: 'hi', truncated: false })
  assert.equal(seen[0].url, 'http://127.0.0.1:48001/v1/chat/completions')
})
