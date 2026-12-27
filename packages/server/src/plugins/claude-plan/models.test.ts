import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { ClaudePlanStatus } from '@boathouse/protocol'
import { kvSet } from '../../db.js'
import { createApp } from '../../http.js'
import { onProvidersChanged, providerInfo, setCliProvider } from '../../providers/keys.js'
import { CLAUDE_FALLBACK } from '../../providers/models.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { resetCliCache } from '../claude-code/cli.js'
import { routeModel, setRoutes } from '../onboarding/models.js'
import type { PluginManifest } from '../types.js'
import claudePlan from './index.js'
import { forgetPlanModels, parseModels, planModels, withBuiltIn } from './models.js'
import { FAKE, rig } from './rig.js'
import { resetStatus, setPlanConfig } from './status.js'

const phone: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}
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
  // Claude Code 2.1.307's own menu, read on 2026-12-27; it sends each of the three newer ids on as asked, with its fallback limits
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
    assert.deepEqual(await planModels(ctx, FAKE), { ids: CLAUDE_FALLBACK, list: { listed: 0, builtIn: CLAUDE_FALLBACK.length, failed: true } }, 'a CLI that names no models')
  } finally { none.cleanup() }
  const r = rig({ turns: [], models: LIST } as never)
  try {
    forgetPlanModels()
    const ids = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-sonnet-5-5']
    const t0 = Date.now()
    const got = await planModels(ctx, FAKE)
    assert.deepEqual(got.ids, ids)
    const { at, ...list } = got.list
    assert.deepEqual(list, { listed: 3, builtIn: 3 })
    assert.ok(at! >= t0 && at! <= Date.now())
    assert.deepEqual(r.of('stdin'), [], 'no prompt was sent')
    const asks = r.of('control').length
    await planModels(ctx, FAKE)
    assert.equal(r.of('control').length, asks, 'asked once, then cached')
    await planModels(ctx, FAKE, true)
    assert.equal(r.of('control').length, asks + 1, 'fresh asks again')
    const kept = (await planModels(ctx, FAKE)).list.at
    forgetPlanModels()
    assert.deepEqual(await planModels(ctx, '/nonexistent/claude'), { ids, list: { listed: 3, builtIn: 3, at: kept, failed: true } }, 'a failed ask keeps the last list and when it was read')
    kvSet(ctx.db, 'claudeplan:models', JSON.stringify(['claude-opus-5-5']))
    assert.deepEqual((await planModels(ctx, '/nonexistent/claude')).list, { listed: 1, builtIn: 5, failed: true, defaultRuns: 'Claude Opus 5.5' }, 'a row from an older version is a bare list with no time')
  } finally { forgetPlanModels(); r.cleanup(); cleanup() }
})

test('Refresh models: the owner\'s app asks Claude Code again at once; a paired phone cannot; no answer keeps the list and says so', async () => {
  resetStatus()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [phone])
  const script = { auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }, turns: [], models: [row('opus', 'claude-opus-5-6')] }
  const r = rig(script)
  const say = (models: unknown[]) => fs.writeFileSync(path.join(r.dir, 'script.json'), JSON.stringify({ ...script, models }))
  const sh = path.join(r.dir, 'sh') // the plugin finds its CLI through $SHELL: the fake, never the real one
  fs.writeFileSync(sh, `#!/bin/sh\necho '${FAKE}'\n`, { mode: 0o755 })
  const prev = process.env.SHELL
  process.env.SHELL = sh
  resetCliCache()
  const stop = claudePlan.start!(ctx)
  let told = 0
  const off = onProvidersChanged(() => { told++ })
  try {
    const app = createApp(ctx, 'tok')
    const call = async (method: string, to: string, token = 'tok', body?: unknown) => { const x = await app.request(`/api/claude-plan/${to}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { code: x.status, st: (await x.json()) as ClaudePlanStatus } }
    const offered = async () => (await providerInfo(ctx, 'claude-cli')).models.map((m) => m.id)
    assert.equal((await call('GET', 'status')).st.modelList, undefined, 'the plan is off: nothing is asked')
    assert.equal(r.of('control').filter((e) => e.request.request.subtype === 'initialize').length, 0)
    assert.equal((await call('PUT', 'config', 'tok', { enabled: true })).st.modelList?.listed, 1)

    say([row('opus', 'claude-opus-5-7'), row('claude-opus-5-6', 'claude-opus-5-6')])
    assert.equal((await call('GET', 'status')).st.modelList?.listed, 1, 'the known list is served until it is an hour old')
    assert.equal((await call('POST', 'models/refresh', 'dev-token')).code, 403)
    assert.ok(!(await offered()).includes('claude-cli:claude-opus-5-7'))
    told = 0
    const { code, st } = await call('POST', 'models/refresh')
    assert.equal(code, 200)
    assert.deepEqual([st.state, st.modelList?.listed, st.modelList?.builtIn, st.modelList?.failed], ['signed_in', 2, 5, undefined])
    assert.equal((await offered())[0], 'claude-cli:claude-opus-5-7')
    assert.equal(told, 1, 'whoever keeps a copy of the list looks again')

    say([])
    const bad = (await call('POST', 'models/refresh')).st.modelList
    assert.deepEqual(bad, { ...st.modelList, failed: true })
    assert.equal((await offered())[0], 'claude-cli:claude-opus-5-7')
  } finally {
    off(); stop()
    if (prev === undefined) delete process.env.SHELL; else process.env.SHELL = prev
    resetCliCache(); setCliProvider(async () => ({ enabled: false, state: 'not_installed' }))
    r.cleanup(); cleanup(); resetStatus()
  }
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

test('an older Claude Code: the pickers offer the newer built-in models, and the default still steps back to the newest Opus it names', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const r = rig({ turns: [], models: [row('opus', 'claude-opus-5-5'), row('sonnet', 'claude-sonnet-5-5')] } as never)
  try {
    forgetPlanModels()
    setPlanConfig(ctx, { enabled: true })
    const models = (await planModels(ctx, FAKE)).ids
    setCliProvider(async () => ({ enabled: true, state: 'signed_in', models }))
    const p = await providerInfo(ctx, 'claude-cli')
    assert.deepEqual(p.models.filter((m) => m.group === 'latest').map((m) => m.label), ['Claude Opus 5.6', 'Claude Sonnet 5.6', 'Claude Fable 5.2', 'Claude Haiku 5.5'])
    assert.deepEqual(p.models.filter((m) => m.group === 'older').map((m) => m.label), ['Claude Opus 5.5', 'Claude Sonnet 5.5'])
    setRoutes(ctx, [p])
    assert.equal(routeModel(ctx), 'claude-cli:claude-opus-5-5', 'it runs Opus 5.6 with 200k of context and 32k of output, so only a pick does that')
    // Settings says which model that is, for as long as it is so.
    assert.equal((await planModels(ctx, FAKE)).list.defaultRuns, 'Claude Opus 5.5')
    for (const [value, why] of [['claude-opus-5-6', 'updated: it names the default'], ['claude-opus-5-7', 'ahead of the default'], ['claude-sonnet-5-5', 'it names no Opus']] as const) {
      fs.writeFileSync(path.join(r.dir, 'script.json'), JSON.stringify({ turns: [], models: [row(value, value)] }))
      assert.deepEqual([(await planModels(ctx, FAKE, true)).list.defaultRuns, routeModel(ctx)], [undefined, undefined], why)
    }
  } finally { setRoutes(ctx, undefined); setCliProvider(async () => ({ enabled: false, state: 'not_installed' })); forgetPlanModels(); r.cleanup(); cleanup() }
})
