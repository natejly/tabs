import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { jobTools } from './jobs.js'

const [status, stop] = jobTools

function setup() {
  const m = makeCtx(new FakeClaude([]))
  const main = m.ctx.agents.ensureMain()
  const guest = m.ctx.agents.create({ name: 'Guest' })
  const t = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const turn = (): TurnState => ({ tainted: false, sources: new Set<string>() }) as unknown as TurnState
  // `as` = the calling Bot; `thread` = whose thread it is (a crew id, or the host's id for a guest).
  const as = (agent = main, thread = t.tAgentId) => ({ ctx: m.ctx, t: { ...t, agent, tAgentId: thread }, signal: new AbortController().signal, turn: turn() }) as unknown as ToolCtx
  const boxJob = (agentId: string, thread: string, title = 'sleep 99', sources?: string[]) =>
    m.ctx.tasks.start(thread, 'shell', title, undefined, { where: 'box', boxAgentId: agentId, homeAgentId: agentId, ...(sources ? { sources } : {}) }).task
  return { ...m, main, guest, t, as, boxJob }
}

test('job_status lists and reads a box job, taints the turn from its sources; job_stop stops it and points other kinds to their own tool', async () => {
  const s = setup(), c = s.as()
  assert.deepEqual([status!.readOnly, status!.parentOnly, stop!.readOnly, stop!.surface], [true, true, undefined, 'box_shell'])
  assert.equal(await status!.run({}, c), 'No background jobs.')
  const sh = s.boxJob(s.main.id, s.t.tAgentId, 'sleep 99', ['web'])
  const old = s.ctx.tasks.start(s.t.tAgentId, 'subagent', 'research', 'w1', { homeAgentId: s.main.id }).task
  await new Promise((r) => setTimeout(r, 5))
  const next = s.ctx.tasks.start(s.t.tAgentId, 'subagent', 'research 2', 'w1', { homeAgentId: s.main.id }).task
  s.ctx.tasks.finish(old.id, 'done', 'SECRET worker result', false)
  const tmux = s.ctx.tasks.start(s.t.tAgentId, 'cli', 'Terminal x', undefined, { handle: 'tmux:x', homeAgentId: s.main.id, logPath: '/tmp/bh-tmux-x.log' }).task
  assert.match(await status!.run({}, c), new RegExp(`${sh.id} \\| shell \\| sleep 99 \\| running`))
  const read = await status!.run({ id: sh.id }, c)
  assert.match(read, /sleep 99/)
  assert.deepEqual([c.turn.tainted, [...c.turn.sources]], [true, ['web']])
  const worker = await status!.run({ id: 'w1' }, s.as())
  assert.ok(worker.includes('research 2') && !worker.includes('SECRET') && /task \{worker: "w1"\}/.test(worker))
  const term = await status!.run({ id: tmux.id }, s.as())
  assert.match(term, /host_session_read/)
  await assert.rejects(stop!.run({ id: next.id }, c), /task \{stop: true, worker\}/)
  assert.equal(await stop!.run({ id: sh.id }, c), `Stopped job ${sh.id}.`)
  assert.equal(s.ctx.tasks.get(sh.id)!.status, 'cancelled')
  assert.match(await stop!.run({ id: sh.id }, c), /already cancelled/)
  s.cleanup()
})

test('job tools: a guest Bot in the host chat and a crew member cannot list, read or stop another Bot\'s job', async () => {
  const s = setup()
  const job = s.boxJob(s.main.id, s.t.tAgentId)
  const theirs = s.boxJob(s.guest.id, s.t.tAgentId, 'guest job') // same thread, other Bot
  for (const c of [s.as(s.guest, s.t.tAgentId), s.as(s.guest, 'crew-1')]) {
    const list = await status!.run({}, c)
    assert.ok(list.includes(theirs.id) && !list.includes(job.id))
    await assert.rejects(status!.run({ id: job.id }, c), /no job/)
    await assert.rejects(stop!.run({ id: job.id }, c), /no job/)
  }
  const mainList = await status!.run({}, s.as(s.main, 'crew-1'))
  assert.ok(mainList.includes(job.id) && !mainList.includes(theirs.id))
  assert.equal(s.ctx.tasks.get(job.id)!.status, 'running')
  s.cleanup()
})
