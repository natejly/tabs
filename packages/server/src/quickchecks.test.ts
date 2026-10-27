import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Crew } from '@boathouse/protocol'
import { QUICK_CHECK_MODELS } from '@boathouse/protocol'
import { alwaysHuman, autoReview } from './approvals.js'
import { bestLabel, llamaChoice, localQuickReady, QUICK_SURE, triage, triageChoice } from './decisions.js'
import { setRuntimeForTest } from './plugins/local/index.js'
import { pickSpeakers } from './plugins/crew/router.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { Ctx } from './ctx.js'

const KEY = 'sk-quick-test'
const on = async (fn: (ctx: Ctx, claude: FakeClaude, hits: { url: string; body: string }[]) => Promise<void>, answer?: (body: string) => unknown) => {
  const k = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = KEY
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  ctx.settings.put({ quickChecks: { enabled: true } })
  const hits: { url: string; body: string }[] = []
  const prev = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const body = String(init?.body ?? '')
    hits.push({ url, body })
    const payload = answer ? answer(body) : { answers: [{ type: 'predicate', name: 'q', probability: 0.99 }] }
    return new Response(JSON.stringify(payload))
  }) as typeof fetch
  try { await fn(ctx, claude, hits) } finally {
    globalThis.fetch = prev
    cleanup()
    if (k === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = k
  }
}

const probs = (body: string) => {
  if (body.includes('harmful')) return { answers: [{ type: 'predicate', name: 'q', probability: 0.1 }] }
  if (body.includes('low-risk')) return { answers: [{ type: 'predicate', name: 'q', probability: 0.99 }] }
  if (body.includes("owner's request")) return { answers: [{ type: 'predicate', name: 'q', probability: 0.99 }] }
  return { answers: [{ type: 'predicate', name: 'q', probability: 0.5 }] }
}

test('thresholds: both >= 0.95 allows, harmful >= 0.95 blocks, otherwise the reviewer', () => on(async (ctx, claude) => {
  const base = { surface: 'box_shell' as const, toolName: 'box_shell', input: { command: 'ls' }, ownerMessages: ['list the files'], botInstructions: '' }
  assert.equal((await autoReview(ctx, base)).verdict, 'allow')
  assert.equal(claude.reviews.length, 0)
  const mid = (body: string) => body.includes('harmful') ? { answers: [{ type: 'predicate', name: 'q', probability: 0.1 }] } : { answers: [{ type: 'predicate', name: 'q', probability: QUICK_SURE - 0.01 }] }
  globalThis.fetch = (async (_u: string, init?: RequestInit) => new Response(JSON.stringify(mid(String(init?.body ?? ''))))) as typeof fetch
  assert.equal((await autoReview(ctx, base)).verdict, 'allow') // reviewer default
  assert.equal(claude.reviews.length, 1)
  globalThis.fetch = (async () => new Response(JSON.stringify({ answers: [{ type: 'predicate', name: 'q', probability: QUICK_SURE }] }))) as typeof fetch
  assert.equal((await autoReview(ctx, base)).verdict, 'block') // harmful is also 0.95; block wins
  assert.equal(claude.reviews.length, 1)
}, probs))

test('host, send, payment and delete go to the owner even when every check is sure', () => on(async (ctx, claude, hits) => {
  assert.equal(alwaysHuman('host_shell', 'host_shell', {}), true)
  assert.equal(alwaysHuman('outbound', 'post', {}), true)
  assert.equal(alwaysHuman('writes', 'mail_send', {}), true)
  assert.equal(alwaysHuman('writes', 'invoice_pay', {}), true)
  assert.equal(alwaysHuman('automation_write', 'routine_delete', {}), true)
  assert.equal(alwaysHuman('box_shell', 'box_shell', { command: 'rm -rf /tmp/x' }), true)
  assert.equal(alwaysHuman('box_shell', 'box_shell', { command: 'ls' }), false)
  for (const p of [
    { surface: 'host_shell' as const, toolName: 'host_shell' },
    { surface: 'outbound' as const, toolName: 'post_message' },
    { surface: 'writes' as const, toolName: 'mail_send' },
    { surface: 'writes' as const, toolName: 'card_charge' },
    { surface: 'automation_write' as const, toolName: 'routine_delete' },
    { surface: 'box_shell' as const, toolName: 'box_shell', input: { command: 'rm -rf /tmp/x' } },
  ]) {
    const r = await autoReview(ctx, { input: {}, ownerMessages: [], botInstructions: '', ...p })
    assert.equal(r.verdict, 'ask', p.toolName)
  }
  assert.equal(hits.length, 0)
  assert.equal(claude.reviews.length, 0)
}, () => ({ answers: [{ type: 'predicate', name: 'q', probability: 0.99 }] })))

test('quick checks off: no helper call, the reviewer decides', () => on(async (ctx, claude, hits) => {
  ctx.settings.put({ quickChecks: { enabled: false } })
  assert.equal(await triage(ctx, 'Q?', 'x'), null)
  const r = await autoReview(ctx, { surface: 'box_shell', toolName: 'box_shell', input: { command: 'ls' }, ownerMessages: [], botInstructions: '' })
  assert.equal(r.verdict, 'allow')
  assert.equal(hits.length, 0)
  assert.equal(claude.reviews.length, 1)
}))

test('model selection: decisions, gpt-6-luna logprobs, local unavailable', () => on(async (ctx, _c, hits) => {
  assert.equal((await triage(ctx, 'Is it fine?', 'hello')), 0.99)
  assert.equal(hits.at(-1)!.url, 'https://api.openai.com/v1/decisions')
  const row = ctx.usage.report().rows.find((r) => r.model === 'openai:gpt-6-luna')
  assert.ok(row?.priced && row.usd > 0)

  ctx.settings.put({ quickChecks: { model: 'openai:gpt-6-luna' } })
  globalThis.fetch = (async (url: string) => {
    hits.push({ url, body: '' })
    const events = [
      { type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'output_text', text: '{"answer":"yes","confidence":0.9}', logprobs: [{ token: 'yes', logprob: -0.01, top_logprobs: [{ token: 'yes', logprob: -0.01 }, { token: 'no', logprob: -4.6 }] }] }] } },
      { type: 'response.completed', response: { output: [], usage: { input_tokens: 12, output_tokens: 1 } } },
    ]
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  const p = await triage(ctx, 'Is it fine?', 'hello')
  assert.ok(p !== null && p >= QUICK_SURE)
  assert.equal(hits.at(-1)!.url, 'https://api.openai.com/v1/responses')
  assert.ok(ctx.usage.report().rows.some((r) => r.model === 'openai:gpt-6-luna' && r.priced))

  const before = hits.length
  ctx.settings.put({ quickChecks: { model: 'local:qwen3-1.7b' } })
  assert.equal(localQuickReady('3999'), false)
  assert.equal(localQuickReady('11146'), true)
  setRuntimeForTest(ctx, null)
  assert.equal(QUICK_CHECK_MODELS.find((m) => m.id === 'local:qwen3-1.7b')?.label, 'Local model (Qwen3 1.7B)')
  assert.equal(QUICK_CHECK_MODELS.find((m) => m.id === 'local:gemma-3-1b')?.label, 'Local model (Gemma 3 1B)')
  assert.equal(await triage(ctx, 'Is it fine?', 'hello'), null)
  assert.equal(hits.length, before)

  const local = await llamaChoice('http://127.0.0.1:9', 'Answer yes or no', ['yes', 'no'], (async () => new Response(JSON.stringify({
    completion_probabilities: [{ probs: [{ tok_str: 'yes', prob: 0.97 }, { tok_str: 'no', prob: 0.02 }] }],
  }))) as typeof fetch)
  assert.equal(local?.option, 'yes')
  assert.ok(local && local.probability >= QUICK_SURE)
  assert.deepEqual(bestLabel([{ token: 'steer', logprob: -0.2 }, { token: 'parallel', logprob: -2 }, { token: 'both', logprob: -3 }], ['steer', 'parallel', 'both'])?.option, 'steer')
}))

test('message triage uses a sure choice and falls back to the fast model when it is not', () => on(async (ctx, claude) => {
  const live = [{ messageId: 'a', text: 'draft the note' }]
  globalThis.fetch = (async () => new Response(JSON.stringify({ answers: [{ type: 'choice', name: 'q', option: 'parallel', probability: 0.97 }] }))) as typeof fetch
  assert.deepEqual(await ctx.loop.triageDefault({ agentId: ctx.agents.ensureMain().id, text: 'unrelated question', live }), { verdict: 'parallel', asked: true })
  assert.equal(claude.calls.length, 0)
  globalThis.fetch = (async () => new Response(JSON.stringify({ answers: [{ type: 'choice', name: 'q', option: 'parallel', probability: 0.4 }] }))) as typeof fetch
  const v = await ctx.loop.triageDefault({ agentId: ctx.agents.ensureMain().id, text: 'unrelated question', live })
  assert.equal(v.verdict, 'steer') // fast model is not scripted: failure steers the newest turn
  assert.equal(claude.calls.length, 1)
}))

test('crew router uses per-bot probabilities and falls back when the helper cannot answer', () => on(async (ctx, claude) => {
  const crew = { id: 'c', name: 'Trip' } as Crew
  const candidates = [{ id: 'a', name: 'Ann', role: 'visas' }, { id: 'b', name: 'Ben', role: 'flights' }]
  const history = [{ who: 'Owner', text: 'who can help with the visa?' }]
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    const ann = /Should Ann/.test(String(init?.body ?? ''))
    return new Response(JSON.stringify({ answers: [{ type: 'predicate', name: 'q', probability: ann ? 0.91 : 0.2 }] }))
  }) as typeof fetch
  assert.deepEqual(await pickSpeakers(ctx, crew, { candidates, history }), ['a'])
  assert.equal(claude.reviews.length, 0)
  globalThis.fetch = (async () => new Response('nope', { status: 500 })) as typeof fetch
  assert.deepEqual(await pickSpeakers(ctx, crew, { candidates, history }), [])
  assert.equal(claude.reviews.length, 1)
}))
