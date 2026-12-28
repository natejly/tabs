import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { ownerEnv } from './claudemodel.js'
import { defaultRow, sessionDefault } from './defaultmodel.js'
import { writeLaunch } from './enginelaunch.js'
import { Gate, done, init, installFake, newRec, say, setup, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { switchModel } from './modelswitch.js'
import { liveQuery, startSession, stop } from './runner.js'
import { config, saveConfig, sessions, type Rec } from './store.js'

function t(name: string, scripts: Step[][], fn: (x: { ctx: Ctx; fakes: ReturnType<typeof installFake>['fakes']; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root, {}, true)
    const fake = installFake(scripts)
    const origLevel = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({ ctx, fakes: fake.fakes, start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', ...over }); await startSession(ctx, r); return r.id }, get: (id) => sessions(ctx).get(id)! })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      mem.level = origLevel
      cleanup()
    }
  })
}

t('Claude: a live session takes the new model through Query.setModel and the effort through applyFlagSettings, now', [[init(), say('hi'), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  assert.ok(liveQuery(x.ctx, id))
  const r = await switchModel(x.ctx, x.get(id), { model: 'claude-opus-4-5', effort: 'high' })
  assert.deepEqual(r, { applied: 'now', model: 'claude-opus-4-5', effort: 'high' })
  assert.deepEqual(x.fakes[0]!.models, ['claude-opus-4-5'])
  assert.deepEqual(x.fakes[0]!.flags, [{ effortLevel: 'high' }])
  assert.equal(x.get(id).model, 'claude-opus-4-5') // a later resume starts on it too
  assert.equal(x.get(id).effort, 'high')
})

t('Claude: effort alone does not call setModel; a session that is not running takes the choice on its next start', [[init(), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  await switchModel(x.ctx, x.get(id), { effort: 'low' })
  assert.deepEqual(x.fakes[0]!.models, [])
  await stop(x.ctx, id)
  assert.equal(liveQuery(x.ctx, id), undefined)
  const r = await switchModel(x.ctx, x.get(id), { model: 'claude-haiku-4-5' })
  assert.equal(r.applied, 'next-turn')
  assert.equal(x.get(id).model, 'claude-haiku-4-5')
})

/** The owner's own Claude Code settings, in a throwaway folder. */
async function withSettings(settings: object | undefined, fn: () => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-switch-')), was = { dir: process.env.CLAUDE_CONFIG_DIR, model: process.env.ANTHROPIC_MODEL, fake: ownerEnv.fake }
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings))
  process.env.CLAUDE_CONFIG_DIR = dir; delete process.env.ANTHROPIC_MODEL; ownerEnv.fake = false
  try { await fn() } finally {
    ownerEnv.fake = was.fake
    for (const [k, v] of [['CLAUDE_CONFIG_DIR', was.dir], ['ANTHROPIC_MODEL', was.model]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

t('Claude: picking Default runs the owner\'s default, not Claude Code\'s own', [[init(), done(), { wait: new Gate().promise }]], async (x) => withSettings(undefined, async () => {
  saveConfig(x.ctx, { ...config(x.ctx), model: 'sonnet' })
  const id = await x.start({ model: 'haiku' })
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  assert.deepEqual(await switchModel(x.ctx, x.get(id), { model: 'default' }), { applied: 'now', model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['sonnet'])
  x.ctx.agents.update(x.get(id).agentId, { codingModel: 'fable' }) // the Bot's before the Coding settings', as at a start
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['sonnet', 'fable'])
  x.ctx.agents.update(x.get(id).agentId, { codingModel: '' }); saveConfig(x.ctx, { ...config(x.ctx), model: undefined })
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['sonnet', 'fable', undefined]) // nobody set one: Claude Code's own
}))

for (const [how, settings, runs] of [['the owner\'s Claude Code settings name one', { model: 'sonnet' }, 'sonnet'], ['nobody set one', undefined, 'default']] as const) t(`Claude: a pick of Default outlives the process, when ${how}`, [[init(), done(), { wait: new Gate().promise }], [init(), done()]], async (x) => withSettings(settings, async () => {
  const id = await x.start({ model: 'haiku' })
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  await stop(x.ctx, id)
  await startSession(x.ctx, x.get(id), 'go on')
  assert.equal(x.fakes[1]!.options.resume, 'sdk-1')
  assert.equal(x.fakes[1]!.options.model, runs) // none at all would resume on the model the chat last ran on
}))

t('Claude: a launch variable only a start can read is what a pick of Default runs', [[init(), done(), { wait: new Gate().promise }]], async (x) => withSettings({ model: 'opus' }, async () => {
  writeLaunch(x.ctx, 'claude-code', 'default', { env: [{ key: 'ANTHROPIC_MODEL', value: 'haiku', sensitive: true }] })
  const id = await x.start({ model: 'sonnet' })
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  const row = () => defaultRow(x.ctx, x.get(id), [{ id: 'default', label: 'Default', resolved: 'claude-opus-5-6' }])
  assert.deepEqual(row(), [{ id: 'default', label: 'Default' }]) // its row names none
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['haiku'])
}))

t('Claude: a fallback that is the model itself is left out, so the session still starts; a --model in the launch arguments does not undo a pick', [[init(), done(), { wait: new Gate().promise }], [init(), done()]], async (x) => withSettings({ model: 'sonnet' }, async () => {
  writeLaunch(x.ctx, 'claude-code', 'default', { args: ['--model', 'haiku'] })
  const id = await x.start({ cc: { fallbackModel: 'haiku' } })
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  assert.deepEqual([x.fakes[0]!.options.model, x.fakes[0]!.options.extraArgs!.model], [undefined, 'haiku'])
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['haiku'])
  await stop(x.ctx, id)
  await startSession(x.ctx, x.get(id), 'go on')
  assert.deepEqual([x.fakes[1]!.options.model, x.fakes[1]!.options.fallbackModel, x.fakes[1]!.options.extraArgs!.model], ['haiku', undefined, 'haiku'])
}))

t('Default is read where the session reads its settings: its launch folder, its own file, the sources it loads', [], async (x) => withSettings({ model: 'opus' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-from-')), put = (at: string, j: object) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, JSON.stringify(j)) }
  try {
    const s = (over: Partial<Rec> = {}) => sessionDefault(x.ctx, newRec(x.ctx.agents.ensureMain().id, path.join(dir, 'wt'), { origin: 'user', ...over }))
    put(path.join(dir, 'app', '.claude', 'settings.json'), { model: 'haiku' }); put(path.join(dir, 'own.json'), { model: 'sonnet' })
    assert.equal(s(), 'opus')
    assert.equal(s({ launchCwd: path.join(dir, 'app') }), 'haiku')
    assert.equal(s({ cc: { settings: path.join(dir, 'own.json') } }), 'sonnet')
    assert.equal(s({ cc: { settingSources: ['project'] } }), undefined)
    assert.equal(s({ cc: { env: { ANTHROPIC_MODEL: 'fable' } } }), 'fable')
    assert.equal(s({ tainted: true }), undefined) // it does not load the user's own settings
    assert.equal(s({ cc: { restricted: true } }), undefined)
    x.ctx.settings.put({ plugins: { 'claude-code': { globalSetup: true } } }, 'owner'); assert.deepEqual([s({ tainted: true }), s({ origin: 'agent' })], [undefined, 'opus']) // the switch is for Bots' sessions
    const caps = { from: 'session', at: 0, agents: [{ name: 'rev', model: 'haiku' }, { name: 'any', model: 'inherit' }] } as Rec['caps']
    assert.deepEqual([s({ cc: { agent: 'rev' }, caps }), s({ cc: { agent: 'any' }, caps })], ['haiku', 'opus'])
    writeLaunch(x.ctx, 'claude-code', 'default', { args: ['--model', 'fable'] }); assert.equal(s({ cc: { agent: 'rev' }, caps }), 'fable')
    assert.equal(s({ remote: { machineId: 'm2' } as never, awayModel: 'claude-haiku-5-5' }), 'claude-haiku-5-5')
    assert.equal(s({ remote: { machineId: 'm2' } as never }), undefined)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}))

t('an empty request is refused', [], async (x) => {
  await assert.rejects(() => switchModel(x.ctx, newRec('a', '/'), {}), /Pick a model or an effort/)
})
