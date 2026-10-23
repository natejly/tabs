import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from './testutil.js'
import { claimGrounded, pidAlive } from './jobs.js'
import { PRODUCT_PROMPT } from './prompt.js'

test('a progress claim needs a confirming status, log line, or commit', () => {
  const bare = { status: 'running' as const, log: '', commits: [] as string[] }
  assert.equal(claimGrounded('waiting for the chat interface to finish loading', bare).ok, false)
  assert.equal(claimGrounded('edited `src/a.ts`', bare).ok, false)
  assert.equal(claimGrounded('typecheck passed', bare).ok, false)
  const confirmed = { status: 'done', log: 'edited src/a.ts\ntypecheck passed', commits: ['abc123 src/a.ts'] }
  assert.equal(claimGrounded('edited `src/a.ts` and typecheck passed', confirmed).ok, true)
  assert.deepEqual(claimGrounded('finished, edited `src/missing.ts`', confirmed).missing, ['src/missing.ts'])
  assert.match(PRODUCT_PROMPT, /log, or a commit confirms it/)
  assert.match(PRODUCT_PROMPT, /Never say a run is loading/)
})

test('the supervisor records a pid, survives a restart, and stalls when the log stops growing', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const woken: string[] = []
  ctx.loop.sendPrompt = (req) => { woken.push(req.text); return Promise.resolve({ dispatched: true, mode: 'started' }) }
  try {
    const agentId = ctx.agents.ensureMain().id
    assert.equal(pidAlive(process.pid), true)
    const live = ctx.jobs.open({ agentId, sessionId: 's', kind: 'shell', title: 'live', wake: false })
    ctx.jobs.attach(live.id, { pid: process.pid })
    const dead = ctx.jobs.open({ agentId, sessionId: 's', kind: 'build', title: 'dead', wake: false })
    ctx.jobs.attach(dead.id, { pid: 2_100_000_000 })
    ctx.jobs.recover()
    assert.equal(ctx.jobs.list().find((j) => j.id === live.id)!.status, 'running')
    assert.equal(ctx.jobs.list().find((j) => j.id === dead.id)!.status, 'failed')
    assert.equal(ctx.jobs.list().find((j) => j.id === dead.id)!.exitCode, null)

    const stall = ctx.jobs.open({ agentId, sessionId: 's', kind: 'cursor', title: 'stuck', wake: true })
    ctx.jobs.append(stall.id, 'started')
    ctx.jobs.tick(Date.now() + 11 * 60_000)
    const row = ctx.jobs.list().find((j) => j.id === stall.id)!
    assert.equal(row.status, 'stalled')
    assert.match(woken.at(-1) ?? '', /status: stalled/)
    assert.match(woken.at(-1) ?? '', /started/)
    assert.match(woken.at(-1) ?? '', /commits: none/)
  } finally {
    ctx.jobs.stopTimer()
    cleanup()
  }
})
