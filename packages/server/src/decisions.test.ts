import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from './ctx.js'
import fs from 'node:fs'
import path from 'node:path'
import { bestChoice, decide, decisionsAnswers, predicate, QUICK_SURE, quickCheckEngine, quickModelAvailable, quickOpenAiModel, triage } from './decisions.js'
import { setRuntimeForTest } from './plugins/local/index.js'
import { bindPlan, planHooks } from './plugins/chatgpt/session.js'
import { resetPlanLimit, type PlanSource } from './plugins/chatgpt/pay.js'
import type { LocalRuntime } from './slots.js'
import { FakeClaude, makeCtx } from './testutil.js'

const KEY = 'sk-secret-decisions-key'
const resp = (body: string, status = 200) => async () => new Response(body, { status })
const withKey = async (fn: (ctx: Ctx) => Promise<void>) => {
  const k = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.settings.put({ quickChecks: { enabled: true } })
  setRuntimeForTest(ctx, null) // never start a real llama-server
  try { await fn(ctx) } finally { cleanup(); if (k === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = k }
}

test('decide: request shape, parsing, refusal -> null', () => withKey(async (ctx) => {
  let seen: { url: string; init: RequestInit } | undefined
  const f = (async (url: string, init: RequestInit) => {
    seen = { url, init }
    return new Response(JSON.stringify({ answers: [{ type: 'predicate', name: 'a', probability: 0.8 }, { type: 'refusal', name: 'b' }] }))
  }) as unknown as typeof fetch
  assert.deepEqual(await decide(ctx, 'hello', [{ name: 'a', instructions: 'A?' }, { name: 'b', instructions: 'B?' }], { fetch: f }), { a: 0.8, b: null })
  assert.equal(seen!.url, 'https://api.openai.com/v1/decisions')
  assert.deepEqual(JSON.parse(seen!.init.body as string), {
    model: 'gpt-6-luna', input: 'hello',
    questions: [{ type: 'predicate', name: 'a', instructions: 'A?' }, { type: 'predicate', name: 'b', instructions: 'B?' }],
  })
  assert.equal((seen!.init.headers as Record<string, string>).authorization, `Bearer ${KEY}`)
  const q = resp(JSON.stringify({ answers: [{ type: 'predicate', name: 'q', probability: 0.1 }] })) as unknown as typeof fetch
  assert.equal(await predicate(ctx, 'x', 'Q?', { fetch: q }), 0.1)
  const row = ctx.usage.report().rows.find((r) => r.model === 'openai:gpt-6-luna')
  assert.ok(row && row.priced && row.usd > 0 && row.source === 'triage')
}))

test('decide: a failing call throws without leaking the key; no key makes no call at all', () => withKey(async (ctx) => {
  const bad = resp('{"error":{"message":"nope"}}', 401) as unknown as typeof fetch
  await assert.rejects(decide(ctx, 'x', [{ name: 'q', instructions: 'Q?' }], { fetch: bad }), (e: Error) => /nope/.test(e.message) && !e.message.includes(KEY))
  assert.equal(await predicate(ctx, 'x', 'Q?', { fetch: bad }), null)
  delete process.env.OPENAI_API_KEY
  let calls = 0
  const spy = (async () => { calls++; return new Response('{}') }) as unknown as typeof fetch
  assert.deepEqual(await decide(ctx, 'x', [{ name: 'a', instructions: 'A?' }, { name: 'b', instructions: 'B?' }], { fetch: spy }), { a: null, b: null })
  assert.equal(await predicate(ctx, 'x', 'Q?', { fetch: spy }), null)
  assert.equal(calls, 0)
}))

const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
const USAGE = { input_tokens: 12, output_tokens: 3 }
/** Plan-style stream: the message arrives only in output_item.done, completed has output: []. */
const luna = (text: string, logprobs?: unknown[]) => sse([
  { type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'output_text', text, ...(logprobs ? { logprobs } : {}) }] } },
  { type: 'response.completed', response: { output: [], usage: USAGE } },
])
const yesLp = [{ token: 'yes', logprob: -0.01, top_logprobs: [{ token: 'yes', logprob: -0.01 }, { token: 'no', logprob: -5 }] }]
const planOnly = { planOnly: () => true, serves: async () => true, token: async () => ({ token: 'plan-tok' }), allowFallback: () => false, apiKey: () => undefined, note: () => {}, needsSignIn: () => {} } as unknown as PlanSource
const route = (responses: (body: Record<string, any>, auth: string) => Response, decisions?: () => Response) => {
  const hits: { url: string; auth: string; body: Record<string, any> }[] = []
  const f = (async (url: string, init: RequestInit) => {
    const auth = (init.headers as Record<string, string>).authorization
    const body = JSON.parse(String(init.body))
    hits.push({ url, auth, body })
    return url.endsWith('/decisions') ? (decisions?.() ?? new Response('{}', { status: 401 })) : responses(body, auth)
  }) as unknown as typeof fetch
  return { f, hits }
}

test('decide: ChatGPT plan only never calls /decisions, asks Responses luna with the plan token', () => withKey(async (ctx) => {
  bindPlan(() => planOnly)
  try {
    const { f, hits } = route(() => luna('{"answer":"yes","confidence":0.5}', yesLp))
    assert.deepEqual(Object.keys(await decide(ctx, 'x', [{ name: 'q', instructions: 'Q?' }], { fetch: f })), ['q'])
    assert.equal(hits.some((h) => h.url.endsWith('/decisions')), false)
    const h = hits[0]!
    assert.equal(h.url, 'https://api.openai.com/v1/responses')
    assert.equal(h.auth, 'Bearer plan-tok')
    assert.equal(h.body.stream, true)
    assert.equal(h.body.model, 'gpt-6-luna')
    assert.ok(Array.isArray(h.body.input) && h.body.input[0].content[0].type === 'input_text')
    const q = await predicate(ctx, 'x', 'Q?', { fetch: f })
    assert.ok(q !== null && q >= QUICK_SURE)
    const row = ctx.usage.report().rows.find((r) => r.model === 'openai:gpt-6-luna')
    assert.equal(row?.billing, 'subscription')
    ctx.settings.put({ quickChecks: { enabled: true } })
    const t = await triage(ctx, 'Q?', 'x', { fetch: f })
    assert.ok(t !== null && t >= QUICK_SURE)
    assert.equal(hits.some((x) => x.url.endsWith('/decisions')), false)
  } finally { bindPlan(planHooks) }
}))

test('decide: Decisions failure falls back to Responses with the API key, billed api_key', () => withKey(async (ctx) => {
  const { f, hits } = route(() => luna('{"answer":"yes","confidence":0.5}', yesLp))
  const q = await predicate(ctx, 'x', 'Q?', { fetch: f })
  assert.ok(q !== null && q >= QUICK_SURE)
  assert.deepEqual(hits.map((h) => h.url.split('/').pop()), ['decisions', 'responses'])
  assert.equal(hits[1]!.auth, `Bearer ${KEY}`)
  assert.ok(ctx.usage.report().rows.some((r) => r.model === 'openai:gpt-6-luna' && r.billing === 'api_key'))
  const ac = new AbortController(); ac.abort()
  await assert.rejects(decide(ctx, 'x', [{ name: 'q', instructions: 'Q?' }], { fetch: f, signal: ac.signal }))
}))

test('responses luna: JSON confidence without logprobs, label check, 400 retry', () => withKey(async (ctx) => {
  const ask = async (text: string) => predicate(ctx, 'x', 'Q?', { fetch: route(() => luna(text)).f })
  const hi = await ask('{"answer":"yes","confidence":0.97}')
  assert.ok(hi !== null && hi >= QUICK_SURE)
  const lo = await ask('{"answer":"yes","confidence":0.6}')
  assert.ok(lo !== null && lo < QUICK_SURE)
  assert.equal(await ask('{"answer":"maybe","confidence":0.99}'), null)
  let n = 0
  const r = route((body) => (++n === 1 ? new Response('{"error":{"message":"logprobs unsupported"}}', { status: 400 }) : luna('{"answer":"no","confidence":0.99}')))
  const no = await predicate(ctx, 'x', 'Q?', { fetch: r.f })
  assert.ok(no !== null && no < 0.05)
  const rs = r.hits.filter((h) => h.url.endsWith('/responses'))
  assert.equal(rs.length, 2)
  assert.ok(rs[0]!.body.include && rs[0]!.body.top_logprobs)
  assert.ok(!('include' in rs[1]!.body) && !('top_logprobs' in rs[1]!.body))
}))

test('quickModelAvailable: a connected ChatGPT plan is enough without a key', () => withKey(async (ctx) => {
  delete process.env.OPENAI_API_KEY
  assert.equal(quickModelAvailable(ctx, 'decisions:gpt-6-luna'), false)
  const file = path.join(ctx.cfg.dataRoot, 'chatgpt', 'status.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ status: 'connected', sharing: false }))
  assert.equal(quickModelAvailable(ctx, 'decisions:gpt-6-luna'), true)
  assert.equal(quickModelAvailable(ctx, 'openai:gpt-6-luna'), true)
  fs.writeFileSync(file, JSON.stringify({ status: 'disconnected', sharing: false }))
  assert.equal(quickModelAvailable(ctx, 'openai:gpt-6-luna'), false)
}))

test('plan path: a 429 is not retried (one request), then the plan fallback / stop runs', () => withKey(async (ctx) => {
  let calls = 0, auth: string[] = []
  const f = (async (_u: string, init: RequestInit) => { calls++; auth.push((init.headers as Record<string, string>).authorization); return new Response('{"error":{"message":"usage limit"}}', { status: 429 }) }) as unknown as typeof fetch
  bindPlan(() => planOnly)
  try {
    assert.equal(await triage(ctx, 'Q?', 'x', { fetch: f }), null)
    assert.equal(calls, 1) // PlanStop after exactly one plan request
    resetPlanLimit()
    const withKeyFallback = { ...planOnly, planOnly: () => false, allowFallback: () => true, apiKey: () => KEY } as unknown as PlanSource
    bindPlan(() => withKeyFallback)
    calls = 0; auth = []
    ctx.settings.put({ quickChecks: { model: 'openai:gpt-6-luna' } })
    await triage(ctx, 'Q?', 'x', { fetch: f })
    assert.equal(auth[0], 'Bearer plan-tok')
    assert.equal(auth[1], `Bearer ${KEY}`)
    assert.equal(auth.filter((a) => a === 'Bearer plan-tok').length, 1)
  } finally { bindPlan(planHooks) }
}))

test('quick-check model follows the cheap-model setting (reviewerModel when OpenAI, else the OpenAI low tier)', () => withKey(async (ctx) => {
  assert.equal(quickOpenAiModel(ctx), 'gpt-6-luna')
  ctx.settings.put({ reviewerModel: 'openai:gpt-6.1-sol' })
  assert.equal(quickOpenAiModel(ctx), 'gpt-6.1-sol')
  const { f, hits } = route(() => luna('{"answer":"yes","confidence":0.5}', yesLp), () => new Response('{}', { status: 500 }))
  ctx.settings.put({ quickChecks: { model: 'openai:gpt-5-nano' } }) // legacy id is replaced by the default; still the Responses path
  await predicate(ctx, 'x', 'Q?', { fetch: f })
  assert.ok(hits.every((h) => h.body.model === 'gpt-6.1-sol'))
}))

test('no OpenAI key and no plan: quick checks fall back to a cached local model, else stay off', () => withKey(async (ctx) => {
  delete process.env.OPENAI_API_KEY
  assert.equal(quickCheckEngine(ctx), null)
  assert.equal(quickModelAvailable(ctx), false)
  const asked: string[] = []
  setRuntimeForTest(ctx, { logprobs: async (o: { model: string }) => { asked.push(o.model); return [{ token: 'yes', logprob: -0.01 }, { token: 'no', logprob: -5 }] } } as unknown as LocalRuntime)
  assert.equal(quickCheckEngine(ctx), 'local')
  assert.equal(quickCheckEngine(ctx, 'openai:gpt-6-luna'), 'local')
  const p = await predicate(ctx, 'x', 'Q?')
  assert.ok(p !== null && p >= QUICK_SURE)
  assert.deepEqual(asked, ['local:qwen3-1.7b'])
  ctx.settings.put({ quickChecks: { enabled: false } })
  assert.deepEqual(await decide(ctx, 'x', [{ name: 'q', instructions: 'Q?' }]), { q: null })
  assert.deepEqual(asked, ['local:qwen3-1.7b'])
}))
