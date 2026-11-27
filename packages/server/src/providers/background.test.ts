import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_MODEL, NEEDS_UNATTENDED_MODEL, REVIEWER_MODEL } from '@boathouse/protocol'
import { NeedsUnattendedModel, describeApiError, type ClaudeClient } from '../claude.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { backgroundChoices, unattendedAgent } from './background.js'
import { storeKey } from './keys.js'

const planGate = (m: string, s: string) => !(/^(claude-cli|opencode):/.test(m) && !['user', 'task', 'triage'].includes(s))
const gated = () => Object.assign(new FakeClaude([]), { runsUnattended: planGate }) as unknown as ClaudeClient

test('the typed error carries a stable code, whatever its words', () => {
  const e = new NeedsUnattendedModel('anything')
  assert.equal(describeApiError(e).code, NEEDS_UNATTENDED_MODEL)
})

test('a plan Bot runs background work on the Background model once one is set, never changes its own model', () => {
  const m = makeCtx(gated())
  try {
    const bot = m.ctx.agents.update(m.ctx.agents.create({ name: 'P' }).id, { model: 'claude-cli:claude-opus-5-5' })!
    assert.equal(unattendedAgent(m.ctx, bot, 'user').model, 'claude-cli:claude-opus-5-5', 'attended: untouched')
    assert.equal(unattendedAgent(m.ctx, bot, 'routine').model, 'claude-cli:claude-opus-5-5', 'Automatic on a plan Bot is still a plan model: the client will throw the typed error')
    m.ctx.settings.put({ reviewerModel: 'openai:gpt-5' } as never, 'owner')
    assert.equal(m.ctx.settings.lowModel(bot), m.ctx.settings.get().reviewerModel)
    for (const source of ['routine', 'heartbeat', 'agent']) assert.equal(m.ctx.settings.modelFor(unattendedAgent(m.ctx, bot, source)), m.ctx.settings.get().reviewerModel, source)
    assert.equal(m.ctx.agents.get(bot.id)!.model, 'claude-cli:claude-opus-5-5')
    m.ctx.settings.put({ reviewerModel: 'opencode:x/y' } as never, 'owner')
    assert.equal(unattendedAgent(m.ctx, bot, 'routine').model, 'claude-cli:claude-opus-5-5', 'a plan/OpenCode Background model is no fix')
    const api = m.ctx.agents.update(m.ctx.agents.create({ name: 'A' }).id, { model: DEFAULT_MODEL })!
    assert.equal(unattendedAgent(m.ctx, api, 'routine').model, DEFAULT_MODEL, 'an API-key Bot is untouched')
  } finally { m.cleanup() }
})

test('choices never include plan or OpenCode models, preselect the cheapest low tier, and flag a stored plan pick', async () => {
  process.env.BOATHOUSE_FAKE_PROVIDER = '1' // sealed model lists: no network
  const m = makeCtx(gated())
  try {
    assert.deepEqual((await backgroundChoices(m.ctx)).options, [], 'no key: nothing to choose from')
    storeKey(m.ctx, 'anthropic', 'sk-ant-fake-key')
    storeKey(m.ctx, 'openai', 'sk-fake-key-1')
    const ok = await backgroundChoices(m.ctx)
    assert.ok(ok.options.length > 2 && ok.options.every((o) => /^(anthropic|openai):/.test(o.id)))
    assert.ok(ok.suggested && ok.options.some((o) => o.id === ok.suggested))
    // The Claude plan runs background work since 39f5a41 (only OpenCode is attended-only), so it is never blocked, yet never offered (it does not pay by key).
    m.ctx.settings.put({ reviewerModel: 'claude-cli:claude-sonnet-5-5' } as never, 'owner')
    assert.equal((await backgroundChoices(m.ctx)).blocked, false)
    m.ctx.settings.put({ reviewerModel: 'opencode:some/model' } as never, 'owner')
    const info = await backgroundChoices(m.ctx)
    assert.equal(info.blocked, true)
    assert.ok(info.options.every((o) => !/^(claude-cli|opencode):/.test(o.id)))
    m.ctx.settings.put({ reviewerModel: REVIEWER_MODEL } as never, 'owner')
    assert.equal((await backgroundChoices(m.ctx)).blocked, false)
  } finally { m.cleanup(); delete process.env.BOATHOUSE_FAKE_PROVIDER }
})
