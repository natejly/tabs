import assert from 'node:assert/strict'
import { test } from 'node:test'
import { providerInfo, setCliProvider } from '../../providers/keys.js'
import { CLAUDE_FALLBACK } from '../../providers/models.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { forgetPlanModels, parseModels, planModels } from './models.js'
import { FAKE, rig } from './rig.js'

const row = (value: string, resolvedModel?: string) => ({ value, displayName: value, ...(resolvedModel ? { resolvedModel } : {}) })
const LIST = [row('default', 'claude-opus-5-6'), row('opus', 'claude-opus-5-6'), row('fable', 'claude-fable-5-2'), row('claude-opus-5-5', 'claude-opus-5-5')]

test('parseModels: full ids once each in the CLI order; aliases an old CLI does not resolve, 1M variants and junk are left out', () => {
  assert.deepEqual(parseModels({ models: LIST }), ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5'])
  assert.deepEqual(parseModels({ models: [row('opus'), row('claude-sonnet-5'), row('x', 'claude-opus-4-6[1m]'), null, { value: 7 }] }), ['claude-sonnet-5'])
  for (const v of [undefined, null, {}, { models: 'no' }]) assert.deepEqual(parseModels(v), [])
})

test('planModels: the list is the CLI\'s own; a failed ask keeps the last one, and with none the built-in list is offered', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const none = rig({ turns: [] })
  try {
    forgetPlanModels()
    assert.deepEqual(await planModels(ctx, FAKE), CLAUDE_FALLBACK, 'a CLI that names no models')
  } finally { none.cleanup() }
  const r = rig({ turns: [], models: LIST } as never)
  try {
    forgetPlanModels()
    const ids = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5']
    assert.deepEqual(await planModels(ctx, FAKE), ids)
    assert.deepEqual(r.of('stdin'), [], 'no prompt was sent')
    const asks = r.of('control').length
    await planModels(ctx, FAKE)
    assert.equal(r.of('control').length, asks, 'asked once, then cached')
    forgetPlanModels()
    assert.deepEqual(await planModels(ctx, '/nonexistent/claude'), ids, 'a failed ask keeps the last list')
  } finally { forgetPlanModels(); r.cleanup(); cleanup() }
})

test('providerInfo: the plan offers the CLI\'s models, the newest of each family first-class and the rest as older', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setCliProvider(async () => ({ enabled: true, state: 'signed_in', models: ['claude-opus-5-6', 'claude-opus-5-5', 'claude-fable-5-2'] }))
    const p = await providerInfo(ctx, 'claude-cli')
    assert.deepEqual(p.models.map((m) => [m.id, m.label, m.group, m.pays]), [
      ['claude-cli:claude-opus-5-6', 'Claude Opus 5.6', 'latest', 'plan'], ['claude-cli:claude-fable-5-2', 'Claude Fable 5.2', 'latest', 'plan'], ['claude-cli:claude-opus-5-5', 'Claude Opus 5.5', 'older', 'plan'],
    ])
    setCliProvider(async () => ({ enabled: true, state: 'signed_out' }))
    assert.deepEqual((await providerInfo(ctx, 'claude-cli')).unavailable!.map((m) => m.id), CLAUDE_FALLBACK.map((id) => `claude-cli:${id}`))
  } finally { setCliProvider(async () => ({ enabled: false, state: 'not_installed' })); cleanup() }
})
