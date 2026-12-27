import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { beforeEach, test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import type { TurnRequest } from '../../claude.js'
import { describeApiError, isImageError, isTransient } from '../../claude.js'
import { ProviderError } from '../../providers/wire.js'
import { createOpenAI } from '../../providers/openai.js'
import { Usage } from '../../usage.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { IMAGE_REJECTED, PLAN_NOTICE, PLAN_ONLY_STOPPED, PLAN_SIGNED_OUT, PLAN_STOPPED, PlanImageRejected, PlanStop, SKIPPED, isPlanLimit, payFor, resetPlanLimit, type PlanSource } from './pay.js'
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

beforeEach(resetPlanLimit) // plan exhaustion is module state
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

test('images use the plan token like text', async () => {
  const seen: string[] = []
  const out = await payFor({ modelId: 'gpt-5', images: true, plan: source(), apiKey: () => 'sk-test', noKey: 'no', run: async (t) => { seen.push(t); return 1 } })
  assert.deepEqual(seen, ['plan-token'])
  assert.equal(out.billing, 'subscription')
})

const rejects = (t: string) => { if (t === 'plan-token') throw new ProviderError('OpenAI', 400, 'Invalid image'); return 'key' }

test('a plan 4xx on an image: the key when allowed, else a readable stop; plan-only never uses the key', async () => {
  const base = { modelId: 'gpt-5', images: true, apiKey: () => 'sk-test' as string | undefined, noKey: 'no', run: async (t: string) => rejects(t) }
  const out = await payFor({ ...base, plan: source({ allowFallback: () => true }) })
  assert.equal(out.value, 'key')
  assert.equal(out.reason, 'image')
  assert.equal(out.notice, SKIPPED.image)
  const stop = (e: unknown) => e instanceof PlanImageRejected && e.message === IMAGE_REJECTED && e.code === 'image_rejected'
  await assert.rejects(payFor({ ...base, plan: source() }), stop) // fallback off
  await assert.rejects(payFor({ ...base, plan: source({ allowFallback: () => true, apiKey: () => undefined }), apiKey: () => undefined }), stop)
  await assert.rejects(payFor({ ...base, plan: source({ allowFallback: () => true, planOnly: () => true }) }), stop)
  // the same 4xx without an image is a real error, not an image problem
  await assert.rejects(payFor({ ...base, images: false, plan: source({ allowFallback: () => true }) }), ProviderError)
  // an auth or limit error on an image is still handled as before
  const limited = async (t: string) => { if (t === 'plan-token') throw new ProviderError('OpenAI', 429, 'usage limit reached'); return 'key' }
  assert.equal((await payFor({ ...base, run: limited, plan: source({ allowFallback: () => true }) })).reason, 'plan_limit')
})

test('no key and no plan throws the owner-readable message with code config', async () => {
  await assert.rejects(payFor({ modelId: 'gpt-5', images: true, apiKey: () => undefined, noKey: 'No OpenAI API key: add one', run: async () => 1 }), (e: unknown) => describeApiError(e).code === 'config' && describeApiError(e).message === 'No OpenAI API key: add one')
})

test('fallback off stops; fallback on switches once and says so', async () => {
  const off = source({ token: async () => ({ failed: true }) })
  await assert.rejects(payFor({ modelId: 'gpt-5', images: false, plan: off, apiKey: () => 'sk-test', noKey: 'no', run: async () => 1 }), (e: unknown) => e instanceof PlanStop && e.message === PLAN_SIGNED_OUT && e.code === 'auth')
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

  resetPlanLimit()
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
  assert.equal(bearers[1], 'Bearer plan-token') // images ride the plan too
  assert.equal(asked, 2)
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

test('images stay in the plan request, in history and in tool results, and a later text turn works', async () => {
  const bodies: { auth: string; body: string }[] = []
  const client = createOpenAI({
    key: () => undefined, plan: () => source({ apiKey: () => undefined }),
    fetch: (async (_u: string, init: { headers: { authorization: string }; body: string }) => { bodies.push({ auth: init.headers.authorization, body: init.body }); return sse() }) as typeof fetch,
  })
  const history = [
    { role: 'user', content: [png, { type: 'text', text: 'look' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'attachment_read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'shot' }, png] }] },
    { role: 'assistant', content: [{ type: 'text', text: 'seen' }] },
  ]
  const mid = textReq()
  mid.messages = history.slice(0, 3) as TurnRequest['messages'] // images in the newest turn
  await client.stream(mid, sink)
  assert.equal(bodies[0]!.auth, 'Bearer plan-token')
  assert.equal(mid.paid?.billing, 'subscription')
  assert.equal(bodies[0]!.body.match(/input_image/g)?.length, 2)

  const later = textReq()
  later.messages = [...history, { role: 'user', content: 'hello' }] as TurnRequest['messages']
  await client.stream(later, sink)
  assert.equal(bodies[1]!.auth, 'Bearer plan-token')
  assert.equal(later.paid?.billing, 'subscription')
  assert.equal(bodies[1]!.body.match(/input_image/g)?.length, 2)
  assert.doesNotMatch(bodies[1]!.body, /image omitted/)
})

test('a plan image rejection reaches the owner in words and the loop treats it as an image error', () => {
  const e = new PlanImageRejected()
  assert.deepEqual(describeApiError(e), { message: IMAGE_REJECTED, code: 'image_rejected' })
  assert.equal(isImageError(e), true)
  assert.equal(isTransient(e), false)
})

test('ChatGPT plan only never reaches for the key while signed in', async () => {
  let ran = 0
  const base = { modelId: 'gpt-5', images: false, apiKey: () => 'sk-test', noKey: 'no', run: async () => { ran++; return 1 } }
  const only = (over: Partial<PlanSource> = {}) => source({ planOnly: () => true, allowFallback: () => true, ...over })
  const stops = (e: unknown) => e instanceof PlanStop && e.message === PLAN_ONLY_STOPPED
  await assert.rejects(payFor({ ...base, run: async (t) => rejects(t), images: true, plan: only() }), (e: unknown) => e instanceof PlanImageRejected)
  await assert.rejects(payFor({ ...base, plan: only({ serves: async () => false }) }), stops)
  await assert.rejects(payFor({ ...base, plan: only({ token: async () => ({ failed: true }) }) }), stops)
  await assert.rejects(payFor({ ...base, run: async (t) => { ran++; if (t === 'plan-token') throw new ProviderError('OpenAI', 429, 'usage limit reached'); return 1 }, plan: only() }), stops)
  assert.equal(ran, 1) // only the plan attempt that hit its limit
  // signed out: nothing to protect, the key is the only way
  assert.equal((await payFor({ ...base, plan: only({ serves: async () => false, token: async () => ({}) }) })).billing, 'api_key')
})

test('plan only: the code says what the owner has to fix, a spent plan, an expired sign-in or a model the plan does not have', async () => {
  const code = (over: Partial<PlanSource>, run = async (): Promise<number> => 1) =>
    payFor({ modelId: 'gpt-5', images: false, noKey: 'no', run, plan: source({ planOnly: () => true, ...over }) }).then(() => 'paid', (e: unknown) => describeApiError(e).code)
  assert.equal(await code({ token: async () => ({ failed: true }) }), 'auth')
  assert.equal(await code({ serves: async () => false, token: async () => ({ failed: true }) }), 'auth')
  assert.equal(await code({ serves: async () => false }), 'config')
  assert.equal(await code({}, async () => { throw new ProviderError('OpenAI', 429, 'usage limit reached') }), 'plan_limit')
})

test('the skip notice is posted once per agent per reason', async () => {
  const plan = source({ serves: async () => false })
  const go = (agentId: string) => payFor({ modelId: 'gpt-5', images: false, agentId, plan, apiKey: () => 'sk-test', noKey: 'no', run: async () => 1 })
  await go('once'); await go('once'); await go('other')
  assert.deepEqual(plan.notes, [SKIPPED.not_on_plan, SKIPPED.not_on_plan])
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

test('payFor reports why the API key paid', async () => {
  const base = { modelId: 'gpt-5', apiKey: () => 'sk-test', noKey: 'no', run: async (t: string) => t }
  const why = async (o: Partial<Parameters<typeof payFor>[0]>) => (await payFor({ ...base, images: false, ...o } as never)).reason
  assert.equal(await why({ images: true, plan: source({ allowFallback: () => true }), run: async (t: string) => rejects(t) }), 'image')
  assert.equal(await why({}), 'no_plan')
  assert.equal(await why({ plan: source({ serves: async () => false }) }), 'not_on_plan')
  assert.equal(await why({ plan: source({ token: async () => ({}) }) }), 'plan_signed_out')
  assert.equal(await why({ plan: source({ token: async () => ({ failed: true }), allowFallback: () => true }) }), 'plan_signed_out')
  const limited = (async (t: string) => { if (t === 'plan-token') throw Object.assign(new Error('usage limit'), { status: 429 }); return t }) as never
  assert.equal(await why({ plan: source({ allowFallback: () => true }), run: limited }), 'plan_limit')
  resetPlanLimit()
  assert.equal((await payFor({ ...base, images: false, plan: source(), run: async () => 1 })).reason, undefined)
})

const limitSse = (secs = 120) => new Response(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'usage_limit_reached', code: 'subscription_sharing_usage_limit_exceeded', message: 'The ChatGPT user has reached their Subscription Sharing usage limit. Use an API key instead.', resets_in_seconds: secs } })}\n\n`, { status: 200 })
function limitClient(o: { key?: string; bearers: string[] }) {
  return createOpenAI({
    key: () => o.key, plan: () => source({ allowFallback: () => true, apiKey: () => o.key }),
    fetch: (async (_u: string, init: { headers: { authorization: string } }) => { o.bearers.push(init.headers.authorization); return init.headers.authorization === 'Bearer plan-token' ? limitSse() : sse() }) as typeof fetch,
  })
}

test('a plan limit that arrives as a stream error retries on the key, then skips the plan until reset', async (t) => {
  resetPlanLimit()
  const bearers: string[] = []
  const client = limitClient({ key: 'sk-test', bearers })
  const req = textReq()
  await client.stream(req, sink)
  assert.deepEqual(bearers, ['Bearer plan-token', 'Bearer sk-test'])
  assert.equal(req.paid?.billing, 'api_key')
  assert.equal(req.paid?.reason, 'plan_limit')
  bearers.length = 0
  await client.stream(textReq(), sink)
  assert.deepEqual(bearers, ['Bearer sk-test']) // no plan request while exhausted
  // after the reset the plan is tried again
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 3 * 60_000)
  bearers.length = 0
  await client.stream(textReq(), sink)
  assert.deepEqual(bearers, ['Bearer plan-token', 'Bearer sk-test'])
  resetPlanLimit()
})

test('plan limit with no API key tells the owner to wait, not the raw provider text', async () => {
  resetPlanLimit()
  const client = limitClient({ key: undefined, bearers: [] })
  await assert.rejects(client.stream(textReq(), sink), (e: Error) => e instanceof PlanStop && /Wait until it resets/.test(e.message) && /resets \(around/.test(e.message) && !/Subscription Sharing/.test(e.message))
  resetPlanLimit()
})

test('isPlanLimit knows quota error codes', () => {
  assert.ok(isPlanLimit({ code: 'insufficient_quota' }))
  assert.ok(isPlanLimit({ code: 'subscription_sharing_usage_limit_exceeded' }))
  assert.ok(!isPlanLimit({ code: 'invalid_request' }))
})

test('a bare or per-minute 429 is not a plan limit; a reset time or usage word is', () => {
  assert.ok(!isPlanLimit(new ProviderError('OpenAI', 429, 'Too many requests')))
  assert.ok(!isPlanLimit(new ProviderError('OpenAI', 429, 'slow down', { code: 'rate_limit_exceeded' })))
  assert.ok(isPlanLimit(new ProviderError('OpenAI', 429, 'x', { resetsInSeconds: 600 })))
  assert.ok(isPlanLimit(new ProviderError('OpenAI', 429, 'The usage limit has been reached')))
})
