import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { DEFAULT_MODEL, type AnyProviderId, type ProviderInfo } from '@boathouse/protocol'
import { firstUsableModel, providerInfo, setCliProvider } from '../../providers/keys.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { forgetPlanModels, planModels } from '../claude-plan/models.js'
import { FAKE, rig } from '../claude-plan/rig.js'
import { setPlanConfig } from '../claude-plan/status.js'
import { collectHealth } from '../health/check.js'
import { hasModelRoute, routeModel, setRoutes } from './models.js'

const row = (id: AnyProviderId, connected: boolean, ...models: string[]): ProviderInfo => ({ id, name: id, connected, source: null, models: models.map((m) => ({ id: `${id}:${m}`, label: m })) })
const bins = { claude: true }

test('firstUsableModel: order ChatGPT, local, Cursor, Grok; unconnected and empty rows are skipped; Claude is never picked', () => {
  const all = [row('claude-cli', true, 'claude-opus-5-5'), row('grok', true, 'g1'), row('cursor', true, 'c1'), row('local', true, 'l1', 'l2'), row('openai', true, 'gpt-x')]
  assert.equal(firstUsableModel(all), 'openai:gpt-x')
  assert.equal(firstUsableModel(all.filter((p) => p.id !== 'openai')), 'local:l1')
  assert.equal(firstUsableModel(all.filter((p) => p.id === 'cursor' || p.id === 'grok')), 'cursor:c1')
  assert.equal(firstUsableModel(all.filter((p) => p.id === 'grok')), 'grok:g1')
  assert.equal(firstUsableModel([row('openai', false), row('local', true)]), undefined)
  assert.equal(firstUsableModel([row('claude-cli', true, 'claude-opus-5-5')]), undefined)
  assert.equal(firstUsableModel([]), undefined)
})

test('the untouched default reads as the connected route\'s model while the plan is off; nothing is rewritten', () => {
  for (const [list, want] of [
    [[row('openai', true, 'gpt-x')], 'openai:gpt-x'],
    [[row('local', true, 'l1')], 'local:l1'],
    [[row('cursor', true, 'c1')], 'cursor:c1'],
    [[row('grok', true, 'g1')], 'grok:g1'],
    [[row('local', true, 'l1'), row('openai', true, 'gpt-x')], 'openai:gpt-x'],
  ] as const) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      ctx.settings.routeFallback = () => routeModel(ctx)
      assert.equal(ctx.settings.get().model, DEFAULT_MODEL)
      setRoutes(ctx, [...list])
      assert.equal(ctx.settings.modelFor(ctx.agents.ensureMain()), want)
      assert.equal(ctx.settings.get().model, DEFAULT_MODEL, 'the stored value is untouched')
    } finally { cleanup() }
  }
})

test('plan on keeps Claude; an owner-chosen model is never replaced; nothing connected keeps the default; Background stays as set', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.routeFallback = () => routeModel(ctx)
    const main = ctx.agents.ensureMain()
    setRoutes(ctx, [row('openai', true, 'gpt-x')])
    setPlanConfig(ctx, { enabled: true })
    assert.equal(ctx.settings.modelFor(main), DEFAULT_MODEL)
    setPlanConfig(ctx, { enabled: false })
    ctx.settings.put({ model: 'claude-cli:claude-sonnet-5-5' }, 'owner')
    assert.equal(ctx.settings.modelFor(main), 'claude-cli:claude-sonnet-5-5')
    ctx.settings.put({ model: DEFAULT_MODEL, reviewerModel: 'local:bg' }, 'owner')
    assert.equal(ctx.settings.lowModel(main), 'local:bg')
    setRoutes(ctx, [])
    assert.equal(ctx.settings.modelFor(main), DEFAULT_MODEL)
  } finally { cleanup() }
})

test('a Claude Code too old to know the default runs the newest Opus it names, though the route offers the default too; a model someone picked is left alone', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const r = rig({ turns: [] })
  // The whole path: the CLI is asked, the built-in models are added, and the route lists them all.
  const names = async (...ids: string[]) => {
    fs.writeFileSync(path.join(r.dir, 'script.json'), JSON.stringify({ turns: [], models: ids.map((value) => ({ value, displayName: value })) }))
    const models = (await planModels(ctx, FAKE, true)).ids
    setCliProvider(async () => ({ enabled: true, state: 'signed_in', models }))
    const p = await providerInfo(ctx, 'claude-cli')
    assert.ok(p.models.some((m) => m.id.startsWith(DEFAULT_MODEL)), 'the default is always offered, by its plain id or a dated one')
    setRoutes(ctx, [p])
  }
  const own = DEFAULT_MODEL.slice('claude-cli:'.length)
  try {
    ctx.settings.routeFallback = () => routeModel(ctx)
    setPlanConfig(ctx, { enabled: true })
    const main = ctx.agents.ensureMain()
    assert.equal(ctx.settings.modelFor(main), DEFAULT_MODEL, 'Claude Code has not said yet')
    await names('claude-sonnet-5-5', 'claude-opus-5', 'claude-opus-5-5')
    assert.equal(ctx.settings.modelFor(main), 'claude-cli:claude-opus-5-5')
    assert.equal(ctx.settings.get().model, DEFAULT_MODEL, 'the stored value is untouched')
    for (const [ids, why] of [
      [['claude-opus-5-5', own], 'an updated Claude Code runs the default'],
      [['claude-opus-5-5', `${own}-20261201`], 'it names the default by its dated id'],
      [['claude-opus-5-5', 'claude-opus-99'], 'it is ahead of the default: nothing moves to a newer model'],
      [['claude-sonnet-5-5'], 'no Opus named'],
    ] as const) {
      await names(...ids)
      assert.equal(ctx.settings.modelFor(main), DEFAULT_MODEL, why)
    }
    await names('claude-opus-5', 'claude-opus-5-5')
    ctx.settings.put({ model: 'claude-cli:claude-opus-5' }, 'owner')
    assert.equal(ctx.settings.modelFor(main), 'claude-cli:claude-opus-5')
    ctx.agents.update(main.id, { model: DEFAULT_MODEL })
    assert.equal(ctx.settings.modelFor(ctx.agents.get(main.id)!), DEFAULT_MODEL, 'a Bot set to the default model itself keeps it')
  } finally { setRoutes(ctx, undefined); setCliProvider(async () => ({ enabled: false, state: 'not_installed' })); forgetPlanModels(); r.cleanup(); cleanup() }
})

test('local, Cursor and Grok each count as a model route; with none, Health names every route', () => {
  for (const list of [[row('local', true, 'l1')], [row('cursor', true, 'c1')], [row('grok', true, 'g1')]]) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      assert.equal(hasModelRoute(ctx), false)
      setRoutes(ctx, list)
      assert.equal(hasModelRoute(ctx), true)
      assert.ok(!collectHealth(ctx, bins).some((f) => f.id === 'model'))
    } finally { cleanup() }
  }
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setRoutes(ctx, [row('local', false), row('cursor', false), row('grok', false)])
    const f = collectHealth(ctx, bins).find((x) => x.id === 'model')
    assert.ok(f)
    assert.match(f!.summary, /Claude plan.*ChatGPT.*local.*Cursor.*Grok/)
  } finally { cleanup() }
})
