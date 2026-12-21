import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Msg, TurnRequest } from '../claude.js'
import { INVALID_ARGS } from './wire.js'
import { createOpenAI, fromResponse, listOpenAI, toResponsesRequest } from './openai.js'

// Hand-built from the Responses API reference (no network in tests).
const history = [
  { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
  {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'hmm', signature: 's' },
      { type: 'text', text: 'Looking.', citations: null },
      { type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: 'x' } },
      { type: 'web_search_tool_result', tool_use_id: 'srv1', content: [] },
      { type: 'tool_use', id: 'call_1', name: 'bash', input: { cmd: 'ls' }, cache_control: { type: 'ephemeral' } },
    ],
  },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'a\nb' }, { type: 'text', text: 'thanks' }] },
  { role: 'assistant', content: [{ type: 'compaction', content: 'summary' }, { type: 'text', text: 'done' }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_2', is_error: true, content: [{ type: 'text', text: 'boom' }] }] },
] as unknown as Msg[]

const req = (o: Partial<TurnRequest> = {}): TurnRequest => ({
  model: 'openai:gpt-5', system: [{ type: 'text', text: 'You are Bot.', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'Memory.' }],
  messages: history, effort: 'high',
  tools: [
    { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' },
    { name: 'bash', description: 'run', strict: true, input_schema: { type: 'object', properties: { cmd: { type: 'string' } }, additionalProperties: false }, cache_control: { type: 'ephemeral' } },
    { name: 'lazy', description: 'l', defer_loading: true, input_schema: { type: 'object', properties: {} } },
    { type: 'web_search', name: 'web_search' },
    { type: 'web_fetch_20260209', name: 'web_fetch' },
  ] as unknown as TurnRequest['tools'],
  ...o,
})

test('request: drop list applied, items translated, strict off, web_search native', () => {
  const r = toResponsesRequest(req(), 'gpt-5') as any
  assert.equal(r.instructions, 'You are Bot.\n\nMemory.')
  assert.deepEqual(r.reasoning, { effort: 'high' })
  assert.deepEqual(r.input, [
    { role: 'user', content: [{ type: 'input_text', text: 'hi' }, { type: 'input_image', image_url: 'data:image/png;base64,AAA' }] },
    { role: 'assistant', content: [{ type: 'output_text', text: 'Looking.' }] },
    { type: 'function_call', call_id: 'call_1', name: 'bash', arguments: '{"cmd":"ls"}' },
    { type: 'function_call_output', call_id: 'call_1', output: 'a\nb' },
    { role: 'user', content: [{ type: 'input_text', text: 'thanks' }] },
    { role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
    { type: 'function_call_output', call_id: 'call_2', output: 'Error: boom' },
  ])
  assert.deepEqual(r.tools.map((t: any) => t.name ?? t.type), ['bash', 'lazy', 'web_search'])
  assert.equal(r.tools[0].strict, false)
  const s = JSON.stringify(r)
  for (const bad of ['thinking', 'server_tool_use', 'tool_search', 'defer_loading', 'cache_control', 'compaction', 'web_fetch', '"signature"']) assert.ok(!s.includes(bad), bad)
  assert.equal(r.store, false)
  assert.equal(r.prompt_cache_key, 'boathouse') // no sessionId: shared fallback
  assert.equal((toResponsesRequest(req({ sessionId: 'sess-1' }), 'gpt-5') as any).prompt_cache_key, 'sess-1') // per conversation
  assert.equal((toResponsesRequest(req({ sessionId: 'a'.repeat(20) + 'b'.repeat(64) }), 'gpt-5') as any).prompt_cache_key, 'b'.repeat(64)) // long thread ids keep their unique tail
})

test('request: non-reasoning model has no reasoning; tool_choice none', () => {
  const r = toResponsesRequest(req({ toolChoice: 'none' }), 'gpt-4.1') as any
  assert.equal(r.reasoning, undefined)
  assert.equal(r.tool_choice, 'none')
})

const completed = {
  id: 'resp_1', model: 'gpt-5-2025', status: 'completed',
  output: [
    { type: 'reasoning', id: 'rs', summary: [] },
    { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', query: 'weather' } },
    { type: 'message', id: 'm1', role: 'assistant', content: [{ type: 'output_text', text: 'It is ' }, { type: 'output_text', text: 'sunny.' }] },
    { type: 'function_call', id: 'fc1', call_id: 'call_9', name: 'bash', arguments: '{"cmd":"pwd"}' },
  ],
  usage: { input_tokens: 1000, output_tokens: 50, input_tokens_details: { cached_tokens: 400 } },
}

test('response: cache writes are split out of input, never below 0; absent on older models', () => {
  const u = (d: object, n = 12000) => (fromResponse({ output: [], usage: { input_tokens: n, output_tokens: 5, input_tokens_details: d } }) as any).usage
  const w = u({ cached_tokens: 4000, cache_write_tokens: 7000, cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 4000 } })
  assert.deepEqual([w.input_tokens, w.cache_read_input_tokens, w.cache_creation_input_tokens], [1000, 4000, 7000])
  assert.equal(u({ cached_tokens: 4000, cache_write_tokens: 9000 }).input_tokens, 0)
  const o = u({ cached_tokens: 4000 })
  assert.deepEqual([o.input_tokens, o.cache_read_input_tokens, o.cache_creation_input_tokens], [8000, 4000, 0])
})

test('response: blocks, usage with cached split, stop reason', () => {
  const m = fromResponse(completed) as any
  assert.deepEqual(m.content, [
    { type: 'server_tool_use', id: 'ws_1', name: 'web_search', input: { query: 'weather' } },
    { type: 'text', text: 'It is sunny.', citations: null },
    { type: 'tool_use', id: 'call_9', name: 'bash', input: { cmd: 'pwd' } },
  ])
  assert.equal(m.stop_reason, 'tool_use')
  assert.deepEqual(m.usage, { input_tokens: 600, output_tokens: 50, cache_read_input_tokens: 400, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } })
  assert.equal((fromResponse({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }) as any).stop_reason, 'refusal')
  assert.equal((fromResponse({ output: [], incomplete_details: { reason: 'max_output_tokens' } }) as any).stop_reason, 'max_tokens')
  // Malformed arguments are marked, not silently turned into {} (the loop asks the model to resend); empty arguments are a valid no-arg call.
  assert.deepEqual((fromResponse({ output: [{ type: 'function_call', call_id: 'c', name: 'n', arguments: '{bad' }] }) as any).content[0].input, { [INVALID_ARGS]: '{bad' })
  assert.deepEqual((fromResponse({ output: [{ type: 'function_call', call_id: 'c', name: 'n', arguments: '[1]' }] }) as any).content[0].input, { [INVALID_ARGS]: '[1]' })
  assert.deepEqual((fromResponse({ output: [{ type: 'function_call', call_id: 'c', name: 'n', arguments: '' }] }) as any).content[0].input, {})
})

const ev = (type: string, o: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`
const streamBody =
  ev('response.created', { response: { id: 'resp_1' } }) +
  ev('response.output_item.added', { item: { type: 'message', id: 'm1' } }) +
  ev('response.output_text.delta', { delta: 'It is ' }) +
  ev('response.output_text.delta', { delta: 'sunny.' }) +
  ev('response.completed', { response: { ...completed, output: [completed.output[2], completed.output[3]] } }) +
  'data: [DONE]\n\n'

test('stream: handlers fire, final message synthesized, request is authed and streamed', async () => {
  const seen: any[] = []
  const f = (async (url: string, init: any) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    // split mid-event to exercise the SSE buffer
    const enc = new TextEncoder().encode(streamBody)
    return new Response(new ReadableStream({ start(c) { c.enqueue(enc.slice(0, 77)); c.enqueue(enc.slice(77)); c.close() } }), { status: 200 })
  }) as unknown as typeof fetch
  const calls: string[] = []
  const c = createOpenAI({ key: () => 'sk-test', fetch: f })
  const m = await c.stream(req(), { start: (k) => calls.push(`start:${k}`), delta: (k, t) => calls.push(`${k}:${t}`) })
  assert.deepEqual(calls, ['start:text', 'text:It is ', 'text:sunny.'])
  assert.equal(seen[0].url, 'https://api.openai.com/v1/responses')
  assert.equal(seen[0].headers.authorization, 'Bearer sk-test')
  assert.equal(seen[0].body.model, 'gpt-5')
  assert.equal(seen[0].body.stream, true)
  assert.equal(m.stop_reason, 'tool_use')
  assert.equal(c.prewarm, undefined)
})

test('stream: plan-paid completed with empty output takes items from output_item.done', async () => {
  const body = ev('response.output_item.done', { item: { type: 'message', content: [{ type: 'output_text', text: 'Hello there!' }] } }) +
    ev('response.output_item.done', { item: { type: 'function_call', call_id: 'c1', name: 'bash', arguments: '{"cmd":"ls"}' } }) +
    ev('response.completed', { response: { output: [] } })
  const f = (async () => new Response(body)) as unknown as typeof fetch
  const m = await createOpenAI({ key: () => 'k', fetch: f }).stream(req(), { start() {}, delta() {} })
  assert.deepEqual(m.content, [{ type: 'text', text: 'Hello there!', citations: null }, { type: 'tool_use', id: 'c1', name: 'bash', input: { cmd: 'ls' } }])
  assert.equal(m.stop_reason, 'tool_use')
})

test('errors: http error carries the provider message; missing key throws', async () => {
  const f = (async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 })) as unknown as typeof fetch
  await assert.rejects(createOpenAI({ key: () => 'bad', fetch: f }).stream(req(), { start() {}, delta() {} }), (e: any) => e.status === 401 && /Incorrect API key/.test(e.message))
  await assert.rejects(createOpenAI({ key: () => undefined }).stream(req({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }] }] as TurnRequest['messages'] }), { start() {}, delta() {} }), /Sign in with ChatGPT/) // no plan, no key: the same readable message for images as for text
  await assert.rejects(createOpenAI({ key: () => undefined }).stream(req({ messages: [{ role: 'user', content: 'hi' }] as TurnRequest['messages'] }), { start() {}, delta() {} }), /Sign in with ChatGPT/)
})

test('review: json_schema format, parsed, usage reported', async () => {
  let body: any
  const f = (async (_u: string, init: any) => {
    body = JSON.parse(init.body)
    return new Response(ev('response.output_item.done', { item: { type: 'message', content: [{ type: 'output_text', text: '{"verdict":"allow","reason":"ok"}' }] } }) + ev('response.completed', { response: { output: [], usage: { input_tokens: 10, output_tokens: 5 } } }))
  }) as unknown as typeof fetch
  let used: any
  const r = await createOpenAI({ key: () => 'k', fetch: f }).review({ model: 'openai:gpt-5-mini', system: 's', user: 'u', schema: { type: 'object' }, onUsage: (t) => (used = t) })
  assert.deepEqual(r, { verdict: 'allow', reason: 'ok' })
  assert.equal(body.model, 'gpt-5-mini')
  assert.equal(body.text.format.type, 'json_schema')
  assert.equal(body.stream, true)
  assert.deepEqual(body.input, [{ role: 'user', content: [{ type: 'input_text', text: 'u' }] }])
  assert.deepEqual(used, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
})

test('listModels filters non-chat models', async () => {
  const f = (async () => new Response(JSON.stringify({ data: [{ id: 'gpt-5' }, { id: 'text-embedding-3-large' }, { id: 'whisper-1' }, { id: 'gpt-5-mini' }, { id: 'dall-e-3' }] }))) as unknown as typeof fetch
  assert.deepEqual((await listOpenAI('k', f)).map((m) => m.id), ['openai:gpt-5', 'openai:gpt-5-mini'])
})

test('plan path: a 429 is one request (no retries) before the key fallback; the key path makes one request per attempt too (withGuards owns retries)', async () => {
  const auth: string[] = []
  const f = (async (_u: string, init: any) => { auth.push(init.headers.authorization); return new Response('{"error":{"message":"usage limit"}}', { status: 429 }) }) as unknown as typeof fetch
  const plan = { planOnly: () => false, serves: async () => true, token: async () => ({ token: 'plan-tok' }), allowFallback: () => true, apiKey: () => 'sk-key', note: () => {}, needsSignIn: () => {} }
  const c = createOpenAI({ key: () => 'sk-key', fetch: f, plan: () => plan as never })
  await assert.rejects(c.stream(req(), { start() {}, delta() {} }))
  assert.equal(auth.filter((a) => a === 'Bearer plan-tok').length, 1)
  assert.equal(auth.filter((a) => a === 'Bearer sk-key').length, 1) // no fetch-layer retries on the key path either
})

const parallel = (): TurnRequest => req({ messages: [
  { role: 'user', content: 'go' },
  { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'computer', input: {} }, { type: 'tool_use', id: 'b', name: 'box_shell', input: {} }] },
  { role: 'user', content: [
    { type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: 'shot' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
    { type: 'tool_result', tool_use_id: 'b', content: 'out' },
  ] },
] as TurnRequest['messages'] })

test('Responses: result images follow the last function_call_output as one user item', () => {
  const r: any = toResponsesRequest(parallel(), 'gpt-5')
  assert.deepEqual(r.input.map((m: any) => m.type ?? m.role), ['user', 'function_call', 'function_call', 'function_call_output', 'function_call_output', 'user'])
  assert.equal(r.input.at(-1).content.length, 1)
})

test('Responses: a computer screenshot reaches the model as input_image after its function_call_output', () => {
  const r: any = toResponsesRequest(parallel(), 'gpt-5')
  const out = r.input.findIndex((m: any) => m.type === 'function_call_output' && m.call_id === 'a')
  assert.ok(out >= 0)
  assert.deepEqual(r.input.at(-1).content, [{ type: 'input_image', image_url: 'data:image/png;base64,AAA' }])
  assert.ok(r.input.indexOf(r.input.at(-1)) > out)
})

test('review passes a timeout signal to fetch', async () => {
  let signal: AbortSignal | undefined
  const f = (async (_u: string, init: any) => { signal = init.signal; return new Response(ev('response.output_item.done', { item: { type: 'message', content: [{ type: 'output_text', text: '{}' }] } }) + ev('response.completed', { response: { output: [] } })) }) as unknown as typeof fetch
  await createOpenAI({ key: () => 'k', fetch: f }).review({ model: 'openai:gpt-5-mini', system: 's', user: 'u', schema: {} })
  assert.ok(signal instanceof AbortSignal && !signal.aborted)
})

test('review: pins low reasoning effort on reasoning models only', async () => {
  const bodies: any[] = []
  const f = (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return new Response(ev('response.output_item.done', { item: { type: 'message', content: [{ type: 'output_text', text: '{}' }] } }) + ev('response.completed', { response: { output: [] } })) }) as unknown as typeof fetch
  const c = createOpenAI({ key: () => 'k', fetch: f })
  await c.review({ model: 'openai:gpt-5', system: 's', user: 'u', schema: {} })
  await c.review({ model: 'openai:gpt-4.1', system: 's', user: 'u', schema: {} })
  assert.deepEqual(bodies[0].reasoning, { effort: 'low' })
  assert.equal(bodies[1].reasoning, undefined)
  assert.equal(bodies[0].max_output_tokens, undefined)
})

test('encrypted reasoning is requested, kept on the message and replayed for the same model only', () => {
  const r = { id: 'r', model: 'gpt-6.1-terra', output: [{ type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC', summary: [] }, { type: 'function_call', call_id: 'c1', name: 'bash', arguments: '{}' }] }
  const m = fromResponse(r, 'gpt-6.1-terra') as any
  assert.equal(m.content[0].type, 'redacted_thinking')
  const msgs = [{ role: 'user', content: 'go' }, { role: 'assistant', content: m.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok' }] }] as unknown as Msg[]
  const body = toResponsesRequest(req({ model: 'openai:gpt-6.1-terra', messages: msgs }), 'gpt-6.1-terra') as any
  assert.deepEqual(body.include, ['reasoning.encrypted_content'])
  assert.deepEqual(body.input.map((i: any) => i.type ?? i.role), ['user', 'reasoning', 'function_call', 'function_call_output'])
  const other = toResponsesRequest(req({ model: 'openai:gpt-6.1-sol', messages: msgs }), 'gpt-6.1-sol') as any
  assert.ok(!other.input.some((i: any) => i.type === 'reasoning'))
})
