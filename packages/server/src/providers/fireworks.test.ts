import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Msg, TurnRequest } from '../claude.js'
import { createFireworks, fromChat, listFireworks, toChatRequest } from './fireworks.js'

const history = [
  { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
  {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'hmm', signature: 's' },
      { type: 'text', text: 'Looking.', citations: null },
      { type: 'tool_use', id: 'call_1', name: 'bash', input: { cmd: 'ls' } },
      { type: 'tool_use', id: 'call_2', name: 'bash', input: { cmd: 'pwd' } },
    ],
  },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'a' }, { type: 'tool_result', tool_use_id: 'call_2', content: [{ type: 'text', text: '/w' }] }, { type: 'text', text: 'thanks' }] },
] as unknown as Msg[]

const tools = [
  { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' },
  { name: 'bash', description: 'run', strict: true, input_schema: { type: 'object', properties: { cmd: { type: 'string' } } }, cache_control: { type: 'ephemeral' } },
  { type: 'web_search_20260209', name: 'web_search' },
  { name: 'web_fetch', description: 'fetch', input_schema: { type: 'object', properties: {} } },
] as unknown as TurnRequest['tools']
const req = (o: Partial<TurnRequest> = {}): TurnRequest => ({ model: 'local:llama-v3p3-70b-instruct', system: [{ type: 'text', text: 'Sys' }], messages: history, tools, effort: 'low', ...o })

test('request: system, tool_calls grouped, tool messages ordered, image noted, drop list', () => {
  const r = toChatRequest(req(), 'accounts/fireworks/models/llama-v3p3-70b-instruct') as any
  assert.deepEqual(r.messages, [
    { role: 'system', content: 'Sys' },
    { role: 'user', content: 'hi\n(image omitted: this model can\'t read images. Tell the owner you could not see it, and do not guess what it showed.)' },
    { role: 'assistant', content: 'Looking.', tool_calls: [
      { id: 'call_1', type: 'function', function: { name: 'bash', arguments: '{"cmd":"ls"}' } },
      { id: 'call_2', type: 'function', function: { name: 'bash', arguments: '{"cmd":"pwd"}' } },
    ] },
    { role: 'tool', tool_call_id: 'call_1', content: 'a' },
    { role: 'tool', tool_call_id: 'call_2', content: '/w' },
    { role: 'user', content: 'thanks' },
  ])
  assert.deepEqual(r.tools.map((t: any) => t.function.name), ['bash', 'web_fetch'])
  const s = JSON.stringify(r)
  for (const bad of ['thinking', 'tool_search', 'strict', 'cache_control', 'defer_loading', 'web_search']) assert.ok(!s.includes(bad), bad)
})

test('request: vision model keeps images', () => {
  const r = toChatRequest(req(), 'accounts/fireworks/models/qwen2p5-vl-32b-instruct') as any
  assert.deepEqual(r.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } })
})

const chunk = (o: object) => `data: ${JSON.stringify(o)}\n\n`
const body =
  chunk({ id: 'c1', model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] }) +
  chunk({ choices: [{ index: 0, delta: { content: 'Hel' } }] }) +
  chunk({ choices: [{ index: 0, delta: { content: 'lo' } }] }) +
  chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'bash', arguments: '{"cmd"' } }] } }] }) +
  chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: ':"ls"}' } }] } }] }) +
  chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }) +
  chunk({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 20 } } }) +
  'data: [DONE]\n\n'

test('stream: text deltas, tool call args assembled, usage split', async () => {
  let sent: any
  const f = (async (_u: string, init: any) => ((sent = JSON.parse(init.body)), new Response(body))) as unknown as typeof fetch
  const calls: string[] = []
  const m = (await createFireworks({ key: () => 'fw', fetch: f }).stream(req(), { start: (k) => calls.push(`start:${k}`), delta: (k, t) => calls.push(t) })) as any
  assert.deepEqual(calls, ['start:text', 'Hel', 'lo'])
  assert.deepEqual(m.content, [{ type: 'text', text: 'Hello', citations: null }, { type: 'tool_use', id: 'call_a', name: 'bash', input: { cmd: 'ls' } }])
  assert.equal(m.stop_reason, 'tool_use')
  assert.equal(m.usage.input_tokens, 100)
  assert.equal(m.usage.cache_read_input_tokens, 20)
  assert.equal(sent.model, 'llama-v3p3-70b-instruct') // the chat-completions client now serves local models; a fireworks: id reads as the Claude plan
  assert.equal(sent.stream_options.include_usage, true)
})

test('fromChat: whitespace-only text is not stored next to tool calls', () => {
  const m = fromChat({ text: '\n ', calls: [{ id: 'c1', name: 'x', args: '{}' }], finish: 'tool_calls' }) as any
  assert.deepEqual(m.content.map((b: any) => b.type), ['tool_use'])
})

test('fromChat: length -> max_tokens', () => {
  assert.equal((fromChat({ text: 'x', calls: [], finish: 'length' }) as any).stop_reason, 'max_tokens')
})

test('errors and missing key', async () => {
  const f = (async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 403 })) as unknown as typeof fetch
  await assert.rejects(createFireworks({ key: () => 'k', fetch: f }).stream(req(), { start() {}, delta() {} }), (e: any) => e.status === 403 && /bad key/.test(e.message))
  await assert.rejects(createFireworks({ key: () => undefined }).stream(req(), { start() {}, delta() {} }), /No Fireworks API key/)
})

test('review parses message content', async () => {
  const f = (async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"verdict":"ask","reason":"r"}' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }))) as unknown as typeof fetch
  assert.deepEqual(await createFireworks({ key: () => 'k', fetch: f }).review({ model: 'fireworks:x', system: '', user: '', schema: {} }), { verdict: 'ask', reason: 'r' })
})

test('listModels keeps only tool-capable chat models', async () => {
  const f = (async () => new Response(JSON.stringify({ data: [
    { id: 'accounts/fireworks/models/llama-v3p3-70b-instruct', context_length: 131072, supports_chat: true, supports_tools: true },
    { id: 'accounts/fireworks/models/nomic-embed-text-v1', supports_tools: false },
    { id: 'accounts/fireworks/models/old-chat', supports_chat: true, supports_tools: false },
  ] }))) as unknown as typeof fetch
  const l = await listFireworks('k', f)
  assert.deepEqual(l.map((m) => [m.id, m.label, m.contextWindow]), [['fireworks:accounts/fireworks/models/llama-v3p3-70b-instruct', 'llama-v3p3-70b-instruct', 131072]])
})

test('stream: reasoning_content is forwarded as thinking and kept out of history', async () => {
  const chunk = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`
  const f = (async () => new Response(chunk({ reasoning_content: 'Let me ' }) + chunk({ reasoning_content: 'think' }) + chunk({ content: 'Hi' }) + 'data: [DONE]\n\n')) as unknown as typeof fetch
  const calls: string[] = []
  const m = (await createFireworks({ key: () => 'fw', fetch: f }).stream(req(), { start: (k) => calls.push(`start:${k}`), delta: (k, t) => calls.push(`${k}:${t}`) })) as any
  assert.deepEqual(calls, ['start:thinking', 'thinking:Let me ', 'thinking:think', 'start:text', 'text:Hi'])
  assert.deepEqual(m.content[0], { type: 'thinking', thinking: 'Let me think', signature: '' })
  const sent = JSON.stringify(toChatRequest({ ...req(), messages: [{ role: 'assistant', content: m.content }] } as any, 'm'))
  assert.ok(!sent.includes('Let me think'))
})

test('stream: reasoning_effort follows the model caps (a reasoning model gets it, a local one does not), tool name announced once and early', async () => {
  const chunk = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`
  const sse = chunk({ tool_calls: [{ index: 0, id: 'c', function: { name: 'voice_task', arguments: '{"a"' } }] }) + chunk({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }) + 'data: [DONE]\n\n'
  for (const name of [undefined, 'Local']) {
    let sent: any
    const f = (async (_u: string, init: any) => ((sent = JSON.parse(init.body)), new Response(sse))) as unknown as typeof fetch
    const seen: string[] = []
    await createFireworks({ key: () => 'k', fetch: f, name }).stream({ ...req(), model: name ? 'local:m' : 'openai:gpt-6.1-sol' }, { // the router passes the full id: reasoning follows the model's caps, not the client name
      start() {}, delta() {}, tool: (n) => seen.push(n) })
    assert.equal(sent.reasoning_effort, name ? undefined : 'low')
    assert.deepEqual(seen, ['voice_task'])
  }
})

test('chat: parallel tool results stay adjacent; result images come as one user message after them', () => {
  const r: any = toChatRequest({ ...req(), messages: [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'computer', input: {} }, { type: 'tool_use', id: 'b', name: 'box_shell', input: {} }] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: 'shot' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
      { type: 'tool_result', tool_use_id: 'b', content: 'out' },
    ] },
  ] as any }, 'accounts/fireworks/models/qwen2p5-vl-72b-instruct')
  assert.deepEqual(r.messages.map((m: any) => m.role + (m.tool_call_id ? `(${m.tool_call_id})` : '')), ['system', 'user', 'assistant', 'tool(a)', 'tool(b)', 'user'])
})

test('stream: a connection that closes before any finish chunk is an error, not a finished reply', async () => {
  const chunk = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`
  const f = (async () => new Response(chunk({ content: 'Half a sen' }))) as unknown as typeof fetch
  await assert.rejects(createFireworks({ key: () => 'k', fetch: f }).stream(req(), { start() {}, delta() {} }), /ended before the response finished/)
})

test('review: no retries (a slow local model is not re-sent) and a 120 s window', async () => {
  let n = 0
  const f = (async () => (n++, new Response('busy', { status: 503 }))) as unknown as typeof fetch
  await assert.rejects(createFireworks({ key: () => 'k', fetch: f }).review({ model: 'fireworks:x', system: '', user: '', schema: {} }))
  assert.equal(n, 1)
})
