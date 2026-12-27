import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recover } from '../../ctx.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ExecOpts, Sandbox } from '../../slots.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { upsert } from '../vault/store.js'
import { createDockerBox, type DockerFn } from './docker.js'
import { jobTools } from './jobs.js'
import { boxTools } from './tools.js'

const [status, stop] = jobTools

function setup(box?: Sandbox) {
  const m = makeCtx(new FakeClaude([]), box)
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

/** Answers each command with the next reply; the first waits for `launched`. */
class ScriptBox extends FakeBox {
  sent: { command: string; signal?: AbortSignal }[] = []
  launched!: () => void
  private wait = new Promise<void>((r) => (this.launched = r))
  constructor(private replies: string[]) { super() }
  override async exec(_a: string, command: string, o?: ExecOpts) {
    const n = this.sent.push({ command, signal: o?.signal })
    if (n === 1) await this.wait
    return { output: this.replies[n - 1] ?? '', exitCode: 0 }
  }
}

test('a background command stopped while it is still launching is not cut off half way: it is ended by its pid and only then reads as cancelled', async () => {
  const box = new ScriptBox(['4242\n', 'GONE\n']), s = setup(box)
  try {
    await boxTools.find((t) => t.name === 'box_shell')!.run({ command: 'sleep 99', background: true }, s.as())
    const job = s.ctx.tasks.list()[0]!
    assert.equal(box.sent[0]!.signal, undefined) // an aborted `docker exec` leaves the command running with no pid on record
    s.ctx.tasks.cancel(job.id)
    assert.deepEqual([s.ctx.tasks.get(job.id)!.status, box.sent.length], ['running', 1])
    assert.match(await status!.run({}, s.as()), /\| stopping \|/)
    box.launched()
    await waitFor(() => s.ctx.tasks.get(job.id)!.status === 'cancelled')
    assert.equal(box.sent.length, 2)
    assert.match(box.sent[1]!.command, /^S=4242\n/)
    assert.ok(box.sent[1]!.command.includes(`/tmp/bh-${job.id}.log`))
  } finally { s.cleanup() }
})

test('job_stop does not say stopped when the computer did not confirm it', async () => {
  const box = new ScriptBox(['4242\n', 'LEFT\n', 'GONE\n']), s = setup(box)
  try {
    await boxTools.find((t) => t.name === 'box_shell')!.run({ command: 'sleep 99', background: true }, s.as())
    const id = s.ctx.tasks.list()[0]!.id
    box.launched()
    await waitFor(() => !!s.ctx.tasks.get(id)!.pid)
    assert.match(await stop!.run({ id }, s.as()), /may still be running/)
    assert.match(await status!.run({ id }, s.as()), /stop not confirmed, may still be running/)
    assert.equal(await stop!.run({ id }, s.as()), `Stopped job ${id}.`)
    assert.equal(s.ctx.tasks.get(id)!.status, 'cancelled')
  } finally { s.cleanup() }
})

test('a computer waiting to be rebuilt ends every answer with a notice: a background command still gets its pid, its log holds only what it printed, and its stop is confirmed', async () => {
  const docker: DockerFn = async (args) => {
    const say = (s: string) => ({ stdout: s, stderr: '', combined: s, code: 0 })
    if (args[0] === 'inspect') return say(args[2] === '{{.State.Running}}' ? 'true' : '/home/box ') // up, and made before ~/files was mounted
    if (args[0] === 'top') return say('ARGS\nsleep infinity\nnpm run dev\n')
    const command = args.at(-1)!
    return say(/^S=4242\n/.test(command) ? 'GONE\n' : /^if kill -0 4242 /.test(command) ? 'ALIVE\nBYTES:6\nCODE:\nTAIL\nready\n' : /echo \$!$/.test(command) ? '4242\n' : '')
  }
  const box = createDockerBox('img', { docker, mounts: () => [{ host: '/data/files', dest: '/home/box/files' }] }), s = setup(box)
  try {
    assert.match((await box.exec(s.main.id, ':')).output, /notice: this computer will be rebuilt/)
    for (const stopIt of [(id: string) => stop!.run({ id }, s.as()), async (id: string) => { assert.equal(s.ctx.loop.interruptAll(), 1); await s.ctx.tasks.stopped(id) }]) {
      await boxTools.find((t) => t.name === 'box_shell')!.run({ command: 'npm run dev', background: true }, s.as())
      const id = s.ctx.tasks.list().find((t) => t.status === 'running')!.id
      await waitFor(() => !!s.ctx.tasks.get(id)!.pid || s.ctx.tasks.get(id)!.status !== 'running')
      assert.deepEqual([s.ctx.tasks.get(id)!.status, s.ctx.tasks.get(id)!.pid], ['running', 4242])
      await s.ctx.tasks.tick()
      assert.equal(s.ctx.tasks.tail(id), 'ready\n')
      await stopIt(id)
      assert.equal(s.ctx.tasks.get(id)!.status, 'cancelled')
    }
  } finally { s.cleanup() }
})

test('a stopped command the computer did not confirm gone becomes a job being stopped, and a saved secret in it stays out of the title', async () => {
  const box = new ScriptBox(['', 'GONE\n', '', 'GONE\n', '', 'GONE\n']), s = setup(box), logPath = '/tmp/bh-0123456789abcdef0123.log'
  const run = box.exec.bind(box)
  box.exec = async (a, command, o) => { o?.onStopFailed?.({ pid: 4242, logPath }); return run(a, command, o) }
  box.launched()
  try {
    const shell = boxTools.find((t) => t.name === 'box_shell')!, ids: string[] = []
    const typed = `API=sk-ant-api03-${'aB3dE6gH'.repeat(6)} node server.js` // a key the Bot typed out is hidden, like in a background command
    for (const [command, vaultAllows, title] of [['curl -H "key: s3cret"', undefined, 'curl -H "key: s3cret"'], ['curl -H "key: s3cret"', () => true, 'a command with a saved secret'], [typed, undefined, 'API=[secret hidden] node server.js']] as const) {
      await shell.run({ command }, { ...s.as(), vaultAllows } as ToolCtx)
      const job = s.ctx.tasks.list().find((t) => !ids.includes(t.id))!
      ids.push(job.id)
      assert.deepEqual([job.title, job.pid, job.logPath, job.boxAgentId, job.homeAgentId], [title, 4242, logPath, s.main.id, s.main.id])
      await waitFor(() => s.ctx.tasks.get(job.id)!.status === 'cancelled')
    }
    assert.deepEqual(box.sent.filter((c) => /^S=4242\n/.test(c.command)).length, 3)
  } finally { s.cleanup() }
})

test('on a server that has started (so with the vault installed), only a command that holds a saved secret is kept out of the background and off the screen, and listed without its text when it could not be confirmed stopped', async () => {
  const how = [{ background: true }, { show: true }, {}]
  const inputs = ['npm run build', 'npm run build -- {{vault:gh}}'].flatMap((command) => how.map((h) => ({ command, ...h })))
  const box = new FakeBox(), ran: string[] = []
  box.exec = async (_a: string, command: string, o?: ExecOpts) => {
    ran.push(command)
    o?.onStopFailed?.({ pid: 4242, logPath: '/tmp/bh-0123456789abcdef0123.log' })
    return { output: /^S=4242\n/.test(command) ? 'GONE\n' : '4242\n', exitCode: 0 }
  }
  const { ctx, cleanup } = makeCtx(new FakeClaude([...inputs.map((input, i) => [toolUse(`t${i}`, 'box_shell', input)]), [text('ok')]]), box)
  try {
    const main = ctx.agents.ensureMain()
    await recover(ctx)
    ctx.agents.update(main.id, { plugins: [...new Set([...(ctx.agents.get(main.id)!.plugins ?? []), 'vault'])] })
    upsert(ctx, { name: 'gh', kind: 'api_key', value: 'ghp_SuperSecretValue1234567890', tools: ['box_shell'], useWithoutAsking: true })
    void ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' }).catch(() => {})
    const cards = () => ctx.tx.page(main.id, undefined, 200).flatMap((e) => (e.body.kind === 'tool_call' ? [e.body] : []))
    await waitFor(() => cards().filter((c) => c.status !== 'running').length === inputs.length)
    assert.deepEqual(cards().map((c) => c.status), ['done', 'done', 'done', 'error', 'error', 'done'], JSON.stringify(cards()))
    assert.match(String(cards()[3]!.output), /cannot be used in a background command/)
    assert.match(String(cards()[4]!.output), /cannot be used with show/)
    assert.deepEqual(ctx.tasks.list().map((t) => t.title).sort(), ['a command with a saved secret', 'npm run build', 'npm run build', 'npm run build'])
    assert.ok(ran.some((c) => c.endsWith('ghp_SuperSecretValue1234567890')))
  } finally { cleanup() }
})
