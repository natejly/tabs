import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { switchModel } from './modelswitch.js'
import { liveQuery, startSession, stop } from './runner.js'
import { sessions, type Rec } from './store.js'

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

t('an engine that cannot switch says so and changes nothing; an empty request is refused', [], async (x) => {
  const rec = newRec('a', '/', { engine: 'opencode', model: 'm1' })
  await assert.rejects(() => switchModel(x.ctx, rec, { model: 'm2' }), /cannot switch its model mid-session/)
  assert.equal(rec.model, 'm1')
  await assert.rejects(() => switchModel(x.ctx, newRec('a', '/'), {}), /Pick a model or an effort/)
})
