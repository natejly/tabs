import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx } from '../../tools/types.js'
import { jobTools } from './jobs.js'

const [status, stop] = jobTools

test('job_status lists and reads this Bot\'s jobs; job_stop stops a shell job and points workers and sessions to their own tool', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const main = ctx.agents.ensureMain()
  const t = targetOf(ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const c = { ctx, t, signal: new AbortController().signal } as unknown as ToolCtx
  assert.deepEqual([status!.readOnly, status!.parentOnly, stop!.readOnly, stop!.surface], [true, true, undefined, 'box_shell'])
  assert.equal(await status!.run({}, c), 'No background jobs.')
  const sh = ctx.tasks.start(t.tAgentId, 'shell', 'sleep 99')
  fs.writeFileSync(sh.task.logPath!, Array.from({ length: 100 }, (_, n) => `row ${n + 1}`).join('\n'))
  const sub = ctx.tasks.start(t.tAgentId, 'subagent', 'research')
  const other = ctx.tasks.start('someone-else', 'shell', 'not mine')
  const list = await status!.run({}, c)
  assert.match(list, new RegExp(`${sh.task.id} \\| shell \\| sleep 99 \\| running`))
  assert.ok(!list.includes(other.task.id))
  const read = await status!.run({ id: sh.task.id }, c)
  assert.ok(read.includes('row 100') && read.includes('row 41') && !read.includes('row 40\n'))
  await assert.rejects(status!.run({ id: other.task.id }, c), /no job/)
  await assert.rejects(stop!.run({ id: sub.task.id }, c), /task \{stop: true, worker\}/)
  await assert.rejects(stop!.run({ id: other.task.id }, c), /no job/)
  assert.equal(await stop!.run({ id: sh.task.id }, c), `Stopped job ${sh.task.id}.`)
  assert.equal(ctx.tasks.get(sh.task.id)!.status, 'cancelled')
  assert.match(await stop!.run({ id: sh.task.id }, c), /already cancelled/)
  assert.match(await status!.run({}, c), /cancelled .*exit/)
  cleanup()
})
