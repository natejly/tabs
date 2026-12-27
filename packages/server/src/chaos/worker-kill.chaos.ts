import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import type { SendPromptResponse } from '@boathouse/protocol'
import { pidAlive } from '../jobs.js'
import { assistant, Gate, init, installFake, newRec, setup, type Step } from '../plugins/claude-code/fakesdk.js'
import { mem } from '../plugins/claude-code/memory.js'
import { MAX_RESTARTS } from '../plugins/claude-code/recover.js'
import { env as runnerEnv, liveRec, recoverSessions, resume, startSession, stop, timing } from '../plugins/claude-code/runner.js'
import { env as clock, events, sessions, type Rec } from '../plugins/claude-code/store.js'
import { spawnNodePty } from '../plugins/claude-code/term.js'
import { FakeClaude, makeCtx, waitFor } from '../testutil.js'

/** A temp ctx with a scripted SDK; `script` runs the stand-in for the real `claude` binary (never the real one). */
async function withCtx(scripts: Step[][], cfg: Parameters<typeof setup>[2], fn: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; root: string; agentId: string; reports: { id: string; what: string }[]; get(id: string): Rec }) => Promise<void>) {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root, cfg)
  const fake = installFake(scripts)
  const origLevel = mem.level, origNow = clock.now, origSpawn = runnerEnv.spawnPty, origPoll = timing.pollMs
  mem.level = () => 50
  timing.pollMs = 10
  const agentId = ctx.agents.ensureMain().id
  try { await fn({ ctx, root, agentId, reports: fake.reports, get: (id) => sessions(ctx).get(id)! }) } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = origLevel; clock.now = origNow; runnerEnv.spawnPty = origSpawn; timing.pollMs = origPoll
    cleanup()
  }
}

/** Wire the runner's pty seam to a real node-pty child running `sh -c script` instead of claude. */
function standIn(script: string, pids: number[]): void {
  runnerEnv.spawnPty = ((_cmd: string, _args: string[], cwd: string) => {
    const p = spawnNodePty('sh', ['-c', script], cwd)
    if (p?.pid) pids.push(p.pid)
    return p
  }) as typeof runnerEnv.spawnPty
}
const gone = async (pid: number) => { await waitFor(() => !pidAlive(pid), 3000) }

test('interactive: SIGKILL of the claude process fails the session visibly, then Resume works', async () => {
  await withCtx([], { auth: 'cli', interactive: true }, async (x) => {
    const pids: number[] = []
    standIn('echo standin-started; exec sleep 60', pids)
    const r = newRec(x.agentId, x.root)
    await startSession(x.ctx, r)
    const pid = pids[0]!
    assert.ok(pid && pidAlive(pid), 'stand-in child is running')
    assert.equal(x.get(r.id).live, true)
    await waitFor(() => events(x.ctx, r.id, 0, 100).length > 0)
    process.kill(pid, 'SIGKILL')
    await waitFor(() => x.get(r.id).state === 'failed', 5000)
    const s = x.get(r.id)
    assert.equal(s.live, false)
    assert.match(s.error ?? '', /claude was killed/)
    assert.match(s.notice?.text ?? '', /^Failed: claude was killed/, 'the session says so')
    assert.equal(liveRec(x.ctx, r.id), undefined, 'no live record left')
    await gone(pid)
    assert.match(x.reports.at(-1)!.what, /^failed: claude was killed/, 'the Bot is told')

    // Not wedged: Resume spawns a fresh process.
    standIn('echo standin-resumed; exec sleep 60', pids)
    await resume(x.ctx, r.id)
    await waitFor(() => x.get(r.id).live === true && x.get(r.id).state !== 'failed', 5000)
    assert.equal(pids.length, 2)
    assert.notEqual(pids[1], pid)
    await stop(x.ctx, r.id)
    await gone(pids[1]!)
    assert.equal(x.get(r.id).state, 'stopped')
  })
})

test('headless SDK: the subprocess dying mid-stream is restarted; one that keeps dying fails the session, and so does a stream that just ends; Resume works', async () => {
  const gate = new Gate()
  const killed: Step = { throw: new Error('Claude Code process terminated by signal SIGKILL') }
  const scripts: Step[][] = [
    [init(), assistant({ type: 'text', text: 'working on it' }), { wait: gate.promise }, killed],
    ...Array.from({ length: MAX_RESTARTS }, (): Step[] => [init(), killed]),
    ...Array.from({ length: 1 + MAX_RESTARTS }, (): Step[] => [init(), { end: true }]),
    [init(), { wait: new Gate().promise }],
  ]
  await withCtx(scripts, {}, async (x) => {
    const a = newRec(x.agentId, x.root)
    await startSession(x.ctx, a)
    await waitFor(() => x.get(a.id).state === 'running')
    gate.open() // the subprocess is killed now
    await waitFor(() => x.get(a.id).state === 'failed')
    assert.equal(x.get(a.id).live, false)
    assert.match(x.get(a.id).error ?? '', /SIGKILL/)
    assert.equal(x.ctx.audit.list({ kinds: ['claude_code_restart'], limit: 100 }).length, MAX_RESTARTS, 'tried again before giving up')
    assert.match(x.get(a.id).notice?.text ?? '', /^Crashed 3 times in 5 minutes/, 'the session says so')
    assert.match(x.reports.at(-1)!.what, /^failed:/)

    const b = newRec(x.agentId, x.root)
    await startSession(x.ctx, b) // stream just ends (process vanished with no error)
    await waitFor(() => x.get(b.id).state === 'failed')
    assert.match(x.get(b.id).error ?? '', /ended unexpectedly/)

    await resume(x.ctx, a.id, 'carry on', undefined, undefined, { from: 'owner' })
    await waitFor(() => x.get(a.id).live === true && x.get(a.id).state === 'running')
    await stop(x.ctx, a.id)
    assert.equal(x.get(a.id).state, 'stopped')
  })
})

test('server restart while sessions run: recovery marks them idle/not live and logs why', async () => {
  await withCtx([], {}, async (x) => {
    // What the DB holds after the server is SIGKILLed mid-run.
    const run = newRec(x.agentId, x.root, { state: 'running', live: true, step: 'Running ls' })
    const wait = newRec(x.agentId, x.root, { state: 'waiting', live: true })
    const done = newRec(x.agentId, x.root, { state: 'failed', live: false })
    for (const r of [run, wait, done]) sessions(x.ctx).put(r)
    recoverSessions(x.ctx)
    for (const r of [run, wait]) {
      const s = x.get(r.id)
      assert.deepEqual([s.state, s.live, s.step], ['idle', false, undefined])
      const logged = x.ctx.audit.list({ kinds: ['claude_code_status'], limit: 100 }).map((a) => JSON.stringify(a)).filter((a) => a.includes(r.id))
      assert.ok(logged.some((a) => a.includes('Server restarted; Resume continues it')), 'the log says what happened')
    }
    assert.equal(x.get(done.id).state, 'failed', 'finished sessions are untouched')
    assert.equal(events(x.ctx, done.id, 0, 100).length, 0)
    // And the recovered session can be resumed.
    standIn('exec sleep 60', [])
    await resume(x.ctx, run.id)
    await waitFor(() => x.get(run.id).live === true)
  })
})

test('background job: a SIGKILLed process ends failed with a clear result, never stuck running', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const wakes: string[] = []
  ctx.loop.sendPrompt = async (req) => { wakes.push(req.text); return { dispatched: true, mode: 'queued' } as SendPromptResponse }
  const agent = ctx.agents.ensureMain().id
  const owned = spawn('sh', ['-c', 'sleep 60'], { stdio: 'ignore' })
  const orphan = spawn('sh', ['-c', 'sleep 60'], { stdio: 'ignore', detached: true })
  try {
    // (a) a child we own and watch: the exit event carries the signal.
    const a = ctx.tasks.start(agent, 'shell', 'owned', undefined, { watchPid: false }).task
    ctx.tasks.watch(a.id, owned)
    // (b) a pid we only probe (survived a restart): killed with no exit file written.
    const b = ctx.tasks.start(agent, 'shell', 'probed', undefined, { pid: orphan.pid, watchPid: true, where: 'host' }).task
    owned.kill('SIGKILL'); orphan.kill('SIGKILL')
    await waitFor(() => ctx.tasks.get(a.id)?.status === 'failed', 3000)
    await waitFor(() => !pidAlive(orphan.pid!), 3000)
    await ctx.tasks.tick()
    for (const id of [a.id, b.id]) {
      const t = ctx.tasks.get(id)!
      assert.equal(t.status, 'failed')
      assert.match(t.result ?? '', /killed/, `clear result for ${t.title}: ${t.result}`)
    }
    assert.equal(wakes.filter((w) => /status: failed/.test(w)).length, 2, 'the Bot is woken once per failure')
    // A job that was running when the server died with no pid to reattach is failed on recovery.
    const c = ctx.tasks.start(agent, 'subagent', 'inproc', undefined, { watchPid: false }).task
    ctx.tasks.recover()
    assert.equal(ctx.tasks.get(c.id)?.status, 'failed')
    assert.match(ctx.tasks.get(c.id)?.result ?? '', /server restarted/)
  } finally {
    for (const p of [owned, orphan]) try { p.kill('SIGKILL') } catch { /* gone */ }
    cleanup()
  }
})
