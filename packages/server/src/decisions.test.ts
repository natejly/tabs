import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from './ctx.js'
import { decide, predicate } from './decisions.js'
import { bindPlan, planHooks } from './plugins/chatgpt/session.js'
import type { PlanSource } from './plugins/chatgpt/pay.js'
import { FakeClaude, makeCtx } from './testutil.js'

const KEY = 'sk-secret-decisions-key'
const resp = (body: string, status = 200) => async () => new Response(body, { status })
const withKey = async (fn: (ctx: Ctx) => Promise<void>) => {
  const k = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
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

test('decide: non-200 throws without the key; no key throws', () => withKey(async (ctx) => {
  const bad = resp('{"error":{"message":"nope"}}', 401) as unknown as typeof fetch
  await assert.rejects(predicate(ctx, 'x', 'Q?', { fetch: bad }), (e: Error) => /nope/.test(e.message) && !e.message.includes(KEY))
  delete process.env.OPENAI_API_KEY
  await assert.rejects(predicate(ctx, 'x', 'Q?', { fetch: bad }), /No OpenAI key/)
}))

test('decide: ChatGPT plan only blocks the API-key call while signed in', () => withKey(async (ctx) => {
  const plan = { planOnly: () => true, token: async () => ({ token: 't' }) } as unknown as PlanSource
  bindPlan(() => plan)
  try {
    let called = false
    const f = (async () => { called = true; return new Response('{}') }) as unknown as typeof fetch
    await assert.rejects(decide(ctx, 'x', [{ name: 'q', instructions: 'Q?' }], { fetch: f }), /plan only/)
    assert.equal(called, false)
  } finally { bindPlan(planHooks) }
}))
