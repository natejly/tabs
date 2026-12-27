import assert from 'node:assert/strict'
import { test } from 'node:test'
import { providerInfo, setCliProvider } from '../../providers/keys.js'
import { CLAUDE_FALLBACK } from '../../providers/models.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { routeModel, setRoutes } from '../onboarding/models.js'
import { forgetPlanModels, parseModels, planModels, withBuiltIn } from './models.js'
import { setPlanConfig } from './status.js'
import { FAKE, rig } from './rig.js'

const row = (value: string, resolvedModel?: string) => ({ value, displayName: value, ...(resolvedModel ? { resolvedModel } : {}) })
const LIST = [row('default', 'claude-opus-5-6'), row('opus', 'claude-opus-5-6'), row('fable', 'claude-fable-5-2'), row('claude-opus-5-5', 'claude-opus-5-5')]

test('parseModels: full ids once each in the CLI order; aliases an old CLI does not resolve, 1M variants and junk are left out', () => {
  assert.deepEqual(parseModels({ models: LIST }), ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5'])
  assert.deepEqual(parseModels({ models: [row('opus'), row('claude-sonnet-5'), row('x', 'claude-opus-4-6[1m]'), null, { value: 7 }] }), ['claude-sonnet-5'])
  for (const v of [undefined, null, {}, { models: 'no' }]) assert.deepEqual(parseModels(v), [])
})

test('parseModels: a row the CLI does not resolve is the model its name spells, or its description when the name has no version', () => {
  const named = (value: string, displayName: string, description = '') => ({ value, displayName, description })
  assert.deepEqual(parseModels({ models: [
    named('default', 'Default (recommended)', 'Use the default model (currently Opus 5.6)'), named('opus', 'Opus 5.6'), named('fable', 'Claude Fable 5.2'), named('sonnet', 'Sonnet', 'Sonnet 5 · Best for everyday tasks'), named('haiku', 'Haiku 4.5 (fast)'),
    named('claude-opus-5-5', 'Opus 5.5'),
  ] }), ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5', 'claude-haiku-4-5', 'claude-opus-5-5'])
  // a resolved id wins over the name; no guess from a name without a version, of another family, or that does not spell the id
  assert.deepEqual(parseModels({ models: [{ ...named('opus', 'Opus 5.6'), resolvedModel: 'claude-opus-5-7' }, named('sonnet', 'Sonnet', 'For everyday tasks'), named('best', 'Opus 5.6'), named('haiku', 'Haiku 3.5'), named('opus[1m]', 'Opus 5.6 (1M context)'), named('sonnet', 'Sonnet 4')] }), ['claude-opus-5-7'])
})

test('withBuiltIn: a built-in model the menu lacks is added, newest of its family first; one the CLI names, dated or not, is not repeated', () => {
  // Claude Code 2.1.307's own menu, read on 2026-12-27; it sends each of the three newer ids on as asked
  assert.deepEqual(withBuiltIn(['claude-opus-5-5', 'claude-fable-5-1', 'claude-sonnet-5-5', 'claude-haiku-5-5']),
    ['claude-opus-5-6', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
  // a menu that is ahead of the app keeps its order and its newer model
  assert.deepEqual(withBuiltIn(['claude-opus-5-7', 'claude-nova-1', 'claude-haiku-5-5-20260801']),
    ['claude-opus-5-7', 'claude-nova-1', 'claude-haiku-5-5-20260801', 'claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5'])
  assert.deepEqual(withBuiltIn([]), CLAUDE_FALLBACK)
})

test('planModels: the CLI\'s own list with the built-in one; a failed ask keeps the last one, and with none the built-in list is offered', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const none = rig({ turns: [] })
  try {
    forgetPlanModels()
    assert.deepEqual(await planModels(ctx, FAKE), CLAUDE_FALLBACK, 'a CLI that names no models')
  } finally { none.cleanup() }
  const r = rig({ turns: [], models: LIST } as never)
  try {
    forgetPlanModels()
    const ids = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-sonnet-5-5']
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

test('an older Claude Code keeps the default model: its list has the built-in models, so nothing steps back to the Opus it names', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const r = rig({ turns: [], models: [row('opus', 'claude-opus-5-5'), row('sonnet', 'claude-sonnet-5-5')] } as never)
  try {
    forgetPlanModels()
    setPlanConfig(ctx, { enabled: true })
    const models = await planModels(ctx, FAKE)
    setCliProvider(async () => ({ enabled: true, state: 'signed_in', models }))
    const p = await providerInfo(ctx, 'claude-cli')
    assert.deepEqual(p.models.filter((m) => m.group === 'latest').map((m) => m.label), ['Claude Opus 5.6', 'Claude Sonnet 5.6', 'Claude Fable 5.2', 'Claude Haiku 5.5'])
    assert.deepEqual(p.models.filter((m) => m.group === 'older').map((m) => m.label), ['Claude Opus 5.5', 'Claude Sonnet 5.5'])
    setRoutes(ctx, [p])
    assert.equal(routeModel(ctx), undefined)
  } finally { setRoutes(ctx, undefined); setCliProvider(async () => ({ enabled: false, state: 'not_installed' })); forgetPlanModels(); r.cleanup(); cleanup() }
})
