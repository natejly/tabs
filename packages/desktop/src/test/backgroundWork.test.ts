import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { CodeEvent, CodeTask, Task } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { countsOf, followLog, newestOf, oneLine, stopOf, waitingLine, type WorkKind } from '../renderer/src/lib/backgroundWork'
import { runsOf, workerItems, workerRuns } from '../renderer/src/plugins/workers/items'
import { callOf, backgroundItems, workKind } from '../renderer/src/plugins/claude-code/tab/backgroundItems'

const of = (n: Partial<Record<WorkKind, number>>) => Object.entries(n).flatMap(([kind, k]) => Array.from({ length: k! }, () => ({ kind: kind as WorkKind })))

test('the wording counts each kind, singular and plural, with "and" before the last and no comma there', () => {
  assert.equal(waitingLine(of({ monitor: 2, agent: 8, command: 1 })), 'Waiting on 8 subagents, 1 command and 2 monitors')
  assert.equal(waitingLine(of({ agent: 1 })), 'Waiting on 1 subagent')
  assert.equal(waitingLine(of({ command: 2, agent: 1 })), 'Waiting on 1 subagent and 2 commands')
  assert.equal(countsOf(of({ task: 1, workflow: 1, monitor: 1 })), '1 monitor, 1 workflow and 1 background task')
  assert.equal(countsOf(of({ task: 3, workflow: 2 })), '2 workflows and 3 background tasks')
  assert.equal(waitingLine([]), '')
})

test('the newest is the one that began last; with equal or no times, the last reported', () => {
  assert.equal(newestOf([{ n: 'a', startedAt: 5 }, { n: 'b', startedAt: 9 }, { n: 'c', startedAt: 7 }])!.n, 'b')
  assert.equal(newestOf([{ n: 'a' }, { n: 'b' }] as { n: string; startedAt?: number }[])!.n, 'b')
  assert.equal(newestOf([]), undefined)
  assert.equal(oneLine('  cd /x &&\tls\nrm -rf y'), 'cd /x && ls')
})

test('kinds come from the task types Claude Code sends; an unknown one is a background task', () => {
  const kinds: [Partial<CodeTask>, WorkKind][] = [
    [{ kind: 'local_agent' }, 'agent'], [{ kind: 'remote_agent' }, 'agent'], [{ kind: 'in_process_teammate' }, 'agent'], [{ kind: 'local_bash' }, 'command'], [{ kind: 'local_bash', monitor: true }, 'monitor'],
    [{ kind: 'monitor_mcp' }, 'monitor'], [{ kind: 'monitor_ws' }, 'monitor'], [{ kind: 'local_workflow' }, 'workflow'], [{ workflow: '' }, 'workflow'], [{ kind: 'dream' }, 'task'], [{ kind: 'mcp_task' }, 'task'], [{}, 'task'],
  ]
  for (const [k, want] of kinds) assert.equal(workKind(k), want, JSON.stringify(k))
})

let seq = 0
const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++seq, at: seq * 1000, ...e }) as unknown as CodeEvent
const call = (id: string, description: string, input: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ev({ kind: 'tool_use', id, name: 'Agent', input: { description, ...input }, ...extra })
const launched = (id: string) => ev({ kind: 'tool_result', toolUseId: id, tail: 'Async agent launched successfully.', isError: false })
const task = (id: string, o: Partial<CodeTask> = {}): CodeTask => ({ id, description: id, status: 'running', kind: 'local_bash', at: 1, ...o })
const read = (tasks: CodeTask[], events: CodeEvent[] = [], over: Record<string, unknown> = {}) => backgroundItems({ live: true, model: 'claude-opus-5-5', tasks, ...over } as never, events)
const short = (l: ReturnType<typeof read>) => l.map((i) => `${i.kind}:${i.id}`)

test('one agent seen as a tool row and as a task is one item, with its model, and opens by its call', () => {
  const events = [call('A', 'Fix the ring', { model: 'claude-sonnet-5-5' }), launched('A'), ev({ kind: 'result' })]
  const [a, ...rest] = read([task('t1', { kind: 'local_agent', description: 'Fix the ring', toolUseId: 'A', startedAt: 42 })], events)
  assert.equal(rest.length, 0)
  assert.deepEqual(a, { id: 't1', kind: 'agent', label: 'Fix the ring', startedAt: 42, note: 'Sonnet 5.5', opens: true, shows: true })
  assert.equal(callOf({ tasks: [task('t1', { toolUseId: 'A' })] }, 't1'), 'A')
  assert.deepEqual(short(read([task('t1', { kind: 'local_agent', toolUseId: 'A', status: 'completed' })], events)), [], 'its task ended: the launch in the transcript does not bring it back')
})

test('an agent whose task never came is still counted from its launch, but nothing can stop it; an unlinked agent task is not added to it', () => {
  const events = [call('A', 'one'), launched('A'), call('B', 'two'), launched('B')]
  const only = read([], events)
  assert.deepEqual(only.map((i) => [i.id, i.label, i.fixed]), [['A', 'one', true], ['B', 'two', true]])
  assert.equal(read([task('t1', { kind: 'local_agent' })], events).length, 2)
})

test('foreground work, housekeeping and to-do entries are not background work', () => {
  assert.deepEqual(short(read([task('fg', { foreground: true }), task('h', { ambient: true }), task('todo', { kind: 'todo' }), task('ok')])), ['command:ok'])
  const waiting = [ev({ kind: 'tool_use', id: 'B', name: 'Bash', input: { command: 'npm test' } })]
  assert.deepEqual(read([task('b', { toolUseId: 'B' })], waiting), [], 'its call has no answer yet, so the turn waits for it')
  assert.equal(read([task('b', { toolUseId: 'B' })], [...waiting, ev({ kind: 'tool_result', toolUseId: 'B', tail: 'Command running in background', isError: false })]).length, 1)
  assert.deepEqual(read([], [call('A', 'blocking')]), [], 'a foreground agent is the turn itself')
})

test('a workflow stands for its own agents, however deep; an agent beside it and one whose workflow ended still count', () => {
  const tasks = [task('w', { kind: 'local_workflow', workflow: 'spec' }), task('a1', { kind: 'local_agent', parentId: 'w' }), task('deep', { parentId: 'a1' }), task('a2', { kind: 'local_agent' }), task('old', { workflow: 'x', status: 'completed' }), task('a3', { kind: 'local_agent', parentId: 'old' })]
  assert.deepEqual(short(read(tasks)), ['workflow:w', 'agent:a2', 'agent:a3'])
  assert.equal(read(tasks)[0]!.label, 'spec')
  assert.deepEqual(short(read([task('p', { kind: 'local_agent' }), task('c', { parentId: 'p' })])), ['agent:p', 'command:c'], 'a command an agent started is its own item')
})

test('nothing runs once the process is gone, and an engine that reports no tasks shows nothing', () => {
  assert.deepEqual(read([task('a')], [], { live: false }), [])
  assert.deepEqual(read(undefined as never, []), [])
  assert.deepEqual(read([], [call('A', 'x'), launched('A')], { pty: true }), [], 'a live terminal never says when an agent ended')
})

const job = (id: string, o: Partial<Task> = {}): Task => ({ id, agentId: 'a', kind: 'subagent', title: id, status: 'running', startedAt: 1, sessionId: 's1', ...o })
test('a Bot chat counts its own background workers: not one the turn waits for, another chat\'s, a coding session or a finished one', () => {
  const runs = workerRuns([job('w1', { startedAt: 5 }), job('sh', { kind: 'shell', startedAt: 9 }), job('old', { sessionId: undefined, startedAt: 2 }), job('fg', { foreground: true }), job('other', { sessionId: 's2' }), job('bot', { agentId: 'b' }), job('cli', { kind: 'cli' }), job('done', { status: 'done' })], 'a', 's1')
  assert.deepEqual(workerItems(runs).map((i) => [i.kind, i.id, !!i.opens]), [['agent', 'old', true], ['agent', 'w1', true], ['command', 'sh', false]])
  assert.equal(waitingLine(workerItems(runs)), 'Waiting on 2 subagents and 1 command')
})
test('a follow-up queued behind a worker is the same worker: one item, and a stop covers both runs', () => {
  const runs = workerRuns([job('w1', { worker: 'w1', startedAt: 1, stalledAt: 3, model: 'p:m' }), job('w2', { worker: 'w1', title: 'and then this', startedAt: 4, model: 'p:m' })], 'a')
  assert.deepEqual(workerItems(runs, { model: () => 'Sonnet 5.5' }), [{ id: 'w1', kind: 'agent', label: 'and then this', startedAt: 1, note: 'Stalled \u00b7 Sonnet 5.5', opens: true }])
  assert.deepEqual(runsOf(runs, 'w1').map((r) => r.id), ['w1', 'w2'])
})
test('a stop is read off the job itself: under way, then not confirmed, in any window and after a reload', () => {
  const stop = (o: Partial<Task>) => workerItems([job('sh', { kind: 'shell', ...o })])[0]!.stop
  assert.equal(stop({}), undefined)
  assert.equal(stop({ stoppingAt: 5 }), 'stopping')
  assert.equal(stop({ stoppingAt: 5, stopFailedAt: 6 }), 'unconfirmed')
  // `own`: what this row knows of its last press
  assert.equal(stopOf({ stop: 'stopping' }, 'failed'), 'stopping', 'ten seconds are over, but the server is still at it')
  assert.equal(stopOf({ stop: 'unconfirmed' }, 'stopping'), 'stopping', 'pressed again')
  assert.equal(stopOf({ stop: 'unconfirmed' }, 'failed'), 'unconfirmed')
  assert.deepEqual([stopOf({}, 'stopping'), stopOf({}, 'failed'), stopOf({})], ['stopping', 'failed', undefined], 'work that reports no stop: the press and the clock')
})

test('an open log follows the output: read again after each answer, a miss keeps what is shown, and closing it ends the reads', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const answers: (string | Error)[] = ['', 'line 1', new Error('offline'), 'line 1\nline 2'], seen: string[] = []
  let reads = 0
  const stop = followLog(() => { const a = answers[reads++]; return a instanceof Error ? Promise.reject(a) : Promise.resolve(a ?? 'too late') }, (text) => seen.push(text), 2000)
  const settled = () => new Promise((r) => setImmediate(r))
  await settled()
  assert.deepEqual(seen, ['No output yet'])
  for (let i = 0; i < 3; i++) { ctx.mock.timers.tick(2000); await settled() }
  assert.deepEqual([reads, seen], [4, ['No output yet', 'line 1', 'line 1\nline 2']])
  stop()
  ctx.mock.timers.tick(10_000); await settled()
  assert.equal(reads, 4)
  followLog(() => Promise.reject(new Error('gone')), (text) => seen.push(text))()
  let first = ''
  const off = followLog(() => Promise.reject(new Error('gone')), (text) => { first = text })
  await settled()
  assert.equal(first, 'Could not read the output')
  assert.equal(seen.length, 3, 'closed before the answer: nothing is drawn')
  off()
})

test('the row: mark, counts, the newest description, Details and Stop; empty it draws nothing but a silent status', async () => {
  registerHooks({ load: (url, c, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, c)) }) // the component brings its own styles
  const { BackgroundWork } = await import('../renderer/src/components/BackgroundWork')
  const stop = async () => undefined
  const row = html(createElement(BackgroundWork, { onStop: stop, items: [{ id: 'a', kind: 'agent', label: 'older', startedAt: 1 }, { id: 'c', kind: 'command', label: 'pnpm dev', startedAt: 2 }] }))
  assert.match(row, /Waiting on 1 subagent and 1 command/); assert.match(row, /bgwork-now[^>]*>pnpm dev</); assert.match(row, />Details</); assert.match(row, />Stop</)
  assert.match(row, /class="spinner sm" aria-hidden="true"/)
  assert.doesNotMatch(row, /<svg/, 'no icon of its own on the line')
  const none = html(createElement(BackgroundWork, { onStop: stop, items: [] }))
  assert.match(none, /role="status"/); assert.doesNotMatch(none, /bgwork-row|Stop|Details/)
  const fixed = html(createElement(BackgroundWork, { onStop: stop, items: [{ id: 'a', kind: 'agent', label: 'x', fixed: true }] }))
  assert.match(fixed, /data-testid="bgwork-stop"[^>]*disabled=""/)
  // a stop the server reports, with nothing pressed in this window
  const stopped = (...s: Partial<Task>[]) => html(createElement(BackgroundWork, { onStop: stop, items: workerItems(s.map((o, i) => job(`npm run dev ${i + 1}`, { kind: 'shell', startedAt: i, ...o }))) }))
  const going = stopped({ stoppingAt: 5 })
  assert.match(going, /Waiting on 1 command/); assert.match(going, /data-testid="bgwork-stop"[^>]*aria-disabled="true"[^>]*>.*Stopping</); assert.doesNotMatch(going, /bgwork-failed/)
  const unsure = stopped({ stoppingAt: 5, stopFailedAt: 6 })
  assert.match(unsure, /data-testid="bgwork-failed">May still be running: npm run dev 1</); assert.doesNotMatch(unsure, /aria-disabled="true"/); assert.match(unsure, />Stop</)
  assert.match(stopped({ stoppingAt: 5, stopFailedAt: 6 }, { stoppingAt: 5, stopFailedAt: 6 }), /May still be running: 2 commands</)
  assert.match(stopped({ stoppingAt: 5 }, {}), />Stop</, 'one of two is being stopped: the other still can be')
})
