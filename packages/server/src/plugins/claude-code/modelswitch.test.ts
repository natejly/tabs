import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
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

t('Claude: picking Default runs the owner\'s default, not Claude Code\'s own, and leaves the session without a model of its own', [[init(), done(), { wait: new Gate().promise }], [init(), done(), { wait: new Gate().promise }]], async (x) => {
  saveConfig(x.ctx, { ...config(x.ctx), model: 'sonnet' })
  const id = await x.start({ model: 'haiku' })
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  assert.deepEqual(await switchModel(x.ctx, x.get(id), { model: 'default' }), { applied: 'now', model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['sonnet'])
  assert.equal(x.get(id).model, undefined)
  x.ctx.agents.update(x.get(id).agentId, { codingModel: 'fable' }) // the Bot's before the Coding settings', as at a start
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['sonnet', 'fable'])
  x.ctx.agents.update(x.get(id).agentId, { codingModel: '' }); saveConfig(x.ctx, { ...config(x.ctx), model: undefined })
  await switchModel(x.ctx, x.get(id), { model: 'default' })
  assert.deepEqual(x.fakes[0]!.models, ['sonnet', 'fable', undefined]) // nobody set one: Claude Code's own
})

t('Claude: a session saved with the word "default" starts on the owner\'s default', [[init(), done()]], async (x) => {
  saveConfig(x.ctx, { ...config(x.ctx), model: 'sonnet' })
  await x.start({ model: 'default' })
  assert.equal(x.fakes[0]!.options.model, 'sonnet')
})

t('an empty request is refused', [], async (x) => {
  await assert.rejects(() => switchModel(x.ctx, newRec('a', '/'), {}), /Pick a model or an effort/)
})
