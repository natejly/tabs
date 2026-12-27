import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import type { BoxState, SendPromptResponse } from '@boathouse/protocol'
import { PRODUCT_PROMPT } from './prompt.js'
import { FakeBox, FakeClaude, makeCtx, text, waitFor } from './testutil.js'
import { taskTools } from './tools/task.js'
import type { ToolCtx } from './tools/types.js'
import { backgroundLaunch, boxProbeScript, boxStopped, boxStopScript, commitsSince, jobContext, jobWake, parseBoxProbe, parsePid, pidAlive, progressGrounded, readTail, shellJobKind } from './jobs.js'

test('readTail reads the end of a file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-tail-'))
  try {
    const f = path.join(dir, 'log')
    fs.writeFileSync(f, `${'a'.repeat(50_000)}END`)
    assert.equal(readTail(f, 10), `${'a'.repeat(7)}END`)
    assert.equal(readTail(path.join(dir, 'missing')), '')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('a progress claim needs an event, a log line, or a commit', () => {
  assert.equal(progressGrounded({}), false)
  assert.equal(progressGrounded({ event: '   ' }), false)
  assert.equal(progressGrounded({ event: 'finished' }), true)
  assert.equal(progressGrounded({ log: 'built ok' }), true)
  assert.equal(progressGrounded({ commit: 'abc123 fix' }), true)
  assert.match(PRODUCT_PROMPT, /Do not claim a job is progressing/)
  assert.match(PRODUCT_PROMPT, /log/)
  assert.match(PRODUCT_PROMPT, /commit/)
  const bare = jobContext([{ id: 'j', kind: 'shell', title: 'build', status: 'running' }])
  assert.match(bare, /no log growth yet/)
  assert.doesNotMatch(bare, /%|almost|succeed/i)
})

test('job wake is only supervisor facts', () => {
  const text = jobWake({ kind: 'shell', title: 'npm test', status: 'failed', exitCode: 2, logTail: 'boom', commits: ['abc123 fix the thing'] })
  assert.match(text, /status: failed/)
  assert.match(text, /exitCode: 2/)
  assert.match(text, /boom/)
  assert.match(text, /abc123 fix the thing/)
  assert.match(jobWake({ kind: 'subagent', title: 'bg', status: 'done', worker: 'w1', result: 'ok' }), /Background subagent task "bg" finished[\s\S]*task \{worker: "w1"\}/)
})

test('failed subagent wake asks for one other approach', () => {
  const text = jobWake({ kind: 'subagent', title: 'bg', status: 'failed', worker: 'w1', result: 'boom' })
  assert.match(text, /one other approach[\s\S]*task \{worker: "w1"\}/)
  assert.doesNotMatch(text, /Reply to the owner/)
})

test('box probe checks the stored pid and never searches by name', () => {
  const cmd = boxProbeScript(4321, '/tmp/bh-0123456789abcdef.log')
  assert.match(cmd, /kill -0 4321/)
  assert.doesNotMatch(cmd, /pgrep|pkill/)
  assert.throws(() => boxProbeScript(4321, '/tmp/other.log'))
  const parsed = parseBoxProbe('ALIVE\nBYTES:12\nCODE:0\nTAIL\nhi\n')
  assert.deepEqual(parsed, { alive: true, bytes: 12, exitCode: 0, tail: 'hi\n' })
  assert.equal(parseBoxProbe('ran: something'), null)
  assert.equal(parseBoxProbe('nope'), null)
})

test('background launch detaches, logs, and prints a pid', () => {
  const id = '0123456789abcdef0123456789abcdef'
  const { cmd, log } = backgroundLaunch(id, 'npm run build')
  assert.equal(log, `/tmp/bh-${id}.log`)
  assert.match(cmd, /setsid bash -lc/)
  assert.match(cmd, /echo \$!/)
  assert.match(cmd, new RegExp(log.replaceAll('/', '\\/')))
  assert.equal(shellJobKind('npm run build'), 'build')
  assert.equal(shellJobKind('cursor agent --print'), 'cli')
  assert.equal(shellJobKind('ls'), 'shell')
  assert.equal(parsePid('nohup: ignoring input\n4242\n'), 4242)
  assert.equal(parsePid('ran: setsid bash'), undefined)
})

test('commitsSince lists commits after the job started', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-job-git-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 't'], { cwd: dir })
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a')
    execFileSync('git', ['add', 'a.txt'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'hello job'], { cwd: dir })
    assert.match(commitsSince(dir, Date.now() - 60_000).join('\n'), /hello job/)
    assert.deepEqual(commitsSince(dir, Date.now() + 60_000), [])
    assert.deepEqual(commitsSince(path.join(dir, 'missing'), 0), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const orphan = (): number => Number(execFileSync('sh', ['-c', 'sleep 120 >/dev/null 2>&1 & echo $!']).toString().trim())

test('supervisor records the newest commit on a coding job', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-job-commit-'))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 't'], { cwd: dir })
    const agent = ctx.agents.ensureMain().id
    const { task } = ctx.tasks.start(agent, 'cli', 'code', undefined, { cwd: dir, where: 'host', watchPid: false })
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a')
    execFileSync('git', ['add', 'a.txt'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'panel commit'], { cwd: dir })
    await ctx.tasks.tick()
    assert.match(ctx.tasks.get(task.id)?.commit ?? '', /panel commit/)
  } finally {
    cleanup()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('supervisor reattaches a live pid, closes a dead one, and wakes once on a stall', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const wakes: string[] = []
  ctx.loop.sendPrompt = async (req) => {
    wakes.push(req.text)
    return { dispatched: true, mode: 'queued' } as SendPromptResponse
  }
  const agent = ctx.agents.ensureMain().id
  const pid = orphan()
  const log = path.join(ctx.cfg.dataRoot, 'jobs', 'manual.log')
  try {
    assert.equal(ctx.settings.get().loop.jobStallMin, 10)
    const { task } = ctx.tasks.start(agent, 'shell', 'sleep', undefined, { pid, watchPid: true, logPath: log, where: 'host' })
    fs.mkdirSync(path.dirname(log), { recursive: true })
    fs.writeFileSync(log, 'started\n')
    assert.equal(pidAlive(pid), true)
    ctx.tasks.recover()
    assert.equal(ctx.tasks.get(task.id)?.status, 'running')
    const t0 = Date.now()
    await ctx.tasks.tick(t0)
    await ctx.tasks.tick(t0 + 11 * 60_000)
    assert.ok(ctx.tasks.get(task.id)?.stalledAt)
    assert.equal(wakes.length, 1)
    assert.match(wakes[0]!, /status: stalled/)
    assert.match(wakes[0]!, /started/)
    await ctx.tasks.tick(t0 + 20 * 60_000)
    assert.equal(wakes.length, 1)
    process.kill(pid, 'SIGKILL')
    const deadline = Date.now() + 2000
    while (pidAlive(pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20))
    fs.writeFileSync(`${log}.exit`, '9')
    await ctx.tasks.tick()
    const done = ctx.tasks.get(task.id)!
    assert.equal(done.status, 'failed')
    assert.equal(done.exitCode, 9)
    assert.match(wakes.at(-1)!, /status: failed/)
    assert.match(wakes.at(-1)!, /exitCode: 9/)
  } finally {
    if (pidAlive(pid)) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
    cleanup()
  }
})

test('recover closes a job idle between turns as done, but a waiting or working one as failed', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = ctx.agents.ensureMain().id
  try {
    const mk = (handle: string, opts?: { idle?: boolean; waiting?: boolean }) => {
      const { task } = ctx.tasks.start(agent, 'cli', handle, undefined, { handle, logPath: path.join(ctx.cfg.dataRoot, 'jobs', `${handle}.log`), where: 'host', watchPid: false })
      fs.mkdirSync(path.join(ctx.cfg.dataRoot, 'jobs'), { recursive: true })
      if (opts) ctx.tasks.touchHandle(handle, 'x', opts)
      return task.id
    }
    const idle = mk('claude-code:a', { idle: true })
    const waiting = mk('claude-code:b', { idle: true, waiting: true })
    const working = mk('claude-code:c')
    ctx.tasks.recover()
    assert.equal(ctx.tasks.get(idle)?.status, 'done')
    assert.match(ctx.tasks.get(idle)?.result ?? '', /between turns/)
    assert.equal(ctx.tasks.get(waiting)?.status, 'failed')
    assert.equal(ctx.tasks.get(waiting)?.result, 'server restarted')
    assert.equal(ctx.tasks.get(working)?.status, 'failed')
    assert.equal(ctx.tasks.get(working)?.result, 'server restarted')
  } finally {
    cleanup()
  }
})

test('an owned child exit is the process event, not a name search', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.loop.sendPrompt = async () => ({ dispatched: true, mode: 'queued' }) as SendPromptResponse
  const agent = ctx.agents.ensureMain().id
  const child = spawn('sh', ['-c', 'sleep 0.3; exit 3'], { stdio: 'ignore' })
  try {
    const { task } = ctx.tasks.start(agent, 'build', 'build', undefined, { watchPid: false })
    ctx.tasks.watch(task.id, child)
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    await new Promise((r) => setImmediate(r))
    const t = ctx.tasks.get(task.id)!
    assert.equal(t.status, 'failed')
    assert.equal(t.exitCode, 3)
    assert.equal(t.pid, child.pid)
  } finally {
    cleanup()
  }
})

test('a SIGKILLed owned child fails with a clear result', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.loop.sendPrompt = async () => ({ dispatched: true, mode: 'queued' }) as SendPromptResponse
  const agent = ctx.agents.ensureMain().id
  const child = spawn('sh', ['-c', 'sleep 30'], { stdio: 'ignore' })
  try {
    const { task } = ctx.tasks.start(agent, 'build', 'build', undefined, { watchPid: false })
    ctx.tasks.watch(task.id, child)
    child.kill('SIGKILL')
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    await new Promise((r) => setImmediate(r))
    const t = ctx.tasks.get(task.id)!
    assert.equal(t.status, 'failed')
    assert.match(t.result ?? '', /killed \(SIGKILL\)/)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    cleanup()
  }
})

test('a failing completion wake records an error and tells the owner', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    ctx.loop.sendPrompt = async () => { throw new Error('wake blew sk-abcdefghijklmnopqrstuvwxyz12') }
    const { task } = ctx.tasks.start(a.id, 'shell', 'nightly build', undefined, { sessionId: a.currentSessionId })
    ctx.tasks.finish(task.id, 'done', 'ok', true)
    await new Promise((r) => setTimeout(r, 20))
    const it = ctx.inbox.list().find((i) => i.id.startsWith('wake-failed:'))
    assert.ok(it)
    assert.match(it.summary, /nightly build/)
    assert.doesNotMatch(it.summary, /sk-abc|blew/)
  } finally { cleanup() }
})

const audits = (ctx: { db: import('better-sqlite3').Database }, kind: string) => (ctx.db.prepare('SELECT data FROM audit WHERE kind=?').all(kind) as { data: string }[]).length
const late = (ctx: ReturnType<typeof makeCtx>['ctx']) => ctx.inbox.list().filter((i) => i.id.startsWith('late-result:'))
const setup = (extra: Partial<Parameters<ReturnType<typeof makeCtx>['ctx']['tasks']['start']>[4]> = {}, home?: string) => {
  const m = makeCtx(new FakeClaude([]))
  let wakes = 0
  m.ctx.loop.sendPrompt = async () => { wakes++; throw new Error('No such agent') }
  const homeId = home ?? m.ctx.agents.ensureMain().id
  const { task } = m.ctx.tasks.start('rt:r1', 'subagent', 'dashboard refresh', undefined, { sessionId: 'rt:r1', homeAgentId: homeId, ...extra })
  return { ...m, task, homeId, wakes: () => wakes }
}
const settle = () => new Promise((r) => setTimeout(r, 20))

test('a worker finishing after its routine run ended leaves a passive notice: no turn, no error, not actionable', async () => {
  const { ctx, cleanup, task, homeId, wakes } = setup()
  try {
    ctx.tasks.finish(task.id, 'done', 'board v7', true)
    await settle()
    assert.equal(wakes(), 0)
    assert.equal(ctx.inbox.list().some((i) => i.id.startsWith('wake-failed:')), false)
    const items = late(ctx)
    assert.equal(items.length, 1)
    const it = items[0]!
    assert.equal(it.id, `late-result:${task.id}`)
    assert.equal(it.agentId, homeId)
    assert.equal(it.actionable, false)
    assert.ok(!it.actions?.length)
    assert.match(it.href!, new RegExp(`^chat/${homeId}(\\?entry=.+)?$`))
    assert.match(it.summary, /Finished after its run ended\. board v7/)
    assert.equal(audits(ctx, 'wake_noticed'), 1)
    assert.equal(ctx.tasks.get(task.id)?.status, 'done')
    assert.match(ctx.tasks.get(task.id)?.result ?? '', /board v7/)
  } finally { cleanup() }
})

test('a late failure says Failed and carries the result', async () => {
  const { ctx, cleanup, task } = setup()
  try {
    ctx.tasks.finish(task.id, 'failed', 'quota hit')
    assert.match(late(ctx)[0]!.summary, /^Failed after its run ended\. quota hit/)
  } finally { cleanup() }
})

test('a stalled late worker is replaced by its finish: one item, same id', async () => {
  const { ctx, cleanup, task, wakes } = setup()
  try {
    ;(ctx.tasks as unknown as { wake(t: unknown, s: 'stalled'): void }).wake(ctx.tasks.get(task.id), 'stalled')
    assert.match(late(ctx)[0]!.summary, /^Stalled after its run ended\.$/)
    ctx.tasks.finish(task.id, 'done', 'ok now')
    const items = late(ctx)
    assert.equal(items.length, 1)
    assert.equal(items[0]!.id, `late-result:${task.id}`)
    assert.match(items[0]!.summary, /^Finished after its run ended\. ok now/)
    assert.equal(wakes(), 0)
  } finally { cleanup() }
})

test('a cancelled late worker leaves no notice', async () => {
  const { ctx, cleanup, task } = setup()
  try {
    ctx.tasks.finish(task.id, 'cancelled', 'Cancelled')
    assert.equal(late(ctx).length, 0)
  } finally { cleanup() }
})

test('no home Bot (deleted, or a pre-upgrade task) is still dropped quietly', async () => {
  for (const home of ['gone-bot', undefined]) {
    const { ctx, cleanup, task, wakes } = setup(home ? {} : { homeAgentId: undefined }, home)
    try {
      ctx.tasks.finish(task.id, 'done', 'board v7')
      await settle()
      assert.equal(late(ctx).length, 0)
      assert.equal(wakes(), 0)
      assert.equal(audits(ctx, 'wake_dropped'), 1)
      assert.equal(ctx.inbox.list().some((i) => i.id.startsWith('wake-failed:')), false)
    } finally { cleanup() }
  }
})

test('a late result notice is redacted, single-line and capped', async () => {
  const { ctx, cleanup, task } = setup()
  try {
    ctx.tasks.finish(task.id, 'done', `key sk-ant-api03-abcdefghijklmnopqrstuvwx\nnext\u0007line ${'x'.repeat(1000)}`)
    const s = late(ctx)[0]!.summary
    assert.doesNotMatch(s, /sk-ant-api03-abcdefghijklmnopqrstuvwx/)
    assert.doesNotMatch(s, /[\u0000-\u0008\u000b-\u001f]/)
    assert.ok(s.length <= 300)
  } finally { cleanup() }
})

test('a worker on a live agent scope still wakes the agent and leaves no late notice', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    let wakes = 0
    ctx.loop.sendPrompt = async () => (wakes++, { dispatched: true, mode: 'queued' } as SendPromptResponse)
    const id = ctx.agents.ensureMain().id
    const { task } = ctx.tasks.start(id, 'subagent', 'live', undefined, { homeAgentId: id })
    ctx.tasks.finish(task.id, 'done', 'fine')
    await settle()
    assert.equal(wakes, 1)
    assert.equal(late(ctx).length, 0)
  } finally { cleanup() }
})

test('the task tool records the calling Bot as home when started from a run scope', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('done')]]))
  try {
    const agent = ctx.agents.ensureMain()
    const c = { ctx, t: { agent, tAgentId: 'rt:r1', tSessionId: 'rt:r1', mSessionId: 'rt:r1' }, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
    await taskTools.find((t) => t.name === 'task')!.run({ description: 'Scoped', prompt: 'go', background: false }, c)
    const t = ctx.tasks.list('rt:r1').find((x) => x.title === 'Scoped')
    assert.equal(t?.homeAgentId, agent.id)
  } finally { cleanup() }
})

test('touched handle jobs do not stall; idle ones never stall until a normal touch', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const wakes: string[] = []
  ctx.loop.sendPrompt = async (req) => (wakes.push(req.text), { dispatched: true, mode: 'queued' } as SendPromptResponse)
  const agent = ctx.agents.ensureMain().id
  const log = path.join(ctx.cfg.dataRoot, 'jobs', 'handle.log')
  try {
    fs.mkdirSync(path.dirname(log), { recursive: true })
    fs.writeFileSync(log, '')
    const { task } = ctx.tasks.start(agent, 'cli', 'live', undefined, { handle: 'h:1', logPath: log, watchPid: false, where: 'host' })
    const t0 = Date.now()
    await ctx.tasks.tick(t0)
    ctx.tasks.touchHandle('h:1', 'Turn finished', { idle: true })
    assert.ok(ctx.tasks.get(task.id)?.idleAt)
    assert.match(jobContext([ctx.tasks.get(task.id)!]), /status=idle/)
    await ctx.tasks.tick(t0 + 30 * 60_000)
    assert.equal(ctx.tasks.get(task.id)?.stalledAt, undefined)
    assert.equal(wakes.length, 0)
    ctx.tasks.touchHandle('h:1', 'Running tests')
    assert.equal(ctx.tasks.get(task.id)?.idleAt, undefined)
    await ctx.tasks.tick(t0 + 60 * 60_000)
    assert.ok(ctx.tasks.get(task.id)?.stalledAt)
  } finally {
    cleanup()
  }
})

test('jobWake collapses runs of identical tail lines and keeps distinct ones in order', () => {
  const text = jobWake({ kind: 'subagent', title: 'bg', status: 'done', worker: 'w1', logTail: `start\n${'working\n'.repeat(28)}read file\nworking\nworking\n` })
  assert.match(text, /logTail:\nstart\nworking \(×28\)\nread file\nworking \(×2\)\ncommits:/)
  assert.match(jobWake({ kind: 'shell', title: 't', status: 'done', logTail: 'a\nb' }), /logTail:\na\nb\n/)
})

test('a sweep that waits on a box probe does not write an old row over a job that finished meanwhile, and sweeps never overlap', async () => {
  let probes = 0, release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  class SlowBox extends FakeBox { override async exec(): Promise<{ output: string; exitCode: number }> { probes++; await gate; return { output: 'ALIVE\nBYTES:1\nCODE:\nTAIL\nx', exitCode: 0 } } }
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new SlowBox())
  try {
    const main = ctx.agents.ensureMain()
    ctx.tasks.start(main.id, 'shell', 'box job', undefined, { where: 'box', pid: 4242, watchPid: true, boxAgentId: main.id, logPath: '/tmp/bh-0123456789abcdef0123.log' })
    const { task: sub } = ctx.tasks.start(main.id, 'subagent', 'worker job', 'w1')
    const p = ctx.tasks.tick()
    await waitFor(() => probes === 1)
    await ctx.tasks.tick() // a second sweep while the first is still probing does nothing
    assert.equal(probes, 1)
    fs.appendFileSync(ctx.tasks.get(sub.id)!.logPath!, 'working\n') // its log grew, then it finished, all during the probe
    ctx.tasks.finish(sub.id, 'done', 'all done', false)
    release()
    await p
    assert.equal(ctx.tasks.get(sub.id)!.status, 'done')
    assert.ok(ctx.tasks.get(sub.id)!.endedAt)
  } finally { cleanup() }
})

test('box probe reads the state from the first line only', () => {
  assert.equal(parseBoxProbe('DEAD\nBYTES:3\nCODE:1\nTAIL\nALIVE soon\n')?.alive, false)
})

test('the stop script takes only the recorded pid of a job log, never a name', () => {
  const log = '/tmp/bh-0123456789abcdef.log'
  assert.doesNotMatch(boxStopScript(4321, log), /pgrep|pkill|killall/)
  for (const pid of [0, 1, -5, 1.5, NaN]) assert.throws(() => boxStopScript(pid, log), /bad pid/)
  assert.throws(() => boxStopScript(4321, '/tmp/other.log'), /bad log/)
  assert.throws(() => boxStopScript(4321, '/tmp/bh-0123456789abcdef.log; id'), /bad log/)
  const due = '\n[notice: this computer will be rebuilt the next time nothing is running in it]'
  assert.deepEqual([boxStopped('GONE\n'), boxStopped('profile noise\nGONE\n'), boxStopped(`GONE\n${due}`), boxStopped('LEFT\n'), boxStopped(`LEFT\n${due}`), boxStopped(''), boxStopped(`ran: ${boxStopScript(4321, log)}\n`)], [true, true, true, false, false, false, false])
})

/** A box whose commands run on this host, wrapped the way `docker exec` wraps them. The scripts read /proc, so these tests need Linux (a box always is). */
class HostBox extends FakeBox {
  up: BoxState = 'running'
  delay = 0
  override state = async () => this.up as 'running'
  override async exec(_a: string, command: string): Promise<{ output: string; exitCode: number }> {
    this.commands.push(command)
    const r = await promisify(execFile)('timeout', ['-k', '5', '30', 'bash', '-lc', command]).catch((e: { stdout?: string; code?: number }) => ({ stdout: e.stdout ?? '', code: e.code ?? 1 }))
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay))
    return { output: r.stdout, exitCode: 'code' in r ? r.code : 0 }
  }
}
const linux = { skip: process.platform !== 'linux' }
interface Proc { pid: number; state: string; parent: number; session: number }
const procs = (): Proc[] => fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((d) => {
  try {
    const f = fs.readFileSync(`/proc/${d}/stat`, 'utf8').replace(/^[^]*\) /, '').split(' ')
    return [{ pid: Number(d), state: f[0]!, parent: Number(f[1]), session: Number(f[3]) }]
  } catch { return [] }
})
const alive = (pids: number[]) => procs().filter((p) => pids.includes(p.pid) && p.state !== 'Z').map((p) => p.pid)
/** Everything the job started: its session, and children that opened a session of their own. */
const family = (pid: number): number[] => {
  const all = procs(), ours = new Set([pid])
  for (let n = 0; n !== ours.size; ) { n = ours.size; for (const p of all) if (p.session === pid || ours.has(p.parent)) ours.add(p.pid) }
  return [...ours]
}
const reap = (pids: number[]) => { for (const p of alive(pids)) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
/** Launch `command` the way box_shell does and wait until it has printed `up` (the login profile is done) and `n` processes run. */
async function launch(command: string, n: number): Promise<{ pid: number; log: string; pids: number[] }> {
  const { cmd, log } = backgroundLaunch(randomUUID(), command)
  const pid = parsePid((await new HostBox().exec('', cmd)).output)!
  await waitFor(() => readTail(log).includes('up\n') && family(pid).length >= n)
  return { pid, log, pids: family(pid) }
}
const drop = (log: string) => { for (const f of [log, `${log}.exit`]) fs.rmSync(f, { force: true }) }

/** A process that ignores TERM in a session of its own: the job's `timeout -k` does not reach it, so only the stop's KILL ends it. */
const DEAF = "(trap '' TERM; exec setsid sh -c 'echo up; exec sleep 69.5') & sleep 70.5; echo done"

test('stopping a background command ends all of it: the command under `timeout`, a child in a session of its own, one that ignores TERM, one whose shell is gone, and a daemon that left its parent, session and environment behind', { ...linux, timeout: 60_000 }, async () => {
  const plain = await launch('echo up; sleep 61.5; echo done', 4) // shell, timeout, shell, sleep
  const nested = await launch("setsid sh -c 'echo up; exec sleep 62.5' & sleep 63.5; echo done", 5)
  const deaf = await launch(DEAF, 5)
  const orphan = await launch('echo up; sleep 66.5; echo done', 4)
  const daemon = await launch('(setsid env -i sleep 67.5 & echo daemon $!); echo up; sleep 68.5; echo done', 4)
  daemon.pids.push(Number(/^daemon (\d+)$/m.exec(readTail(daemon.log))![1])) // whatever its parent is, this is the job's
  const jobs = [plain, nested, deaf, orphan, daemon]
  try {
    process.kill(orphan.pid, 'SIGTERM') // all a stop used to do: the shell goes, the command stays
    await waitFor(() => alive([orphan.pid]).length === 0)
    assert.equal(alive(orphan.pids).length, 3)
    assert.ok(nested.pids.some((p) => procs().some((x) => x.pid === p && x.session !== nested.pid)), 'one child is in another session')
    for (const j of jobs) {
      const { output } = await new HostBox().exec('', boxStopScript(j.pid, j.log))
      assert.equal(boxStopped(output), true, output)
      assert.deepEqual(alive([...j.pids, ...procs().filter((p) => p.session === j.pid).map((p) => p.pid)]), [])
    }
    assert.equal(boxStopped((await new HostBox().exec('', boxStopScript(plain.pid, plain.log))).output), true, 'a job that is gone already counts as stopped')
  } finally { for (const j of jobs) { reap(j.pids); drop(j.log) } }
})

test('a stop also ends what the command starts while it is being stopped, and what a first try that was cut short left', { ...linux, timeout: 60_000 }, async () => {
  const late = await launch("trap 'setsid sleep 71.5 & echo late $!; exit' TERM; echo up; sleep 72.5 & wait", 4)
  const cut = await launch(DEAF, 5)
  const stop = async (j: typeof cut) => { const { output } = await new HostBox().exec('', boxStopScript(j.pid, j.log)); assert.equal(boxStopped(output), true, output) }
  try {
    await promisify(execFile)('bash', ['-c', boxStopScript(cut.pid, cut.log)], { timeout: 2000, killSignal: 'SIGKILL' }).catch(() => {}) // after TERM, before KILL
    assert.ok(procs().some((p) => cut.pids.includes(p.pid) && p.state !== 'Z' && p.session !== cut.pid), 'the one that ignores TERM is still there')
    await stop(cut)
    assert.deepEqual(alive(cut.pids), [])
    await stop(late)
    await waitFor(() => readTail(late.log).includes('late '))
    late.pids.push(Number(/^late (\d+)$/m.exec(readTail(late.log))![1]))
    assert.deepEqual(alive(late.pids), [])
  } finally { for (const j of [late, cut]) { reap(j.pids); drop(j.log) } }
})

test('a pid that now belongs to something else is left alone', { ...linux, timeout: 30_000 }, async () => {
  const other = await launch('echo up; sleep 64.5', 3)
  try {
    const { output } = await new HostBox().exec('', boxStopScript(other.pid, '/tmp/bh-00000000000000000000.log'))
    assert.equal(boxStopped(output), true) // our job is gone; the pid was handed out again
    assert.deepEqual(alive(other.pids).sort(), other.pids.sort())
  } finally { reap(other.pids); drop(other.log) }
})

const cancelledCards = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => ctx.tx.page(ctx.agents.ensureMain().id, undefined, 200).filter((e) => e.body.kind === 'task_event' && e.body.taskId === id && e.body.event === 'cancelled').length
const stopNotices = (ctx: ReturnType<typeof makeCtx>['ctx']) => ctx.tx.page(ctx.agents.ensureMain().id, undefined, 200).flatMap((e) => (e.body.kind === 'notice' && /may still be running/.test(e.body.text) ? [e.body] : []))

test('Stop all ends a real background command and marks it cancelled only once it is gone', { ...linux, timeout: 30_000 }, async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new HostBox())
  const main = ctx.agents.ensureMain()
  const j = await launch('echo up; sleep 65.5; echo done', 4)
  try {
    const { task } = ctx.tasks.start(main.id, 'shell', 'sleep', undefined, { where: 'box', pid: j.pid, watchPid: true, boxAgentId: main.id, logPath: j.log })
    assert.equal(ctx.loop.interruptAll(), 1)
    const now = ctx.tasks.get(task.id)!
    assert.deepEqual([now.status, !!now.stoppingAt, cancelledCards(ctx, task.id)], ['running', true, 0], 'not cancelled yet')
    assert.match(jobContext([now]), /status=stopping/)
    assert.equal(await ctx.tasks.stopped(task.id), true)
    assert.deepEqual(alive(j.pids), [])
    const done = ctx.tasks.get(task.id)!
    assert.deepEqual([done.status, done.stoppingAt, cancelledCards(ctx, task.id), stopNotices(ctx).length], ['cancelled', undefined, 1, 0])
  } finally { reap(j.pids); drop(j.log); cleanup() }
})

const boxJob = (ctx: ReturnType<typeof makeCtx>['ctx'], bind: { pid?: number; stoppingAt?: number } = { pid: 4242 }) => {
  const main = ctx.agents.ensureMain()
  return ctx.tasks.start(main.id, 'shell', 'npm run dev', undefined, { where: 'box', watchPid: true, boxAgentId: main.id, homeAgentId: main.id, logPath: '/tmp/bh-0123456789abcdef0123.log', ...bind }).task.id
}
/** Answers a stop with `reply`; `hold` keeps it waiting. */
class StopBox extends FakeBox {
  reply = 'GONE\n'; up: BoxState = 'running'; hold: Promise<void> | undefined
  override state = async () => this.up as 'running'
  override async exec(_a: string, command: string) { this.commands.push(command); await this.hold; return { output: this.reply, exitCode: 0 } }
}

test('a stop the computer does not confirm says so once, keeps the job listed, and is tried again until it is gone', async () => {
  const box = new StopBox()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  let wakes = 0
  ctx.loop.sendPrompt = async () => (wakes++, { dispatched: true, mode: 'queued' } as SendPromptResponse)
  try {
    for (const bad of [() => { box.reply = 'LEFT\n' }, () => { box.up = 'unavailable' }]) {
      Object.assign(box, { reply: 'GONE\n', up: 'running' }); bad()
      const id = boxJob(ctx), before = stopNotices(ctx).length
      assert.equal(ctx.tasks.cancel(id), true)
      assert.equal(await ctx.tasks.stopped(id), false)
      const t = ctx.tasks.get(id)!
      assert.deepEqual([t.status, !!t.stoppingAt, !!t.stopFailedAt, cancelledCards(ctx, id)], ['running', true, true, 0])
      assert.equal(stopNotices(ctx).length, before + 1)
      assert.match(stopNotices(ctx).at(-1)!.text, /"npm run dev"/)
      await ctx.tasks.tick(); await ctx.tasks.stopped(id)
      assert.equal(stopNotices(ctx).length, before + 1, 'said once')
      Object.assign(box, { reply: 'GONE\n', up: 'running' })
      await ctx.tasks.tick()
      assert.equal(await ctx.tasks.stopped(id), true)
      assert.deepEqual([ctx.tasks.get(id)!.status, cancelledCards(ctx, id)], ['cancelled', 1])
    }
    assert.equal(wakes, 0, 'a stopped job never wakes its Bot')
  } finally { cleanup() }
})

test('a computer that is off runs nothing, so its job is cancelled without a command', async () => {
  const box = new StopBox()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  try {
    for (const up of ['stopped', 'absent'] as const) {
      box.up = up
      const id = boxJob(ctx)
      ctx.tasks.cancel(id)
      assert.equal(await ctx.tasks.stopped(id), true)
      assert.equal(ctx.tasks.get(id)!.status, 'cancelled')
    }
    assert.deepEqual(box.commands, [])
  } finally { cleanup() }
})

test('a probe that finds the shell gone while a stop is under way does not report the job as failed, and a second press sends no second stop', async () => {
  const box = new StopBox()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  let wakes = 0, release = () => {}
  ctx.loop.sendPrompt = async () => (wakes++, { dispatched: true, mode: 'queued' } as SendPromptResponse)
  try {
    const id = boxJob(ctx)
    box.reply = 'DEAD\nBYTES:0\nCODE:\nTAIL\n'
    box.hold = new Promise<void>((r) => (release = r))
    const sweep = ctx.tasks.tick()
    await waitFor(() => box.commands.length === 1) // the probe
    ctx.tasks.cancel(id); ctx.tasks.cancel(id)
    await waitFor(() => box.commands.length === 2) // the stop
    release()
    await sweep
    assert.equal(ctx.tasks.get(id)!.status, 'running')
    await ctx.tasks.stopped(id)
    assert.deepEqual([box.commands.length, wakes], [2, 0])
  } finally { release(); cleanup() }
})

test('a job stopped while it is still being launched is ended when its pid arrives, and a launch that failed closes as cancelled', async () => {
  const box = new StopBox()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  try {
    const id = boxJob(ctx, {})
    ctx.tasks.cancel(id)
    assert.deepEqual([ctx.tasks.get(id)!.status, box.commands.length], ['running', 0])
    ctx.tasks.attach(id, { pid: 4242 })
    assert.equal(await ctx.tasks.stopped(id), true)
    assert.match(box.commands[0]!, /^S=4242\n/)
    const failed = boxJob(ctx, {})
    ctx.tasks.cancel(failed)
    ctx.tasks.finish(failed, 'failed', 'no pid')
    assert.deepEqual([ctx.tasks.get(id)!.status, ctx.tasks.get(failed)!.status], ['cancelled', 'cancelled'])
  } finally { cleanup() }
})

test('a stop cut short by a restart is finished by the next sweep', async () => {
  const box = new StopBox()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  try {
    const id = boxJob(ctx, { pid: 4242, stoppingAt: Date.now() }) // the row as the last run left it
    ctx.tasks.recover()
    assert.equal(ctx.tasks.get(id)!.status, 'running')
    await ctx.tasks.tick()
    assert.equal(await ctx.tasks.stopped(id), true)
    assert.deepEqual([ctx.tasks.get(id)!.status, box.commands.length], ['cancelled', 1])
  } finally { cleanup() }
})
