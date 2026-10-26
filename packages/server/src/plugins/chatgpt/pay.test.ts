import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import type { TurnRequest } from '../../claude.js'
import { describeApiError } from '../../claude.js'
import { ProviderError } from '../../providers/wire.js'
import { createOpenAI } from '../../providers/openai.js'
import { Usage } from '../../usage.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { IMAGE_NEEDS_KEY, PLAN_NOTICE, PLAN_ONLY_STOPPED, PLAN_STOPPED, PlanStop, SKIPPED, payFor, type PlanSource } from './pay.js'
import { postNote } from './session.js'

const tokens = { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
const sink = { start() {}, delta() {} }
const sse = () => new Response('event: response.completed\ndata: {"type":"response.completed","response":{"output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}}\n\ndata: [DONE]\n\n', { status: 200 })

function source(over: Partial<PlanSource> = {}): PlanSource & { notes: string[]; signedOut: number } {
  const s = {
    notes: [] as string[], signedOut: 0,
    serves: async () => true,
    token: async () => ({ token: 'plan-token' }),
    allowFallback: () => false,
    planOnly: () => false,
    apiKey: () => 'sk-test' as string | undefined,
    needsSignIn() { s.signedOut++ },
    note(_id: string | undefined, text: string) { s.notes.push(text) },
    ...over,
  }
  return s
}

const textReq = (): TurnRequest => ({
  model: 'openai:gpt-5', system: [{ type: 'text', text: 's' }],
  messages: [{ role: 'user', content: 'hi' }] as TurnRequest['messages'], effort: 'low', tools: [],
})

test('plan token is preferred; the key is not called', async () => {
  const seen: string[] = []
  const out = await payFor({ modelId: 'gpt-5', images: false, plan: source(), apiKey: () => 'sk-test', noKey: 'no', run: async (t) => { seen.push(t); return 1 } })
  assert.deepEqual(seen, ['plan-token'])
  assert.equal(out.billing, 'subscription')
  assert.equal(out.notice, undefined)
})

test('no plan, or a model the plan does not serve, uses the API key quietly', async () => {
  const seen: string[] = []
  const run = async (t: string) => { seen.push(t); return 1 }
  assert.equal((await payFor({ modelId: 'gpt-5', images: false, apiKey: () => 'sk-test', noKey: 'no', run })).billing, 'api_key')
  assert.equal((await payFor({ modelId: 'gpt-5', images: false, plan: source({ serves: async () => false }), apiKey: () => 'sk-other', noKey: 'no', run })).value, 1)
  assert.deepEqual(seen, ['sk-test', 'sk-other'])
})

test('never signed in uses the key; a dead token does not', async () => {
  assert.equal((await payFor({ modelId: 'gpt-5', images: false, plan: source({ token: async () => ({}) }), apiKey: () => 'sk-test', noKey: 'no', run: async () => 1 })).billing, 'api_key')
  await assert.rejects(payFor({ modelId: 'gpt-5', images: false, plan: source({ token: async () => ({ failed: true }) }), apiKey: () => 'sk-test', noKey: 'no', run: async () => 1 }), PlanStop)
})

test('images never ask the plan for a token', async () => {
  let asked = 0
  const out = await payFor({
    modelId: 'gpt-5', images: true, plan: source({ token: async () => { asked++; return { token: 'plan-token' } } }),
    apiKey: () => 'sk-test', noKey: 'no', run: async (t) => t,
  })
  assert.equal(out.value, 'sk-test') // the token may be looked at to see if the plan is signed in, never used
  await assert.rejects(payFor({ modelId: 'gpt-5', images: true, plan: source({ apiKey: () => undefined }), apiKey: () => undefined, noKey: 'no', run: async () => 1 }), (e: unknown) => e instanceof Error && e.message === IMAGE_NEEDS_KEY)
})

test('fallback off stops; fallback on switches once and says so', async () => {
  const off = source({ token: async () => ({ failed: true }) })
  await assert.rejects(payFor({ modelId: 'gpt-5', images: false, plan: off, apiKey: () => 'sk-test', noKey: 'no', run: async () => 1 }), (e: unknown) => e instanceof PlanStop && e.message === PLAN_STOPPED)
  const on = source({ token: async () => ({ failed: true }), allowFallback: () => true })
  const out = await payFor({ modelId: 'gpt-5', images: false, agentId: 'a', plan: on, apiKey: () => 'sk-test', noKey: 'no', run: async (t) => t })
  assert.equal(out.billing, 'api_key')
  assert.equal(out.notice, PLAN_NOTICE)
  assert.deepEqual(on.notes, [PLAN_NOTICE])
  await assert.rejects(payFor({ modelId: 'gpt-5', images: false, plan: source({ token: async () => ({ failed: true }), allowFallback: () => true, apiKey: () => undefined }), apiKey: () => undefined, noKey: 'no', run: async () => 1 }), PlanStop)
})

test('a plan limit does not refresh; 401 refreshes once and then stops', async () => {
  let forces = 0
  const limited = source({
    allowFallback: () => false,
    token: async (force) => { if (force) forces++; return { token: 'plan-token' } },
  })
  await assert.rejects(payFor({
    modelId: 'gpt-5', images: false, plan: limited, apiKey: () => 'sk-test', noKey: 'no',
    run: async () => { throw new ProviderError('OpenAI', 429, 'subscription_sharing_usage_limit_exceeded') },
  }), PlanStop)
  assert.equal(forces, 0)
  assert.equal(limited.signedOut, 0)

  const authed = source({
    token: async (force) => (force ? { failed: true } : { token: 'plan-token' }),
  })
  await assert.rejects(payFor({
    modelId: 'gpt-5', images: false, plan: authed, apiKey: () => 'sk-test', noKey: 'no',
    run: async () => { throw new ProviderError('OpenAI', 401, 'no') },
  }), PlanStop)
  assert.equal(authed.signedOut, 1)

  const retry = source({
    token: async (force) => ({ token: force ? 'plan-2' : 'plan-1' }),
  })
  const ok = await payFor({
    modelId: 'gpt-5', images: false, plan: retry, apiKey: () => 'sk-test', noKey: 'no',
    run: async (t) => { if (t === 'plan-1') throw new ProviderError('OpenAI', 401, 'no'); return t },
  })
  assert.equal(ok.value, 'plan-2')
  assert.equal(retry.signedOut, 0)

  const twice = source({
    allowFallback: () => true,
    token: async (force) => ({ token: force ? 'plan-2' : 'plan-1' }),
  })
  const switched = await payFor({
    modelId: 'gpt-5', images: false, plan: twice, apiKey: () => 'sk-test', noKey: 'no',
    run: async (t) => { if (t.startsWith('plan')) throw new ProviderError('OpenAI', 401, 'no'); return t },
  })
  assert.equal(switched.value, 'sk-test')
  assert.equal(switched.notice, PLAN_NOTICE)
  assert.equal(twice.signedOut, 1)
  await assert.rejects(payFor({
    modelId: 'gpt-5', images: false, plan: source(), apiKey: () => 'sk-test', noKey: 'no',
    run: async () => { throw new ProviderError('OpenAI', 500, 'down') },
  }), (e: unknown) => e instanceof ProviderError && e.status === 500)
})

test('the client records who paid, and a local model is never chosen here', async () => {
  const bearers: string[] = []
  const plan = source()
  let asked = 0
  const client = createOpenAI({
    key: () => 'sk-test',
    plan: () => source({ ...plan, token: async () => { asked++; return { token: 'plan-token' } } }),
    fetch: (async (_u: string, init: { headers: { authorization: string } }) => { bearers.push(init.headers.authorization); return sse() }) as typeof fetch,
  })
  const req = textReq()
  await client.stream(req, sink)
  assert.deepEqual(bearers, ['Bearer plan-token'])
  assert.equal(req.paid?.billing, 'subscription')
  const pictured = textReq()
  pictured.messages = [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }] }] as TurnRequest['messages']
  await client.stream(pictured, sink)
  assert.equal(bearers[1], 'Bearer sk-test')
  assert.equal(asked, 2) // one plan call, plus a sign-in check for the image
  const stopped = textReq()
  const stopping = createOpenAI({
    key: () => undefined, plan: () => source({ token: async () => ({ failed: true }) }), fetch: (async () => sse()) as typeof fetch,
  })
  await assert.rejects(stopping.stream(stopped, sink), PlanStop)
  assert.equal(describeApiError(new PlanStop()).message, PLAN_STOPPED)
  assert.equal(describeApiError(new PlanStop()).code, 'plan_limit')
  assert.doesNotMatch(describeApiError(new PlanStop()).message, /HTTP|status|stack/i)
})

const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }

test('only the newest turn decides: an old image stays off the plan request, a new one goes to the key', async () => {
  const bodies: { auth: string; body: string }[] = []
  const client = createOpenAI({
    key: () => 'sk-test', plan: () => source(),
    fetch: (async (_u: string, init: { headers: { authorization: string }; body: string }) => { bodies.push({ auth: init.headers.authorization, body: init.body }); return sse() }) as typeof fetch,
  })
  const old = textReq()
  old.messages = [
    { role: 'user', content: [png, { type: 'text', text: 'look' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [png] }] },
    { role: 'assistant', content: [{ type: 'text', text: 'seen' }] },
    { role: 'user', content: 'and now text' },
  ] as TurnRequest['messages']
  await client.stream(old, sink)
  assert.equal(bodies[0]!.auth, 'Bearer plan-token')
  assert.equal(old.paid?.billing, 'subscription')
  assert.equal(old.paid?.reason, 'plan')
  assert.doesNotMatch(bodies[0]!.body, /input_image|base64/)
  assert.match(bodies[0]!.body, /\[image omitted\]/)
  assert.equal(old.messages.length, 5)
  assert.equal(JSON.stringify(old.messages).includes('base64'), true) // the caller's history is untouched

  const fresh = textReq()
  fresh.messages = [...old.messages.slice(0, 4), { role: 'user', content: [png] }] as TurnRequest['messages']
  await client.stream(fresh, sink)
  assert.equal(bodies[1]!.auth, 'Bearer sk-test')
  assert.equal(fresh.paid?.reason, 'image')

  // A tool call later in the same turn still sees the owner's image, so it stays on the key.
  const midTurn = textReq()
  midTurn.messages = [...fresh.messages, { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'x', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] }] as TurnRequest['messages']
  await client.stream(midTurn, sink)
  assert.equal(bodies[2]!.auth, 'Bearer sk-test')
  assert.equal(midTurn.paid?.reason, 'image')
})

test('reasons: image, not on plan, signed out, plan limit, auth failed', async () => {
  const run = async (t: string) => t
  const base = { modelId: 'gpt-5', images: false, apiKey: () => 'sk-test', noKey: 'no', run }
  assert.equal((await payFor({ ...base, images: true, plan: source() })).reason, 'image')
  assert.equal((await payFor({ ...base, plan: source({ serves: async () => false }) })).reason, 'not_on_plan')
  assert.equal((await payFor({ ...base, plan: source({ serves: async () => false, token: async () => ({}) }) })).reason, 'no_plan_sign_in')
  assert.equal((await payFor(base)).reason, 'no_plan_sign_in')
  assert.equal((await payFor({ ...base, plan: source() })).reason, 'plan')
  const limited = await payFor({ ...base, plan: source({ allowFallback: () => true }), run: async (t) => { if (t === 'plan-token') throw new ProviderError('OpenAI', 429, 'x'); return t } })
  assert.equal(limited.reason, 'plan_limit')
  const dead = await payFor({ ...base, plan: source({ allowFallback: () => true, token: async () => ({ failed: true }) }) })
  assert.equal(dead.reason, 'plan_auth_failed')
})

test('ChatGPT plan only never reaches for the key while signed in', async () => {
  let ran = 0
  const base = { modelId: 'gpt-5', images: false, apiKey: () => 'sk-test', noKey: 'no', run: async () => { ran++; return 1 } }
  const only = (over: Partial<PlanSource> = {}) => source({ planOnly: () => true, allowFallback: () => true, ...over })
  const stops = (e: unknown) => e instanceof PlanStop && e.message === PLAN_ONLY_STOPPED
  await assert.rejects(payFor({ ...base, images: true, plan: only() }), stops)
  await assert.rejects(payFor({ ...base, plan: only({ serves: async () => false }) }), stops)
  await assert.rejects(payFor({ ...base, plan: only({ token: async () => ({ failed: true }) }) }), stops)
  await assert.rejects(payFor({ ...base, run: async (t) => { ran++; if (t === 'plan-token') throw new ProviderError('OpenAI', 429, 'x'); return 1 }, plan: only() }), stops)
  assert.equal(ran, 1) // only the plan attempt that hit its limit
  // signed out: nothing to protect, the key is the only way
  assert.equal((await payFor({ ...base, plan: only({ serves: async () => false, token: async () => ({}) }) })).billing, 'api_key')
})

test('the skip notice is posted once per agent per reason', async () => {
  const plan = source({ serves: async () => false })
  const go = (agentId: string, images = false) => payFor({ modelId: 'gpt-5', images, agentId, plan, apiKey: () => 'sk-test', noKey: 'no', run: async () => 1 })
  await go('once'); await go('once'); await go('once', true); await go('once', true); await go('other')
  assert.deepEqual(plan.notes, [SKIPPED.not_on_plan, SKIPPED.image, SKIPPED.not_on_plan])
})

test('usage rows keep subscription, API key, and local apart', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.usage.record({ model: 'openai:gpt-5', tokens, billing: 'subscription' })
    ctx.usage.record({ model: 'openai:gpt-5', tokens, billing: 'api_key' })
    ctx.usage.record({ model: 'local:qwen3-1.7b', tokens })
    const rows = ctx.usage.report().rows
    assert.equal(rows.length, 3)
    assert.equal(rows.find((r) => r.billing === 'subscription')?.usd, 0)
    assert.equal(rows.find((r) => r.billing === 'subscription')?.priced, false)
    assert.equal((rows.find((r) => r.billing === 'api_key')?.usd ?? 0) > 0, true)
    assert.equal(rows.find((r) => r.model.startsWith('local:'))?.billing, 'local')
    postNote(ctx, undefined, PLAN_NOTICE)
    postNote(ctx, undefined, PLAN_NOTICE)
    const agent = ctx.agents.list().find((a) => a.isMain)!
    const page = ctx.tx.page(agent.id, undefined, 5, agent.currentSessionId)
    assert.equal(page.filter((e) => e.body.kind === 'notice' && e.body.text === PLAN_NOTICE).length, 1)
  } finally { cleanup() }
})

test('an older usage table gains a billing column without mixing the two', () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE usage(day TEXT NOT NULL, agent_id TEXT NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL,
    input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
    cache_write INTEGER NOT NULL DEFAULT 0, server_tools INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY(day, agent_id, source, model))`)
  db.prepare('INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?)').run('2026-01-01', '', 'user', 'local:qwen', 1, 1, 0, 0, 0, 0)
  db.prepare('INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?)').run('2026-01-01', '', 'user', 'openai:gpt-5', 1, 1, 0, 0, 0, 1)
  const usage = new Usage(db as unknown as ConstructorParameters<typeof Usage>[0], () => DEFAULT_SETTINGS)
  usage.now = () => Date.parse('2026-01-01T12:00:00Z')
  const rows = usage.report(400).rows
  assert.equal(rows.find((r) => r.model === 'local:qwen')?.billing, 'local')
  assert.equal(rows.find((r) => r.model === 'openai:gpt-5')?.billing, 'api_key')
  db.close()
})
