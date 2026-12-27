import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeTask } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { fgStarted, Gate, init, installFake, newRec, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { recoverQuick, startSession, stop } from './runner.js'
import { otherMessage, runningTasks, taskOf } from './sdkmsgs.js'
import { control } from './sessionctl.js'
import { env as clock, events, sessions, type Rec } from './store.js'

/** What the "Waiting on ..." row above the message box reads off a session's tasks: when each began, what it really is, and whether anything waits for it. */
const sys = (subtype: string, o: Record<string, unknown>): Step => ({ type: 'system', subtype, uuid: '00000000-0000-0000-0000-000000000000', session_id: 'sdk-1', ...o }) as unknown as Step
function rec(fn: (s: Rec, on: (subtype: string, o: Record<string, unknown>) => void, task: (id: string) => CodeTask, ctx: ReturnType<typeof makeCtx>['ctx']) => void): void {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const now = clock.now
  try {
    setup(ctx, root)
    const s = newRec(ctx.agents.ensureMain().id, root, { origin: 'user' })
    fn(s, (subtype, o) => void otherMessage(ctx, s, { type: 'system', subtype, ...o } as never, { discover: () => {}, monitor: (id) => id === 'watch' }), (id) => s.tasks!.find((t) => t.id === id)!, ctx)
  } finally { clock.now = now; cleanup() }
}

test('a task keeps the time it began while later messages move `at`; the same id running again starts over', () => rec((_s, on, task) => {
  clock.now = () => 1000
  on('task_started', { task_id: 'a', task_type: 'local_agent', description: 'dig' })
  clock.now = () => 5000
  on('task_progress', { task_id: 'a', description: 'Reading files' })
  assert.deepEqual([task('a').startedAt, task('a').at], [1000, 5000])
  on('task_notification', { task_id: 'a', status: 'completed' })
  assert.equal(task('a').startedAt, 1000)
  clock.now = () => 9000
  on('task_started', { task_id: 'a', task_type: 'local_agent', description: 'dig' })
  assert.deepEqual([task('a').status, task('a').startedAt], ['running', 9000])
}))

test('a task its call waits for is foreground until it moves to the background; one with no word on it is not marked', () => rec((_s, on, task) => {
  on('task_started', { task_id: 'fg', task_type: 'local_bash', description: 'npm test', is_backgrounded: false })
  on('task_started', { task_id: 'bg', task_type: 'local_bash', description: 'dev server', is_backgrounded: true })
  on('task_started', { task_id: 'old', task_type: 'local_bash', description: 'older CLI' })
  assert.deepEqual([task('fg').foreground, task('bg').foreground, task('old').foreground], [true, undefined, undefined])
  on('task_updated', { task_id: 'fg', patch: { is_backgrounded: true } })
  assert.equal(task('fg').foreground, undefined)
}))

test('only the Monitor call tells a monitor from a shell; a housekeeping task is marked ambient', () => rec((_s, on, task) => {
  on('task_started', { task_id: 'm', task_type: 'local_bash', tool_use_id: 'watch', description: 'errors in the log' })
  on('task_started', { task_id: 'c', task_type: 'local_bash', tool_use_id: 'other', description: 'npm run dev' })
  on('task_started', { task_id: 'h', task_type: 'local_agent', description: 'housekeeping', skip_transcript: true })
  assert.deepEqual([task('m').monitor, task('m').kind, task('c').monitor], [true, 'local_bash', undefined])
  assert.equal(task('h').ambient, true)
}))

test('a task that stops being housekeeping in the full list is work again; one the list still marks is not', () => rec((_s, on, task) => {
  const list = (...ids: [string, boolean?][]) => on('background_tasks_changed', { tasks: ids.map(([task_id, ambient]) => ({ task_id, task_type: 'monitor_ws', description: task_id, ...(ambient ? { ambient } : {}) })) })
  list(['m', true], ['h', true])
  assert.deepEqual([task('m').ambient, task('h').ambient], [true, true])
  on('task_started', { task_id: 'h', task_type: 'monitor_ws', description: 'h', skip_transcript: true, ambient: true })
  list(['m'], ['h', true])
  assert.deepEqual([task('m').ambient, task('h').ambient], [undefined, true])
  on('task_progress', { task_id: 'h', description: 'h' })
  assert.equal(task('h').ambient, true, 'a message that says nothing about it changes nothing')
}))

test('a task keeps no secret: its description is hidden before the cut, for the row, Session details and the API', () => rec((s, on, task, ctx) => {
  const key = `sk-ant-api03-${'aB3dE6gH'.repeat(6)}`
  on('task_started', { task_id: 'c', tool_use_id: 'call-c', task_type: 'local_bash', description: `ANTHROPIC_API_KEY=${key} node server.js`, is_backgrounded: true })
  assert.equal(task('c').description, 'ANTHROPIC_API_KEY=[secret hidden] node server.js')
  on('task_started', { task_id: 'cut', task_type: 'local_bash', description: `${'x'.repeat(185)} ${key}` }) // the cut at 200 would leave the start of the key, which no rule knows
  assert.doesNotMatch(task('cut').description, /sk-/)
  on('background_tasks_changed', { tasks: [{ task_id: 'c', task_type: 'local_bash', description: 'x' }, { task_id: 'l', task_type: 'local_bash', description: `curl -H "Authorization: Bearer ${key}"` }] }) // the list can name a task first
  assert.doesNotMatch(task('l').description, /sk-/)
  on('task_started', { task_id: 'w', task_type: 'local_workflow', workflow_name: `deploy ${key}`, description: 'run' })
  assert.equal(task('w').workflow, 'deploy [secret hidden]')
  ctx.vault = { ...ctx.vault, scrubAll: (t: string) => t.replaceAll('hunter-two', '[vault:db]') } as never
  on('task_started', { task_id: 'v', task_type: 'local_bash', description: 'psql -W hunter-two' })
  assert.equal(task('v').description, 'psql -W [vault:db]', 'a saved value with no known shape is hidden too')
  assert.doesNotMatch(JSON.stringify(s.tasks), /sk-ant|hunter-two/)
  on('task_notification', { task_id: 'c', tool_use_id: 'call-c', status: 'completed', summary: `ANTHROPIC_API_KEY=${key} node server.js` })
  assert.equal(events(ctx, s.id).filter((e) => e.kind === 'note').at(-1)!.text, 'Task completed: ANTHROPIC_API_KEY=[secret hidden] node server.js', 'a summary that only repeats it is still left out')
}))

test('the background list says nothing about work a call waits for: it runs on, and keeps its start when it moves to the background', () => rec((s, on, task, ctx) => {
  clock.now = () => 1000
  on('task_started', { task_id: 'build', tool_use_id: 'call-build', task_type: 'local_bash', description: 'pnpm build', is_backgrounded: false })
  clock.now = () => 5000
  on('background_tasks_changed', { tasks: [{ task_id: 'other', task_type: 'local_bash', description: 'dev server' }] })
  on('background_tasks_changed', { tasks: [] })
  assert.deepEqual([task('build').status, task('other').status], ['running', 'stopped'])
  assert.equal(events(ctx, s.id).filter((e) => e.kind === 'task_end').length, 0, 'its card is not ended either')
  clock.now = () => 9000
  on('background_tasks_changed', { tasks: [{ task_id: 'build', task_type: 'local_bash', description: 'pnpm build' }] })
  on('task_updated', { task_id: 'build', patch: { is_backgrounded: true } })
  assert.deepEqual([task('build').status, task('build').startedAt, task('build').foreground], ['running', 1000, undefined])
  on('background_tasks_changed', { tasks: [] })
  assert.equal(task('build').status, 'stopped', 'in the background now, so the list does end it')
}))

test('a full list drops finished tasks first and keeps every running one', () => rec((s, on) => {
  for (let i = 0; i < 40; i++) on('task_started', { task_id: `run-${i}`, task_type: 'local_bash', description: 'x' })
  assert.equal(s.tasks!.length, 40)
  for (let i = 0; i < 20; i++) on('task_notification', { task_id: `run-${i}`, status: 'completed' })
  on('task_started', { task_id: 'last', task_type: 'local_bash', description: 'x' })
  assert.equal(runningTasks(s).length, 21)
  assert.equal(s.tasks!.length, 30)
}))

async function live(scripts: Step[][], fn: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; start(): Promise<string>; get(id: string): Rec; stops(i: number): unknown[] }) => Promise<void>): Promise<void> {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root)
  const fake = installFake(scripts)
  const level = mem.level
  mem.level = () => 50
  const agentId = ctx.agents.ensureMain().id
  try {
    await fn({ ctx, start: async () => { const r = newRec(agentId, root, { origin: 'user' }); await startSession(ctx, r); return r.id }, get: (id) => sessions(ctx).get(id)!, stops: (i) => fake.fakes[i]!.calls.filter(([n]) => n === 'stopTask').map(([, a]) => a[0]) })
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = level; cleanup()
  }
}
const bash = (id: string): Step => sys('task_started', { task_id: id, tool_use_id: `call-${id}`, task_type: 'local_bash', description: id, is_backgrounded: true })

test('a monitor started in a real stream is known as one, and the background list clears a foreground mark', () => live([[
  init(), toolUse('mon', 'Monitor', { command: 'tail -f log', description: 'log errors' }),
  sys('background_tasks_changed', { tasks: [{ task_id: 'm1', task_type: 'local_bash', description: 'log errors' }] }), // the CLI's order: the list first, then the start that names the call
  sys('task_started', { task_id: 'm1', tool_use_id: 'mon', task_type: 'local_bash', description: 'log errors', is_backgrounded: true }), toolResult('mon', 'Monitor started'),
  toolUse('fg', 'Agent', { description: 'd', prompt: 'p' }), sys('task_started', { task_id: 'f1', tool_use_id: 'fg', task_type: 'local_agent', description: 'd', is_backgrounded: false }),
  sys('background_tasks_changed', { tasks: [{ task_id: 'm1', task_type: 'local_bash', description: 'log errors' }, { task_id: 'f1', task_type: 'local_agent', description: 'd' }] }),
]], async (x) => {
  const id = await x.start()
  await waitFor(() => runningTasks(x.get(id)).length === 2 && !x.get(id).tasks!.some((t) => t.foreground))
  assert.equal(x.get(id).tasks!.find((t) => t.id === 'm1')!.monitor, true)
}))

const over = new Gate()
test('stopTask only reaches a task of that session, and one that already ended is not asked again', () => live([[init(), bash('one')], [init(), bash('two'), { wait: over.promise }, sys('task_notification', { task_id: 'two', status: 'completed' })]], async (x) => {
  const a = await x.start(), b = await x.start()
  await waitFor(() => !!x.get(a).tasks?.length && !!x.get(b).tasks?.length)
  await assert.rejects(control(x.ctx, a, { op: 'stopTask', value: 'two' }), (e: Error & { status?: number }) => e.status === 404)
  await assert.rejects(control(x.ctx, a, { op: 'stopTask', value: 'nope' }), (e: Error & { status?: number }) => e.status === 404)
  assert.deepEqual([x.stops(0), x.stops(1)], [[], []])
  assert.deepEqual(await control(x.ctx, a, { op: 'stopTask', value: 'one' }), { ok: true, applied: 'now' })
  assert.deepEqual([x.stops(0), x.stops(1)], [['one'], []])
  over.open()
  await waitFor(() => !runningTasks(x.get(b)).length)
  assert.deepEqual(await control(x.ctx, b, { op: 'stopTask', value: 'two' }), { ok: true, applied: 'now' })
  assert.deepEqual(x.stops(1), [])
}))

test('a session that ended has nothing running: its tasks settle with the process', () => live([[init(), bash('one'), fgStarted('f', 'call-f')]], async (x) => {
  const id = await x.start()
  await waitFor(() => runningTasks(x.get(id)).length === 2)
  await stop(x.ctx, id)
  assert.equal(runningTasks(x.get(id)).length, 0)
}))

test('a server restart leaves nothing running on any record, live or not: the processes went with the server', () => live([], async (x) => {
  const agentId = x.ctx.agents.ensureMain().id
  const left = (live: boolean): Rec => newRec(agentId, '/tmp/none', { origin: 'user', state: 'idle', live, tasks: [{ id: 'c', description: 'dev server', status: 'running', kind: 'local_bash', at: 1 }, { id: 'a', description: 'dig', status: 'running', kind: 'local_agent', at: 1 }] })
  const recs = [left(true), left(false)]
  for (const r of recs) sessions(x.ctx).put(r)
  assert.deepEqual(recs.map((r) => runningTasks(x.get(r.id)).length), [2, 2])
  recoverQuick(x.ctx)
  assert.deepEqual(recs.map((r) => runningTasks(x.get(r.id)).length), [0, 0])
}))

test('POST /api/tasks/:id/cancel refuses work of another chat when the caller names its own', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const cancel = (id: string, q = '') => app.request(`/api/tasks/${id}/cancel${q}`, { method: 'POST', headers: { authorization: 'Bearer tok' } })
    const { task } = ctx.tasks.start('bot-a', 'subagent', 'dig', undefined, { sessionId: 's1' })
    assert.equal((await cancel(task.id, '?agentId=bot-b')).status, 404)
    assert.equal((await cancel(task.id, '?agentId=bot-a&sessionId=s2')).status, 404)
    assert.equal(ctx.tasks.get(task.id)!.status, 'running')
    assert.deepEqual(await (await cancel(task.id, '?agentId=bot-a&sessionId=s1')).json(), { cancelled: true })
    assert.equal(ctx.tasks.get(task.id)!.status, 'cancelled')
  } finally { cleanup() }
})
