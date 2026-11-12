import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_MODEL } from '@boathouse/protocol'
import { FIREWORKS_LOW, OPENAI_DEFAULT, priceOf, providerOf, tierModel as providerTier } from './providers/models.js'
import { checkOutput, JOB_TIERS, JOB_TYPES, routeJob, tierModel } from './routing.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const A = 'anthropic:claude-opus-5', O = 'openai:gpt-6-astra', F = 'fireworks:accounts/fireworks/models/kimi-k2'
const FW = FIREWORKS_LOW
/** What settings.lowModel(bot) resolves to by default: the provider's low tier (a local Bot keeps its model). */
const low = (bot: string) => (providerOf(bot) === 'local' ? bot : providerTier(providerOf(bot), 'low', bot))
const H = low(A)

test('fixed job to tier map', () => {
  assert.deepEqual(JOB_TIERS, { lookup: 'low', summarize: 'low', research: 'medium', data: 'medium', writing: 'medium', code: 'high', general: 'high' })
  assert.equal(JOB_TYPES.length, 7)
})
test('every job type resolves to its tier model per provider', () => {
  const want = { anthropic: { low: H, medium: DEFAULT_MODEL, high: A }, openai: { low: low(O), medium: OPENAI_DEFAULT, high: O }, fireworks: { low: FW, medium: 'fireworks:accounts/fireworks/models/glm-5p3', high: F } }
  for (const [bot, p] of [[A, 'anthropic'], [O, 'openai'], [F, 'fireworks']] as const)
    for (const job of JOB_TYPES) {
      const r = routeJob({ job, validated: false, botModel: bot, low: low(bot) })
      assert.deepEqual(r, [{ tier: JOB_TIERS[job], model: want[p][JOB_TIERS[job]] }], `${job} ${p}`)
    }
})
test('validated: low then medium; deduped when they resolve alike; unvalidated low job runs once', () => {
  assert.deepEqual(routeJob({ job: 'code', validated: true, botModel: A, low: H }).map((a) => a.tier), ['low', 'medium'])
  assert.deepEqual(routeJob({ job: 'lookup', validated: false, botModel: A, low: H }).length, 1)
  assert.deepEqual(routeJob({ job: 'lookup', validated: true, botModel: DEFAULT_MODEL, low: H }).map((a) => a.model), [H, DEFAULT_MODEL])
  assert.deepEqual(routeJob({ job: 'code', validated: true, botModel: 'local:x', low: 'local:x' }), [{ tier: 'low', model: 'local:x' }]) // no low/medium entry: one attempt
  assert.deepEqual(routeJob({ job: 'code', validated: true, botModel: F, low: FW }).map((a) => a.model), [FW, 'fireworks:accounts/fireworks/models/glm-5p3'])
})
test('fireworks Bot: low is glm-5p3-flash, medium is glm-5p3, whatever the Bot runs', () => {
  assert.equal(tierModel('low', F, FW), 'fireworks:accounts/fireworks/models/glm-5p3-flash')
  assert.equal(tierModel('medium', F, FW), 'fireworks:accounts/fireworks/models/glm-5p3')
  assert.ok(priceOf(tierModel('low', F, FW)) && priceOf(tierModel('medium', F, FW)))
})
test('low is whatever the Background model resolves to, even on another provider', () => {
  assert.equal(tierModel('low', A, 'openai:gpt-6-luna'), 'openai:gpt-6-luna')
  assert.deepEqual(routeJob({ job: 'lookup', validated: false, botModel: A, low: 'openai:gpt-6-luna' }), [{ tier: 'low', model: 'openai:gpt-6-luna' }])
})
test('never crosses providers (without an owner pick)', () => {
  for (const bot of [A, O, F]) for (const t of ['low', 'medium', 'high'] as const) assert.equal(tierModel(t, bot, low(bot)).split(':')[0], bot.split(':')[0])
})
test('checkOutput', () => {
  assert.equal(checkOutput('  ', {}).ok, false)
  assert.equal(checkOutput('{"a":1}', { json: true }).ok, true)
  assert.equal(checkOutput('nope', { json: true }).ok, false)
  assert.equal(checkOutput('foo bar', { contains: ['foo', 'bar'] }).ok, true)
  assert.match(checkOutput('foo', { contains: ['foo', 'bar'] }).why ?? '', /bar/)
  assert.equal(checkOutput('id-42', { pattern: '^id-\\d+$' }).ok, true)
  assert.equal(checkOutput('id-x', { pattern: '^id-\\d+$' }).ok, false)
  const bad = checkOutput('x', { pattern: '(' })
  assert.equal(bad.ok, false)
  assert.match(bad.why ?? '', /invalid/)
})

test('run_in_background: a failed check retries on the medium model and audits both attempts', async () => {
  const claude = new FakeClaude([
    [toolUse('k1', 'run_in_background', { title: 'j', instructions: 'give json', job: 'lookup', check: { json: true } })],
    [text('not json')],
    [text('started')],
    [text('{"a":1}')],
    [text('ok')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => ctx.tasks.list(main.id).some((t) => t.status === 'done'))
    await ctx.loop.idle(main.id)
    const bot = ctx.settings.modelFor(main)
    const models = claude.calls.map((c) => c.model)
    assert.equal(models.filter((m) => m === ctx.settings.lowModel(main)).length, 1)
    assert.ok(models.includes(tierModel('medium', bot, ctx.settings.lowModel(main))))
    const rows = (ctx.db.prepare("SELECT data FROM audit WHERE kind='route' ORDER BY rowid").all() as { data: string }[]).map((r) => JSON.parse(r.data))
    const starts = rows.filter((r) => r.ok === undefined)
    assert.deepEqual(starts.map((r) => r.retry), [false, true])
    assert.equal(starts[1].model, tierModel('medium', bot, ctx.settings.lowModel(main)))
    assert.equal(rows.find((r) => r.retry && r.ok !== undefined).ok, true)
    assert.match(JSON.stringify(ctx.tasks.list(main.id)[0]), /check passed on the medium tier/)
  } finally {
    cleanup()
  }
})

test('checkOutput: a catastrophic pattern is cut off and reported invalid @quarantine', { skip: !process.env.QUARANTINE && 'quarantined' }, () => {
  const t0 = Date.now()
  const r = checkOutput(`${'a'.repeat(5000)}b`, { pattern: '(a+)+$' })
  assert.deepEqual(r, { ok: false, why: 'invalid pattern' })
  assert.ok(Date.now() - t0 < 200, `took ${Date.now() - t0} ms`)
})
