import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { closeStaleRuns, listRuns, putRun, RUNS_KEEP } from './runs.js'

test('run log keeps the last 50, newest first, and replaces a run by id', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    const main = ctx.agents.ensureMain().id
    for (let i = 0; i < RUNS_KEEP + 5; i++) putRun(ctx, 'r1', main, { id: `x${i}`, startedAt: i, status: 'ok' })
    putRun(ctx, 'r1', main, { id: 'x54', startedAt: 54, status: 'failed', summary: 'boom' })
    const runs = listRuns(ctx, 'r1')
    assert.equal(runs.length, RUNS_KEEP)
    assert.equal(runs[0]!.id, 'x54')
    assert.equal(runs[0]!.status, 'failed')
    assert.equal(runs.at(-1)!.id, 'x5')
    assert.deepEqual(listRuns(ctx, 'none'), [])
  } finally { cleanup() }
})

test('a run left "running" by a dead server is closed at boot', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    putRun(ctx, 'r1', ctx.agents.ensureMain().id, { id: 'a', startedAt: 1, status: 'running' })
    closeStaleRuns(ctx)
    assert.equal(listRuns(ctx, 'r1')[0]!.status, 'failed')
  } finally { cleanup() }
})

test('a cron routine cut off by quit puts a Run again card in its chat', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Digest', prompt: 'Go', trigger: { kind: 'cron', cron: '0 9 * * *' } } as never)
    putRun(ctx, r.id, main, { id: 'a', startedAt: 1, status: 'running' })
    closeStaleRuns(ctx)
    const sid = ctx.agents.get(main)!.currentSessionId
    assert.ok(ctx.tx.page(main, undefined, 100, sid).some((e) => JSON.stringify(e).includes('Digest did not run: the app closed while it ran')))
  } finally { cleanup() }
})

test('Run now on a reminder records an ok run linked to the chat entry; deleting the routine drops the log', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    ctx.triggers.notifier = { push: async () => 'sent' }
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Stretch', prompt: 'Reminder', reminder: 'Stand up.', trigger: { kind: 'cron', cron: '0 9 * * *' } } as never)
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    const [run] = listRuns(ctx, r.id)
    assert.equal(run!.status, 'ok')
    assert.equal(run!.summary, 'Reminder sent')
    assert.ok(ctx.tx.get(run!.entryId!), 'entryId points at a real transcript entry')
    ctx.scheduler.remove(r.id)
    assert.deepEqual(listRuns(ctx, r.id), [])
  } finally { cleanup() }
})

test('an isolated run records ok + the report entry; a failure records failed with the error', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    ctx.triggers.notifier = { push: async () => 'sent' }
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Check mail', prompt: 'check', trigger: { kind: 'webhook' } } as never)
    ctx.loop.runIsolated = (async () => '') as never
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.equal(listRuns(ctx, r.id)[0]!.status, 'ok')
    assert.equal(listRuns(ctx, r.id)[0]!.summary, 'Ran, nothing to report')
    ctx.loop.runIsolated = (async () => { throw new Error('bad things') }) as never
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    const runs = listRuns(ctx, r.id)
    assert.equal(runs.length, 2)
    assert.equal(runs[0]!.status, 'failed')
    assert.match(runs[0]!.summary!, /bad things/)
    assert.ok(runs[0]!.endedAt)
  } finally { cleanup() }
})
