import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { listRuns } from './runs.js'

test('a gate script lets a timed run go only on exit 0 and only with the Settings switch on; Run now skips it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    ctx.triggers.notifier = { push: async () => 'sent' }
    const main = ctx.agents.ensureMain().id
    const mk = (gate: string) => ctx.scheduler.create(main, { name: 'g', prompt: 'Reminder', reminder: 'Hi.', gate, trigger: { kind: 'cron', cron: '0 9 * * *' } } as never)
    const pass = mk('exit 0'), fail = mk('exit 1')
    await ctx.triggers.fireRoutine(pass.id)
    assert.equal(listRuns(ctx, pass.id)[0]!.summary, 'Skipped: gate scripts are off in Settings')
    ctx.settings.put({ routineGateScripts: true }, 'owner')
    await ctx.triggers.fireRoutine(pass.id)
    assert.equal(listRuns(ctx, pass.id)[0]!.summary, 'Reminder sent')
    await ctx.triggers.fireRoutine(fail.id)
    assert.equal(listRuns(ctx, fail.id)[0]!.summary, 'Skipped: the gate script did not pass')
    await ctx.triggers.fireRoutine(fail.id, undefined, { manual: true })
    assert.equal(listRuns(ctx, fail.id)[0]!.summary, 'Reminder sent')
  } finally { cleanup() }
})
