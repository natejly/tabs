import { collectNotices } from './notices.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardTiming, withGuards, type ClaudeClient, type TurnRequest } from './claude.js'
import { PlanStop } from './plugins/chatgpt/pay.js'
import { ProviderError } from './providers/wire.js'
import { REVIEWER_MODEL } from '@boathouse/protocol'
import { FakeClaude, makeCtx, text } from './testutil.js'

guardTiming.retryMs = 1
guardTiming.scale = 0.001
const ok = (model: string) => ({ id: 'm', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'from ' + model, citations: null }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }) as any
const R = (o: Partial<TurnRequest> = {}) => ({ model: 'openai:gpt-6.1-sol', system: [], messages: [{ role: 'user', content: 'hi' }], tools: [], effort: 'low', agentId: 'a1', sessionId: 's1', ...o }) as unknown as TurnRequest
const H = { start() {}, delta() {} } as any
const down = () => new ProviderError('OpenAI', 503, 'overloaded')

/** A client where every model named in `broken` throws `err()`; `streamFirst` makes the first model emit text before it fails. */
function rig(o: { broken: Record<string, () => unknown>; streamFirst?: boolean; fallback?: string; settings?: Record<string, unknown> }) {
  const calls: string[] = []
  const recorded: { model: string; tokens: any }[] = []
  const notices: { from: string; to: string }[] = []
  const inner: ClaudeClient = {
    async stream(r, h) {
      calls.push(r.model)
      const e = o.broken[r.model]
      if (e) { if (o.streamFirst) h.start('text'); throw e() }
      return ok(r.model)
    },
    review: async () => ({}) as any,
  }
  const c = withGuards(inner, {
    usage: { check: () => undefined, record: (x: any) => recorded.push({ model: x.model, tokens: x.tokens }), pause() {} } as any,
    settings: () => ({ halted: false, fallbackModel: o.fallback ?? 'anthropic:claude-sonnet-5-5', ...o.settings }) as any,
    onBudgetRefusal() {}, audit() {},
    onFallback: (i) => notices.push({ from: i.from, to: i.to }),
  })
  return { c, calls, recorded, notices }
}

test('fallback: a transient failure that outlasts the retries is answered once by the fallback model, usage is recorded against it, and the notice fires', async () => {
  const { c, calls, recorded, notices } = rig({ broken: { 'openai:gpt-6.1-sol': down } })
  const m = await c.stream(R(), H)
  assert.equal(calls.filter((x) => x === 'openai:gpt-6.1-sol').length, 5, 'the chosen model got its retries first')
  assert.equal(calls.filter((x) => x === 'anthropic:claude-sonnet-5-5').length, 1, 'the fallback is tried once')
  assert.match(JSON.stringify(m.content), /from anthropic:claude-sonnet-5-5/)
  assert.deepEqual(recorded.map((r) => r.model), ['anthropic:claude-sonnet-5-5'])
  assert.deepEqual(notices, [{ from: 'openai:gpt-6.1-sol', to: 'anthropic:claude-sonnet-5-5' }])
})

test('fallback: never for a 4xx (config, auth, bad request) or a refusal', async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    const { c, calls, notices } = rig({ broken: { 'openai:gpt-6.1-sol': () => new ProviderError('OpenAI', status, 'nope') } })
    await assert.rejects(c.stream(R(), H), /nope/)
    assert.deepEqual(calls, ['openai:gpt-6.1-sol'], `status ${status}`)
    assert.equal(notices.length, 0)
  }
  const quota = rig({ broken: { 'openai:gpt-6.1-sol': () => new ProviderError('OpenAI', 429, 'You exceeded your current quota', { code: 'insufficient_quota' }) } })
  await assert.rejects(quota.c.stream(R(), H))
  assert.deepEqual(quota.calls, ['openai:gpt-6.1-sol'], 'out of quota is not transient')
})

test('fallback: a 429 rate limit that outlasts its backoff does fall back', async () => {
  const { c, calls } = rig({ broken: { 'openai:gpt-6.1-sol': () => new ProviderError('OpenAI', 429, 'Rate limit reached', { code: 'rate_limit_exceeded' }) } })
  await c.stream(R(), H)
  assert.equal(calls.at(-1), 'anthropic:claude-sonnet-5-5')
})

test('fallback: never after output was streamed, never after a Stop', async () => {
  const streamed = rig({ broken: { 'openai:gpt-6.1-sol': down }, streamFirst: true })
  await assert.rejects(streamed.c.stream(R(), H))
  assert.deepEqual(streamed.calls, ['openai:gpt-6.1-sol'])
  const ac = new AbortController()
  const stopped = rig({ broken: { 'openai:gpt-6.1-sol': () => (ac.abort(), down()) } })
  await assert.rejects(stopped.c.stream(R({ signal: ac.signal }), H))
  assert.deepEqual(stopped.calls, ['openai:gpt-6.1-sol'])
  const named = rig({ broken: { 'openai:gpt-6.1-sol': () => Object.assign(new Error('aborted'), { name: 'AbortError' }) } })
  await assert.rejects(named.c.stream(R(), H))
  assert.deepEqual(named.calls, ['openai:gpt-6.1-sol'])
})

test('fallback: only when the fallback can do what the request needs (images, PDFs, tools)', async () => {
  {
    const png = [{ role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] }]
    const blind = rig({ broken: { 'openai:gpt-6.1-sol': down }, fallback: 'local:plain-text-model' })
    await assert.rejects(blind.c.stream(R({ messages: png as any }), H))
    assert.deepEqual(blind.calls.filter((m) => m.startsWith('local')), [], 'a model that cannot see images is not asked to')
    const sighted = rig({ broken: { 'openai:gpt-6.1-sol': down }, fallback: 'local:llava-vision' })
    await sighted.c.stream(R({ messages: png as any }), H)
    assert.equal(sighted.calls.at(-1), 'local:llava-vision')
    const pdf = [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AAAA' } }] }]
    const noPdf = rig({ broken: { 'anthropic:claude-sonnet-5-5': () => new ProviderError('Anthropic', 529, 'overloaded') }, fallback: 'openai:gpt-6.1-sol' })
    await assert.rejects(noPdf.c.stream(R({ model: 'anthropic:claude-sonnet-5-5', messages: pdf as any }), H))
    assert.equal(noPdf.calls.includes('openai:gpt-6.1-sol'), false)
    const huge = rig({ broken: { 'openai:gpt-6.1-sol': down } , fallback: 'anthropic:claude-sonnet-5-5' })
    await assert.rejects(huge.c.stream(R({ messages: [{ role: 'user', content: 'x'.repeat(4_500_000) }] as any }), H), 'a request that cannot fit the fallback window is not sent') // a plan Sonnet has a 200k window
  }
})

test('fallback: when the fallback fails too the original error surfaces, and it never falls back again', async () => {
  const { c, calls, notices } = rig({ broken: { 'openai:gpt-6.1-sol': down, 'anthropic:claude-sonnet-5-5': () => new ProviderError('Anthropic', 503, 'also down') } })
  await assert.rejects(c.stream(R(), H), /overloaded/)
  assert.equal(calls.filter((x) => x === 'anthropic:claude-sonnet-5-5').length, 1, 'one fallback call, no retries, no loop')
  assert.equal(notices.length, 0)
  const same = rig({ broken: { 'openai:gpt-6.1-sol': down }, fallback: 'openai:gpt-6.1-sol' })
  await assert.rejects(same.c.stream(R(), H))
  assert.equal(same.calls.length, 5, 'a fallback equal to the chosen model is ignored')
  const none = rig({ broken: { 'openai:gpt-6.1-sol': down }, fallback: '' })
  await assert.rejects(none.c.stream(R(), H))
  assert.equal(none.calls.length, 5)
})

test('fallback: background calls (activity line, triage) are not rerouted', async () => {
  for (const source of ['activity', 'triage'] as const) {
    const { c, calls } = rig({ broken: { 'openai:gpt-6.1-sol': down } })
    await assert.rejects(c.stream(R({ source: source as never }), H))
    assert.ok(!calls.includes('anthropic:claude-sonnet-5-5'), source)
  }
})

test('fallback through a real ctx: the chat gets one notice per turn, naming both models, and the ledger bills the fallback', async () => {
  let n = 0
  const claude = new FakeClaude([])
  claude.stream = async (req, h) => {
    if (req.model === 'openai:gpt-6.1-sol') throw down()
    n++
    h.start('text'); h.delta('text', 'answer from fallback')
    return { ...ok(req.model), content: [{ type: 'text', text: 'answer from fallback', citations: null }] }
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ fallbackModel: 'openai:gpt-6-luna' }, 'owner') // priced like Haiku 5.5 was ($0.10 / $0.50 per 1M): a plan fallback has no price to bill
    const main = ctx.agents.ensureMain()
    const notices = collectNotices(ctx.hub) // a status line for a toast, never a chat row
    ctx.agents.update(main.id, { model: 'openai:gpt-6.1-sol' })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hello' })
    await ctx.loop.idle(main.id)
    const page = ctx.tx.page(main.id)
    assert.ok(!page.some((e) => e.body.kind === 'notice' && /unavailable/.test(e.body.text)))
    assert.deepEqual(notices.filter((t) => /unavailable/.test(t)), ['GPT-6.1 Sol was unavailable, so this reply used GPT-6 Luna.'])
    assert.ok(page.some((e) => e.body.kind === 'assistant_text' && e.body.text.includes('answer from fallback')))
    const rows = ctx.db.prepare("SELECT model FROM usage WHERE source='user'").all() as { model: string }[]
    assert.ok(rows.length > 0 && rows.every((r) => r.model === 'openai:gpt-6-luna'), JSON.stringify(rows))
    assert.ok(n >= 1)
    // the per-turn cost the owner sees uses the model that answered, not the one that failed
    const turn = page.flatMap((e) => ((e.body as { turn?: { model: string; usd: number; priced: boolean } }).turn ? [(e.body as { turn: { model: string; usd: number; priced: boolean } }).turn] : []))
    assert.ok(turn.length > 0 && turn.every((t) => t.model === 'openai:gpt-6-luna' && t.priced && t.usd === (7 * 0.1 + 3 * 0.5) / 1e6), JSON.stringify(turn))
  } finally { cleanup() }
})

test('fallback: a Claude plan limit in a background run is answered by the Background model; attended chats and Automatic stop', async () => {
  const plan = 'claude-cli:claude-sonnet-5-5'
  const broken = { [plan]: () => new PlanStop('Claude plan limit reached.') }
  const bg = rig({ broken, settings: { reviewerModel: 'openai:gpt-5-mini' } })
  const m = await bg.c.stream(R({ model: plan, source: 'routine' }), H)
  assert.deepEqual(bg.calls, [plan, 'openai:gpt-5-mini'])
  assert.match(JSON.stringify(m.content), /from openai:gpt-5-mini/)
  for (const source of ['user', 'task', 'triage']) {
    const a = rig({ broken, settings: { reviewerModel: 'openai:gpt-5-mini' } })
    await assert.rejects(a.c.stream(R({ model: plan, source: source as never }), H), PlanStop)
    assert.deepEqual(a.calls, [plan], source)
  }
  const auto = rig({ broken, fallback: 'openai:gpt-5-mini', settings: { reviewerModel: REVIEWER_MODEL } })
  await auto.c.stream(R({ model: plan, source: 'heartbeat' }), H)
  assert.deepEqual(auto.calls, [plan, 'openai:gpt-5-mini'], 'Automatic uses the owner fallback model')
  const none = rig({ broken, fallback: '', settings: { reviewerModel: REVIEWER_MODEL } })
  await assert.rejects(none.c.stream(R({ model: plan, source: 'routine' }), H), PlanStop)
})

test('fallback: a plan Background model that hits its limit goes to the owner fallback model, never back to the plan (no loop)', async () => {
  const plan = 'claude-cli:claude-sonnet-5-5'
  const broken = { [plan]: () => new PlanStop('Claude plan limit reached.'), 'claude-cli:claude-haiku-5-5': () => new PlanStop('Claude plan limit reached.') }
  const viaFallback = rig({ broken, fallback: 'openai:gpt-5-mini', settings: { reviewerModel: 'claude-cli:claude-haiku-5-5' } })
  await viaFallback.c.stream(R({ model: plan, source: 'routine' }), H)
  assert.deepEqual(viaFallback.calls, [plan, 'openai:gpt-5-mini'])
  const none = rig({ broken, fallback: '', settings: { reviewerModel: 'claude-cli:claude-haiku-5-5' } })
  await assert.rejects(none.c.stream(R({ model: plan, source: 'routine' }), H), PlanStop)
  assert.deepEqual(none.calls, [plan], 'fails cleanly, no retry on the exhausted plan')
  const planFallback = rig({ broken, fallback: 'claude-cli:claude-haiku-5-5', settings: { reviewerModel: 'claude-cli:claude-haiku-5-5' } })
  await assert.rejects(planFallback.c.stream(R({ model: plan, source: 'routine' }), H), PlanStop)
  assert.deepEqual(planFallback.calls, [plan])
})
