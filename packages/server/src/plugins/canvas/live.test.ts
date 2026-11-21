import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { canvases } from './tools.js'
import { clearRefresh, decorate, linkOf, refreshPrompt, setPinned, setRefresh } from './live.js'
import { deleteCanvas } from './tools.js'
import { mergeLibrary } from '../../library.js'

const setup = () => {
  const m = makeCtx(new FakeClaude([]))
  const agent = m.ctx.agents.ensureMain()
  const cv = canvases(m.ctx).put({ id: 'c1', agentId: agent.id, title: 'Stocks', version: 1, html: 'x', createdAt: 1, updatedAt: 1 })
  return { m, ctx: m.ctx, agent, cv }
}

test('keep updated: link makes a cron routine that targets the canvas, with a next run', () => {
  const { m, ctx, cv } = setup()
  try {
    const l = setRefresh(ctx, cv.id, '0 8 * * *')
    const r = ctx.scheduler.get(l.routineId)!
    assert.equal(r.trigger.kind === 'cron' && r.trigger.cron, '0 8 * * *')
    assert.ok(r.prompt.includes(cv.id) && r.prompt === refreshPrompt(cv.id))
    assert.ok(r.nextRunAt! > Date.now(), 'next run computed from the schedule')
    assert.deepEqual(decorate(ctx, cv).refresh, { routineId: r.id })
    // again: same routine, new schedule
    assert.equal(setRefresh(ctx, cv.id, '0 9 * * 1-5').routineId, r.id)
    assert.equal((ctx.scheduler.get(r.id)!.trigger as { cron: string }).cron, '0 9 * * 1-5')
    assert.equal(ctx.scheduler.list(cv.agentId).filter((x) => x.prompt.includes(cv.id)).length, 1)
  } finally { m.cleanup() }
})

test('keep updated: a too-frequent schedule is refused and leaves no link', () => {
  const { m, ctx, cv } = setup()
  try {
    assert.throws(() => setRefresh(ctx, cv.id, '* * * * *'))
    assert.equal(linkOf(ctx, cv.id), undefined)
  } finally { m.cleanup() }
})

test('cleanup: clearing, deleting the routine, and deleting the canvas each remove the link', () => {
  const { m, ctx, cv } = setup()
  try {
    let l = setRefresh(ctx, cv.id, '0 8 * * *')
    clearRefresh(ctx, cv.id)
    assert.equal(linkOf(ctx, cv.id), undefined)
    assert.equal(ctx.scheduler.get(l.routineId), undefined, 'clearing removes the routine')

    l = setRefresh(ctx, cv.id, '0 8 * * *')
    ctx.scheduler.remove(l.routineId) // onRoutineRemove hook
    assert.equal(ctx.store('canvas_links').get(cv.id), undefined, 'deleting the routine drops the link row')

    l = setRefresh(ctx, cv.id, '0 8 * * *')
    deleteCanvas(ctx, cv.id)
    assert.equal(ctx.store('canvas_links').get(cv.id), undefined)
    assert.equal(ctx.scheduler.get(l.routineId), undefined, 'deleting the canvas removes the routine')
  } finally { m.cleanup() }
})

test('pin: persists without a new version, survives an edit, sorts first in the Bot Library', () => {
  const { m, ctx, agent, cv } = setup()
  try {
    canvases(ctx).put({ id: 'c2', agentId: agent.id, title: 'Newer', version: 1, html: 'y', createdAt: 2, updatedAt: 99 })
    assert.equal(setPinned(ctx, cv.id, true).version, 1)
    assert.equal(canvases(ctx).get(cv.id)!.pinned, true)
    const ids = () => mergeLibrary(ctx, { agentId: agent.id }).items.map((i) => i.id)
    assert.deepEqual(ids(), ['c1', 'c2'])
    assert.equal(mergeLibrary(ctx, { agentId: agent.id }).items[0]!.pinned, true)
    setPinned(ctx, cv.id, false)
    assert.equal('pinned' in canvases(ctx).get(cv.id)!, false)
    assert.deepEqual(ids(), ['c2', 'c1'])
  } finally { m.cleanup() }
})
