import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { dur, Engine, tuning, type AgentSpec, type Host, type Resolver, type WorkflowApi, type WorkflowDef } from './engine.js'
import { Loader } from './loader.js'
import { makeHost, onTurnDone, returnsOf } from './agent.js'
import { kvGet } from '../../db.js'

const saved = { ...tuning }
const defs = (...list: WorkflowDef[]): Resolver => ({
  resolve: (n, v) => list.find((d) => d.name === n && (v === undefined || d.version === v)),
  latest: (n) => list.filter((d) => d.name === n).sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0],
})
const def = (name: string, run: (w: WorkflowApi, input: unknown) => unknown, version = '1'): WorkflowDef => ({ name, version, run })
/** A host whose agents answer from a script: no model, no thread. */
function fakeHost(answers: Record<string, string> = {}) {
  const calls: string[] = [], closed: string[] = [], asked: string[] = []
  const host: Host = {
    async runAgent(_r, name, spec: AgentSpec) { calls.push(name); return { summary: answers[name] ?? `did ${spec.brief}`, files: [], values: {} } },
    ask(_r, name) { asked.push(name); return `card-${name}` },
    closeAsk(id, note) { closed.push(`${id}:${note}`) },
    halt() {},
  }
  return { host, calls, closed, asked }
}
function setup(...list: WorkflowDef[]) {
  Object.assign(tuning, saved)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const h = fakeHost()
  let on = true
  const make = (host: Host = h.host) => new Engine(ctx, host, defs(...list), () => on)
  return { ctx, cleanup, h, make, engine: make(), flag: (v: boolean) => { on = v } }
}
const status = (e: Engine, id: string): string => e.get(id)!.status

test('a run replays from its journal after a restart: finished steps are not run again, and a sleep waits out its time', async () => {
  let ran = 0
  const wf = def('nap', async (w) => {
    const a = await w.step('first', () => { ran++; return 7 })
    await w.sleep('nap', '1h')
    return a + 1
  })
  const t = setup(wf)
  try {
    const run = t.engine.start('nap', {})
    await waitFor(() => status(t.engine, run.id) === 'sleeping')
    assert.equal(ran, 1)
    const restarted = t.make() // a new engine on the same stores: the server restarted
    const wake = restarted.get(run.id)!.waiting!.wakeAt!
    assert.ok(wake > Date.now())
    await restarted.tick()
    assert.equal(status(restarted, run.id), 'sleeping') // not yet time
    t.ctx.store<{ id: string; data?: { wakeAt?: number } }>('workflow_journal').put({ ...restarted.journal(run.id).find((j) => j.name === 'nap')!, data: { wakeAt: Date.now() - 1 } } as never)
    t.ctx.store<typeof run>('workflow_runs').put({ ...restarted.get(run.id)!, waiting: { kind: 'sleep', name: 'nap', wakeAt: Date.now() - 1 } })
    await restarted.tick()
    await waitFor(() => status(restarted, run.id) === 'done')
    assert.equal(restarted.get(run.id)!.output, 8)
    assert.equal(ran, 1, 'the first step came from the journal')
  } finally { t.cleanup() }
})

test('ask waits for the owner and keeps the answer; wait keeps a signal that came early; duplicate names are refused', async () => {
  const wf = def('gate', async (w) => {
    const c = await w.ask('ok?', { question: 'Ship it?', options: ['yes', 'no'] })
    const v = await w.wait<number>('late')
    return [c, v]
  })
  const t = setup(wf)
  try {
    const run = t.engine.start('gate', {})
    await waitFor(() => t.engine.get(run.id)?.waiting?.kind === 'ask')
    assert.deepEqual(t.h.asked, ['ok?'])
    assert.throws(() => t.engine.answer(run.id, 'ok?', 'maybe'), /Choose one of/)
    t.engine.signal(run.id, 'late', 42) // before the run reaches wait
    t.engine.answer(run.id, 'ok?', 'yes')
    await waitFor(() => status(t.engine, run.id) === 'done')
    assert.deepEqual(t.engine.get(run.id)!.output, ['yes', 42])
    assert.deepEqual(t.h.closed, ['card-ok?:You answered: yes'])
    assert.equal(t.h.asked.length, 1, 'the question was posted once')
  } finally { t.cleanup() }
})

test('a step name used twice fails the run', async () => {
  const t = setup(def('dup', async (w) => { await w.step('a', () => 1); await w.step('a', () => 2) }))
  try {
    const run = t.engine.start('dup', {})
    await waitFor(() => status(t.engine, run.id) === 'failed')
    assert.match(t.engine.get(run.id)!.error!, /used twice/)
  } finally { t.cleanup() }
})

test('wait and ask time out to null', async () => {
  const t = setup(def('to', async (w) => [await w.wait('x', { timeout: 1 }), await w.ask('q', { question: 'hi', timeout: 1 })]))
  try {
    const run = t.engine.start('to', {})
    await waitFor(() => t.engine.get(run.id)?.waiting?.name === 'x')
    await new Promise((r) => setTimeout(r, 5))
    await t.engine.tick()
    await waitFor(() => t.engine.get(run.id)?.waiting?.name === 'q')
    await new Promise((r) => setTimeout(r, 5))
    await t.engine.tick()
    await waitFor(() => status(t.engine, run.id) === 'done')
    assert.deepEqual(t.engine.get(run.id)!.output, [null, null])
  } finally { t.cleanup() }
})

test('step.try and retry; agent and agent.try; invoke runs a child and waits for it', async () => {
  let n = 0
  const child = def('child', async (w, i) => (await w.agent('a', { brief: `x${i}` })).summary)
  const parent = def('parent', async (w) => {
    const r = await w.step('flaky', () => { if (++n < 3) throw new Error('no'); return 'ok' }, { retry: { times: 3 } })
    const bad = await w.step.try('bad', () => { throw new Error('boom') })
    const c = await w.invoke<string>('kid', 'child', 5)
    return { r, bad, c }
  })
  const t = setup(parent, child)
  try {
    const run = t.engine.start('parent', {})
    await waitFor(() => status(t.engine, run.id) === 'done')
    assert.deepEqual(t.engine.get(run.id)!.output, { r: 'ok', bad: { ok: false, error: 'boom' }, c: 'did x5' })
    assert.equal(n, 3)
    assert.equal(t.engine.list().filter((r) => r.parentId === run.id).length, 1)
  } finally { t.cleanup() }
})

test('stop and skip end a run cleanly; a throw fails it and Resume continues from the journal; cancel runs onEnd', async () => {
  let fail = true, cleaned = 0
  const t = setup(
    def('stopper', (w) => w.stop('enough')),
    def('skipper', (w) => w.skip('not needed')),
    def('flaky', async (w) => { await w.step('a', () => 1); if (fail) throw new Error('down'); return 'up' }),
    def('cleanup', async (w) => { w.onEnd(() => { cleaned++ }); await w.sleep('long', '1d') }),
  )
  try {
    const a = t.engine.start('stopper', {}), b = t.engine.start('skipper', {}), c = t.engine.start('flaky', {})
    await waitFor(() => status(t.engine, c.id) === 'failed')
    assert.deepEqual([status(t.engine, a.id), status(t.engine, b.id), t.engine.get(a.id)!.error], ['stopped', 'skipped', 'enough'])
    fail = false
    t.engine.resume(c.id)
    await waitFor(() => status(t.engine, c.id) === 'done')
    const d = t.engine.start('cleanup', {})
    await waitFor(() => status(t.engine, d.id) === 'sleeping')
    t.engine.cancel(d.id)
    await waitFor(() => t.engine.get(d.id)?.end?.done === true)
    assert.equal(cleaned, 1)
    assert.equal(status(t.engine, d.id), 'cancelled')
  } finally { t.cleanup() }
})

test('onEnd retries a failing handler on the schedule, then gives up', async () => {
  let n = 0
  const t = setup(def('e', (w) => { w.onEnd(() => { n++; throw new Error('x') }); return 1 }))
  tuning.endRetryMs = [0, 0]
  try {
    const run = t.engine.start('e', {})
    await waitFor(() => t.engine.get(run.id)?.end?.tries === 1)
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 5)); await t.engine.tick() }
    await waitFor(() => t.engine.get(run.id)?.end?.done === true)
    assert.equal(n, 3) // first try and two retries
  } finally { t.cleanup() }
})

test('a run pauses while the flag is off and picks up again when it is on; a new version runs beside an old one', async () => {
  const v1 = def('v', (w) => w.sleep('s', '1h'), '1')
  const v2 = def('v', () => 'two', '2')
  const t = setup(v1, v2)
  try {
    const old = t.engine.start('v', {}, { version: '1' })
    await waitFor(() => status(t.engine, old.id) === 'sleeping')
    const fresh = t.engine.start('v', {})
    assert.equal(fresh.version, '2')
    await waitFor(() => status(t.engine, fresh.id) === 'done')
    assert.equal(t.engine.get(old.id)!.version, '1')
    t.flag(false)
    await t.engine.tick()
    assert.equal(status(t.engine, old.id), 'paused')
    assert.throws(() => t.engine.start('v', {}), /off/)
    t.flag(true)
    t.engine.resume(old.id)
    await waitFor(() => status(t.engine, old.id) === 'sleeping')
  } finally { t.cleanup() }
})

test('the loader reads .ts files, keeps the last good version when an edit breaks, and names the line', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'))
  const l = new Loader(dir)
  try {
    const file = path.join(dir, 'hello.ts')
    fs.writeFileSync(file, `export default {\n  name: 'hello',\n  version: 1,\n  run(w: any, input: { n: number }): number { return input.n + 1 },\n}\n`)
    await l.scan()
    assert.deepEqual(l.definitions(() => 0).map((d) => [d.name, d.version]), [['hello', '1']])
    assert.equal(await l.resolve('hello')!.run({} as never, { n: 1 }), 2)
    fs.writeFileSync(file, `export default {\n  name: 'hello',\n  run(w: any) { return 1 +  },\n}\n`)
    await l.scan()
    assert.equal(l.errors().length, 1)
    assert.equal(l.errors()[0]!.file, 'hello.ts')
    assert.ok(l.errors()[0]!.line === 3, `line ${l.errors()[0]!.line}`)
    assert.ok(l.resolve('hello'), 'the last good version still serves')
    fs.writeFileSync(file, `export default { name: 'hello', version: 2, run: () => 'v2' }\n`)
    await l.scan()
    assert.equal(l.errors().length, 0)
    assert.deepEqual(l.definitions(() => 0).map((d) => [d.version, d.latest]), [['2', true], ['1', false]])
    const fresh = new Loader(dir) // after a restart the file only says v2: v1 comes back from its saved copy
    await fresh.scan()
    assert.deepEqual(fresh.definitions(() => 0).map((d) => d.version), ['2', '1'])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('durations and typed returns parse', () => {
  assert.equal(dur('5m'), 300_000)
  assert.equal(dur('3d'), 259_200_000)
  assert.throws(() => dur('soon'), /not a duration/)
  assert.deepEqual(returnsOf({ n: 'number' }), [{ name: 'n', type: 'number' }])
  assert.deepEqual(returnsOf(['ok:boolean']), [{ name: 'ok', type: 'boolean' }])
  assert.throws(() => returnsOf({ 'bad name': 'string' }), /not allowed/)
})

test('an agent step keeps whose thread it ran in, after it finished too', async () => {
  const t = setup(def('one', async (w) => w.agent('look', { brief: 'look' })))
  try {
    const engine = t.make({ ...t.h.host, async runAgent(_r, _n, _s, _t, _sig, onThread) { onThread('thread-1', 'bot-1'); return { summary: 'ok', files: [], values: {} } } })
    const run = engine.start('one', {})
    await waitFor(() => status(engine, run.id) === 'done')
    assert.deepEqual(engine.journal(run.id).find((j) => j.name === 'look')!.data, { threadId: 'thread-1', agentId: 'bot-1' })
  } finally { t.cleanup() }
})

test('a step asked for while the server is stopping is not kept for the next start, nor is its second try: the run asks again itself', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const ac = new AbortController(), bot = ctx.agents.ensureMain().id
  const rows = () => JSON.parse(kvGet(ctx.db, `queue:${bot}`) ?? '[]') as { messageId: string; kept?: boolean }[]
  ctx.boot.quiet = true
  ctx.loop.holdResumes()
  try {
    const step = makeHost(ctx).runAgent({ id: 'r', workflow: 'w' } as never, 's', { brief: 'x' }, undefined, ac.signal, () => {})
    await waitFor(() => rows().length === 1)
    onTurnDone(ctx, { messageId: rows()[0]!.messageId } as never)
    await waitFor(() => rows().length === 2)
    assert.deepEqual(rows().map((r) => [r.messageId.split('|').slice(0, 4).join('|'), !!r.kept]), [['workflow|r|s|1', false], ['workflow|r|s|2', false]])
    ac.abort()
    await assert.rejects(step)
  } finally { cleanup() }
})

test('a step whose turn ended waits for its background job, but not for one being stopped: that sends no result', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const sent: string[] = [], ac = new AbortController(), bot = ctx.agents.ensureMain()
  ctx.loop.sendPrompt = async (o) => (sent.push(o.messageId), { dispatched: true, mode: 'queued' } as never)
  try {
    let thread = ''
    const step = makeHost(ctx).runAgent({ id: 'r', workflow: 'w' } as never, 's', { brief: 'x' }, undefined, ac.signal, (t) => (thread = t))
    await waitFor(() => sent.length === 1)
    const { task } = ctx.tasks.start(bot.id, 'build', 'npm run build', undefined, { sessionId: thread, where: 'box', watchPid: true, boxAgentId: bot.id })
    onTurnDone(ctx, { messageId: sent[0] } as never)
    assert.equal(sent.length, 1)
    ctx.tasks.cancel(task.id)
    assert.equal(ctx.tasks.get(task.id)!.status, 'running')
    onTurnDone(ctx, { messageId: sent[0] } as never)
    assert.equal(sent.length, 2, 'the step gets its second try')
    ac.abort()
    await assert.rejects(step)
  } finally { cleanup() }
})
