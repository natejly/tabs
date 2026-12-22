// Failure follow-up: safe retries with a cap, no repeated side effects, duplicate events, restart, the owner's buttons, and the lines it never crosses.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { Entry, Task } from '@boathouse/protocol'
import { BudgetError, guardTiming, type BetaMessage, type StreamHandlers, type TurnRequest } from '../../claude.js'
import { ensureToken, loadConfig } from '../../config.js'
import { createCtx, type Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { ProviderError } from '../../providers/wire.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { done, init, installFake, newRec, say, setup } from '../claude-code/fakesdk.js'
import { sessions } from '../claude-code/store.js'
import { diagnoseTask, diagnoseTurn } from './classify.js'
import { act, env, mayAuto, POLICY, tick } from './engine.js'
import failures from './index.js'
import { cardId, issues, taskId, turnId, type Issue } from './store.js'

guardTiming.retryMs = 1 // the model client's own in-call retries, shrunk
guardTiming.scale = 0.001

type Block = ReturnType<typeof text>
/** A model that fails while `fail` is set, else answers with the next scripted blocks (default: "ok"). */
function flaky() {
  const st: { fail?: unknown; script: Block[][] } = { script: [] }
  const claude = new FakeClaude([])
  claude.stream = async (req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> => {
    claude.calls.push(req)
    if (st.fail) throw st.fail
    const content = st.script.shift() ?? [text('ok')]
    for (const b of content) if (b.type === 'text') { h.start('text'); h.delta('text', b.text) }
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' } as unknown as BetaMessage
  }
  return { claude, st }
}
const overloaded = () => new ProviderError('fake', 503, 'upstream down')

interface X { ctx: Ctx; root: string; main: string; sid: string; claude: FakeClaude; st: ReturnType<typeof flaky>['st']; pushes: { title?: string; message: string }[]; cleared: string[]; clock: { t: number }; counted: { n: number } }
const orig = { ...env }
function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, async () => {
    const { claude, st } = flaky()
    const counted = { n: 0 }
    const counter: PluginManifest = { id: 'counter', name: 'Counter', icon: 'x', version: '1.0.0', description: 'd', hot: ['count_it'], outbound: [], defaultEnabled: true, tools: [{ name: 'count_it', description: 'd', properties: {}, required: [], readOnly: true, summary: () => 's', run: async () => { counted.n++; return 'counted' } }] }
    const { ctx, root, cleanup } = makeCtx(claude, undefined, [counter])
    const a = ctx.agents.ensureMain()
    const pushes: X['pushes'] = [], cleared: string[] = [], clock = { t: 1_800_000_000_000 }
    Object.assign(env, orig, { now: () => clock.t, push: async (_c: Ctx, _a: string, m: { title?: string; message: string }) => void pushes.push(m), clearPush: async (_c: Ctx, id: string) => void cleared.push(id) })
    try { await fn({ ctx, root, main: a.id, sid: a.currentSessionId, claude, st, pushes, cleared, clock, counted }) } finally { Object.assign(env, orig); st.fail = undefined; await idle(ctx, a.id).catch(() => {}); cleanup() }
  })
}

const idle = (ctx: Ctx, id: string) => waitFor(() => !ctx.loop.isBusy(id) && !ctx.loop.hasActiveRun(id))
const get = (x: X, id = turnId(x.main, x.sid)): Issue | undefined => issues(x.ctx).get(id)
const cards = (x: X, id = turnId(x.main, x.sid)): Entry[] => x.ctx.tx.page(x.main, undefined, 500).filter((e) => e.body.kind === 'widget' && (e.body.data as { id?: string }).id === cardId(id))
const openCards = (x: X): string[] => x.ctx.inbox.open(x.main).filter((i) => i.pluginId === 'failures').map((i) => i.id)
const users = (x: X): number => x.ctx.msgs.load(x.sid).filter((m) => m.role === 'user').length
/** Send a message while the model is failing with `err`, and wait for the failure to be recorded. */
async function failTurn(x: X, err: unknown, messageId = 'm1'): Promise<Issue> {
  x.st.fail = err
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId, text: 'do the thing' })
  await waitFor(() => !!get(x))
  await idle(x.ctx, x.main)
  return get(x)!
}
/** Move the clock to the planned retry and run one pass. */
async function retryNow(x: X): Promise<void> {
  x.clock.t = get(x)!.retryAt!
  await tick(x.ctx, x.clock.t)
}
const failTask = (x: X, over: Partial<Task> & { result?: string } = {}, start: Parameters<Ctx['tasks']['start']>[4] = {}): Task => {
  const { task } = x.ctx.tasks.start(x.main, over.kind ?? 'shell', over.title ?? 'build', undefined, start)
  x.ctx.tasks.finish(task.id, 'failed', over.result ?? 'exit 1: boom', false) // no wake: these tests run no Bot turn for the job
  return x.ctx.tasks.get(task.id)!
}

// ---- diagnosis ----

test('diagnosis: only passing provider failures may be retried without the owner', () => {
  for (const c of ['overloaded', 'network', 'timeout', 'rate_limited']) assert.equal(diagnoseTurn(c, '').retry, 'auto', c)
  for (const c of ['auth', 'config', 'needs_unattended_model', 'budget', 'api_error', 'internal', undefined, 'something_new']) assert.equal(diagnoseTurn(c, '').retry, 'owner', String(c))
  for (const c of ['denials_stop', 'approvals_expired', 'refusal', 'max_tokens', 'loop_detected', 'round_limit']) assert.equal(diagnoseTurn(c, '').retry, 'never', c)
  assert.equal(diagnoseTurn('denials_stop', '').cause, 'denied')
  assert.equal(diagnoseTurn('budget', '').cause, 'budget')
  assert.equal(diagnoseTurn('plan_limit', 'usage limit reached').cause, 'limit')
})

test('diagnosis: a job is never retried by itself, and a denial or a cap is never read as a passing error', () => {
  assert.equal(diagnoseTask('API Error: 529 overloaded', 1, false).retry, 'owner') // a shell job may have changed something before it failed
  assert.equal(diagnoseTask('Provider kept failing after 5 tries', null, true).retry, 'auto') // a coding session: only its model call is repeated
  assert.equal(diagnoseTask('permission denied by the owner; 503 overloaded', 1, true).cause, 'denied')
  assert.equal(diagnoseTask('Spending cap reached (503)', 1, true).cause, 'budget')
  assert.equal(diagnoseTask('You hit your limit, resets 3pm', 1, true).cause, 'limit')
  assert.equal(diagnoseTask('server restarted', null, false).cause, 'interrupted')
  assert.equal(diagnoseTask('Process was killed (SIGKILL)', null, false).cause, 'killed')
  assert.match(diagnoseTask('boom', 2, false).why, /exit code 2/)
  for (const d of [diagnoseTask('x', 1, false), diagnoseTurn('auth', ''), diagnoseTurn('overloaded', '')]) assert.ok(d.why && d.next && d.label)
})

// ---- recovery ----

t('a turn that failed on a provider error is run again after a wait, and the answer closes the issue', async (x) => {
  const i = await failTurn(x, overloaded())
  assert.equal(i.status, 'open')
  assert.equal(i.cause, 'transient')
  assert.equal(i.failures, 1)
  assert.equal(i.retryAt, x.clock.t + POLICY.turnRetryMs[0]!)
  assert.deepEqual(openCards(x), []) // a retry is planned: the chat's error line is enough for now
  const calls = x.claude.calls.length
  await tick(x.ctx, x.clock.t + POLICY.turnRetryMs[0]! - 1)
  assert.equal(x.claude.calls.length, calls) // not before its time
  x.st.fail = undefined
  await retryNow(x)
  await waitFor(() => get(x)?.status === 'resolved')
  assert.equal(users(x), 1) // the same message was answered: nothing was sent twice
  assert.ok(x.ctx.tx.page(x.main).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'ok'))
  assert.ok(x.ctx.tx.page(x.main).some((e) => e.body.kind === 'notice' && /Trying again by itself \(1 of 3\)/.test(e.body.text)))
  assert.equal(x.pushes.length, 0) // fixed before the owner was ever bothered
  await tick(x.ctx, x.clock.t + 10 * 86_400_000)
  assert.equal(get(x), undefined) // closed issues are dropped after a week
})

t('a retry never runs a finished tool again', async (x) => {
  x.st.script = [[toolUse('tu1', 'count_it', {})]]
  let n = 0
  const stream = x.claude.stream.bind(x.claude)
  x.claude.stream = async (req, h) => { if (++n === 2) x.st.fail = overloaded(); return stream(req, h) } // the tool ran; the call after it fails
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm1', text: 'count once' })
  await waitFor(() => !!get(x))
  await idle(x.ctx, x.main)
  assert.equal(x.counted.n, 1)
  assert.equal(get(x)!.unanswered, true)
  x.st.fail = undefined
  await retryNow(x)
  await waitFor(() => get(x)?.status === 'resolved')
  assert.equal(x.counted.n, 1) // only the model call was made again
})

t('retries are capped with growing waits, then the owner gets one card with cause, attempts and next step', async (x) => {
  await failTurn(x, overloaded())
  const waits: number[] = []
  for (let k = 1; k <= POLICY.turnRetryMs.length; k++) {
    waits.push(get(x)!.retryAt! - x.clock.t)
    await retryNow(x)
    await waitFor(() => get(x)?.failures === k + 1)
    await idle(x.ctx, x.main)
  }
  assert.deepEqual(waits, POLICY.turnRetryMs)
  assert.ok(waits.every((w, k) => k === 0 || w > waits[k - 1]!))
  const i = get(x)!
  assert.equal(i.retries, 3)
  assert.equal(i.retryAt, undefined) // no fourth retry
  assert.equal(mayAuto(x.ctx, i), false)
  const calls = x.claude.calls.length
  await tick(x.ctx, x.clock.t)
  assert.equal(x.claude.calls.length, calls)
  assert.deepEqual(openCards(x), [cardId(i.id)])
  assert.equal(x.pushes.length, 1)
  assert.match(x.pushes[0]!.title!, /reply failed: the model provider had a problem/)
  assert.match(x.pushes[0]!.message, /overloaded or the connection dropped\. Failed 4 times \(3 automatic retries\)\. Tabs stopped retrying by itself\. Try again when you are ready\./)
  const d = cards(x)[0]!.body as { data: { actions: { id: string }[] } }
  assert.deepEqual(d.data.actions.map((a) => a.id), ['retry', 'snooze', 'snooze-day', 'dismiss'])
  assert.equal(users(x), 1)
})

// ---- what is never retried ----

t('a rejected sign-in, a spending cap and a denial are never run again by Tabs', async (x) => {
  const i = await failTurn(x, new ProviderError('fake', 401, 'bad key'))
  assert.equal(i.cause, 'auth')
  assert.equal(i.retryAt, undefined)
  const calls = x.claude.calls.length
  await tick(x.ctx, x.clock.t + 86_400_000)
  assert.equal(x.claude.calls.length, calls)
  assert.deepEqual(openCards(x), [cardId(i.id)]) // told at once: waiting will not fix it
  assert.match(x.pushes[0]!.message, /Sign in again in Settings/)
  // The cap: the retry Tabs would make goes through the same budget check, and a budget failure is not a passing error.
  failures.turnFailed!(x.ctx, { agentId: x.main, sessionId: x.sid, own: true, source: 'user', message: new BudgetError('cap').message, code: 'budget', messageId: 'm2', history: x.ctx.msgs.load(x.sid).length })
  assert.equal(get(x)!.cause, 'budget')
  assert.equal(get(x)!.retryAt, undefined)
  // A denial: no retry planned and the owner's Try again is refused too.
  failures.turnFailed!(x.ctx, { agentId: x.main, sessionId: x.sid, own: true, source: 'user', message: 'Stopped after repeated denials', code: 'denials_stop', messageId: 'm3', history: x.ctx.msgs.load(x.sid).length })
  assert.equal(get(x)!.cause, 'denied')
  assert.equal(get(x)!.retryAt, undefined)
  await assert.rejects(act(x.ctx, i.id, 'retry'), /cannot be run again/)
  assert.equal(x.claude.calls.length, calls)
})

t('Ask first, Stop all and a stale plan all keep Tabs from retrying', async (x) => {
  x.ctx.settings.put({ autonomy: 'careful' }, 'owner')
  const i = await failTurn(x, overloaded())
  assert.equal(i.retryAt, undefined) // "Ask first": the owner decides
  x.ctx.settings.put({ autonomy: 'high' }, 'owner')
  failures.turnFailed!(x.ctx, { agentId: x.main, sessionId: x.sid, own: true, source: 'user', message: 'overloaded', code: 'overloaded', messageId: 'again', history: x.ctx.msgs.load(x.sid).length })
  assert.ok(get(x)!.retryAt)
  const calls = x.claude.calls.length
  x.st.fail = undefined
  // Stop all after the retry was planned: it is dropped and stays dropped after Resume.
  x.ctx.settings.setHalted(true)
  assert.equal(failures.halt!(x.ctx), 1)
  x.ctx.settings.setHalted(false)
  await tick(x.ctx, x.clock.t + 3600_000)
  assert.equal(x.claude.calls.length, calls)
  assert.equal(get(x)!.status, 'open') // still visible
  assert.equal(get(x)!.noAuto, true)
  assert.deepEqual(openCards(x), [cardId(i.id)])
})

t('a retry planned long ago is dropped, not run late', async (x) => {
  await failTurn(x, overloaded())
  x.st.fail = undefined
  const calls = x.claude.calls.length
  x.clock.t = get(x)!.retryAt! + POLICY.staleMs + 1 // the app was off, or the Bot was busy, for a long time
  await tick(x.ctx, x.clock.t)
  assert.equal(x.claude.calls.length, calls)
  assert.equal(get(x)!.status, 'open')
  assert.deepEqual(openCards(x), [cardId(get(x)!.id)])
})

t('the loop refuses to run a turn again once the chat has moved on, is busy or is stopped', async (x) => {
  const i = await failTurn(x, overloaded())
  x.st.fail = undefined
  assert.equal(x.ctx.loop.retryUnanswered(x.main, 'user', i.history! + 1), undefined) // not the history that failed
  x.ctx.settings.setHalted(true)
  assert.equal(x.ctx.loop.retryUnanswered(x.main, 'user', i.history!), undefined)
  x.ctx.settings.setHalted(false)
  // The chat moved on (something was added after the failure): the planned retry starts nothing and goes to the owner.
  x.ctx.msgs.append(x.sid, { role: 'assistant', content: [{ type: 'text', text: 'the owner got an answer another way' }] })
  x.ctx.msgs.append(x.sid, { role: 'user', content: [{ type: 'text', text: 'something else' }] })
  const calls = x.claude.calls.length
  await retryNow(x)
  assert.equal(x.claude.calls.length, calls)
  assert.equal(get(x)!.retryAt, undefined)
  await assert.rejects(act(x.ctx, i.id, 'retry'), /cannot be run again/) // nothing left that is safe to run
})

// ---- cancelled work ----

t('Stop on the chat cancels the failure for good: no retry, no card, no reminder', async (x) => {
  await failTurn(x, overloaded())
  x.st.fail = undefined
  const calls = x.claude.calls.length
  failures.onInterrupt!(x.ctx, { agentId: x.main, sessionId: x.sid })
  assert.equal(get(x)!.status, 'cancelled')
  await tick(x.ctx, x.clock.t + 86_400_000)
  assert.equal(x.claude.calls.length, calls)
  assert.deepEqual(openCards(x), [])
  assert.equal(x.pushes.length, 0)
  await assert.rejects(act(x.ctx, get(x)!.id, 'retry'), /already closed/)
})

t('Stop all during a turn is the owner\'s stop, not a failure', async (x) => {
  failures.turnFailed!(x.ctx, { agentId: x.main, sessionId: x.sid, own: true, source: 'user', message: 'Tabs is stopped', code: 'halted', history: 1 })
  assert.equal(get(x), undefined)
})

t('a cancelled job closes its issue and a new run of it is not started by Tabs', async (x) => {
  const task = failTask(x)
  const id = taskId(task)
  assert.equal(get(x, id)!.status, 'open')
  const again = x.ctx.tasks.start(x.main, 'shell', 'build').task
  assert.equal(get(x, id)!.status, 'retrying') // the Bot started it again
  x.ctx.tasks.cancel(again.id)
  assert.equal(get(x, id)!.status, 'cancelled')
  await tick(x.ctx, x.clock.t + 7 * 86_400_000 - 1)
  assert.deepEqual(openCards(x), [])
  assert.equal(x.pushes.length, 0)
  assert.equal(x.ctx.tasks.list(x.main).filter((j) => j.status === 'running').length, 0)
})

// ---- duplicate events ----

t('the same failure reported twice is counted once', async (x) => {
  const e = { agentId: x.main, sessionId: x.sid, own: true, source: 'user' as const, message: 'bad key', code: 'auth', messageId: 'm1', history: 3 }
  failures.turnFailed!(x.ctx, e)
  failures.turnFailed!(x.ctx, e)
  assert.equal(get(x)!.failures, 1)
  const task = failTask(x)
  failures.taskEvent!(x.ctx, { event: 'failed', task })
  failures.taskEvent!(x.ctx, { event: 'failed', task })
  assert.equal(get(x, taskId(task))!.failures, 1)
  assert.equal(issues(x.ctx).list().length, 2)
  await tick(x.ctx, x.clock.t + POLICY.taskGraceMs)
  await tick(x.ctx, x.clock.t + POLICY.taskGraceMs)
  assert.equal(x.pushes.length, 2) // one each
  assert.equal(cards(x).length, 1)
})

// ---- jobs ----

t('a failed job is never run again by Tabs; a repeat counts up and tells the Bot to change course', async (x) => {
  const first = failTask(x)
  const id = taskId(first)
  const i = get(x, id)!
  assert.equal(i.kind, 'task')
  assert.equal(i.retryAt, undefined)
  assert.equal(i.notifyAt, x.clock.t + POLICY.taskGraceMs) // the Bot is woken with the failure and gets first go
  await tick(x.ctx, x.clock.t + POLICY.taskGraceMs - 1)
  assert.deepEqual(openCards(x), [])
  const second = x.ctx.tasks.start(x.main, 'shell', 'build').task
  x.ctx.tasks.finish(second.id, 'failed', 'exit 1: boom', false)
  assert.equal(get(x, id)!.failures, 2)
  const third = { ...second, id: 'third' }
  const note = failures.taskEvent!(x.ctx, { event: 'failed', task: third })
  assert.match(String(note), /failed 3 times\. Do not start it again unchanged/)
  assert.equal(failures.taskEvent!(x.ctx, { event: 'failed', task: { ...first, id: 'other', title: 'lint' } }), undefined) // a first failure adds nothing to the wake
  await tick(x.ctx, x.clock.t + POLICY.taskGraceMs)
  assert.ok(openCards(x).includes(cardId(id)))
  const d = cards(x, id)[0]!.body as { data: { title: string; summary: string; actions: { id: string }[] } }
  assert.match(d.data.title, /Job "build" failed: it ended with an error/)
  assert.match(d.data.summary, /Failed 3 times\./)
  assert.deepEqual(d.data.actions.map((a) => a.id), ['investigate', 'snooze', 'snooze-day', 'dismiss']) // no Try again: it may have changed something
  await assert.rejects(act(x.ctx, id, 'retry'), /cannot be run again/)
  assert.equal(x.ctx.tasks.list(x.main).filter((j) => j.status === 'running').length, 0)
})

t('a job that later finishes, or that the Bot dealt with, is resolved and its card closed', async (x) => {
  const a = failTask(x)
  await tick(x.ctx, x.clock.t + POLICY.taskGraceMs)
  assert.deepEqual(openCards(x), [cardId(taskId(a))])
  const again = x.ctx.tasks.start(x.main, 'shell', 'build').task
  x.ctx.tasks.finish(again.id, 'done', 'ok', false)
  assert.equal(get(x, taskId(a))!.status, 'resolved')
  assert.deepEqual(openCards(x), [])
  assert.equal(x.cleared.length, 1)
  const b = failTask(x, { title: 'deploy docs' })
  failures.turnDone!(x.ctx, { agentId: x.main, source: 'task', text: 'I could not finish', messageId: 'w0', messageText: '[Background shell task "deploy docs" failed]', outcome: 'partial' })
  assert.equal(get(x, taskId(b))!.status, 'open') // the Bot tried and did not finish
  failures.turnDone!(x.ctx, { agentId: x.main, source: 'user', text: 'hi', messageId: 'u1', messageText: 'about "deploy docs"' })
  assert.equal(get(x, taskId(b))!.status, 'open') // an unrelated chat turn settles nothing
  failures.turnDone!(x.ctx, { agentId: x.main, source: 'task', text: 'It failed because of X; I told the owner.', messageId: 'w1', messageText: '[Background shell task "deploy docs" failed]' })
  assert.equal(get(x, taskId(b))!.status, 'resolved')
  await tick(x.ctx, x.clock.t + 86_400_000)
  assert.equal(x.pushes.length, 1) // only the first job's card; nothing after either was resolved
})

// ---- coding sessions ----

t('a coding session whose provider kept failing is resumed with a cap; a limit, a stop or Stop all never is', async (x) => {
  const rec = { id: 's1', state: 'failed', cwd: '/repo', sdkSessionId: 'sdk' as string | undefined }
  const resumed: string[] = []
  Object.assign(env, { codeSession: async () => rec, resumeSession: async (_c: Ctx, id: string) => { resumed.push(id); rec.state = 'running'; return undefined } })
  const fail = (result: string) => { rec.state = 'failed'; return failTask(x, { kind: 'cli', title: 'fix login', result }, { handle: 'claude-code:s1' }) }
  const id = taskId(fail('Provider kept failing after 5 tries'))
  assert.equal(get(x, id)!.kind, 'coding')
  assert.equal(get(x, id)!.retryAt, x.clock.t + POLICY.codingRetryMs[0]!)
  await retryCoding(x, id)
  assert.deepEqual(resumed, ['s1'])
  assert.equal(get(x, id)!.status, 'retrying')
  await tick(x.ctx, x.clock.t) // still running: nothing more happens
  assert.deepEqual(resumed, ['s1'])
  // It keeps failing: three resumes in all, further apart each time, then the owner.
  for (let k = 2; k <= 3; k++) { fail('API Error: 529 overloaded'); assert.equal(get(x, id)!.retryAt, x.clock.t + POLICY.codingRetryMs[k - 1]!); await retryCoding(x, id) }
  fail('API Error: 529 overloaded')
  assert.equal(get(x, id)!.retryAt, undefined)
  assert.equal(resumed.length, 3)
  await tick(x.ctx, x.clock.t)
  assert.deepEqual(openCards(x), [cardId(id)])
  assert.match(x.pushes[0]!.message, /Failed 4 times \(3 automatic retries\)/)
  // The owner's Try again goes through the same runner; then the session's turn ends well.
  await act(x.ctx, id, 'retry')
  assert.equal(resumed.length, 4)
  rec.state = 'idle'
  await tick(x.ctx, x.clock.t)
  assert.equal(get(x, id)!.status, 'resolved')
  assert.deepEqual(openCards(x), [])
  // A usage limit is not a passing error, and a stopped session is cancelled work.
  assert.equal(get(x, taskId(fail('You hit your usage limit')))!.retryAt, undefined)
  rec.state = 'stopped'
  await tick(x.ctx, x.clock.t)
  assert.equal(get(x, id)!.status, 'cancelled')
  // Under Stop all nothing is planned.
  x.ctx.settings.setHalted(true)
  assert.equal(get(x, taskId(fail('Provider kept failing after 5 tries')))!.retryAt, undefined)
  assert.equal(resumed.length, 4)
})
async function retryCoding(x: X, id: string): Promise<void> {
  x.clock.t = get(x, id)!.retryAt!
  await tick(x.ctx, x.clock.t)
}

t('a coding session the runner refuses to resume goes to the owner instead of being tried again', async (x) => {
  Object.assign(env, { codeSession: async () => ({ id: 's1', state: 'failed', cwd: '/repo', sdkSessionId: 'sdk' }), resumeSession: async () => { throw new Error('Not resumed: another session is running in that worktree') } })
  const id = taskId(failTask(x, { kind: 'cli', title: 'fix login', result: 'Provider kept failing after 5 tries' }, { handle: 'claude-code:s1' }))
  await retryCoding(x, id)
  assert.equal(get(x, id)!.retryAt, undefined)
  assert.equal(get(x, id)!.noAuto, true)
  assert.deepEqual(openCards(x), [cardId(id)])
})

t('the coding plugin is asked through its own serve hook: a real session is continued once and its good turn closes the issue', async (x) => {
  setup(x.ctx, x.root)
  const fake = installFake([[init('sdk-1'), say('carrying on'), done()]])
  try {
    const rec = newRec(x.main, x.root, { state: 'failed', sdkSessionId: '11111111-2222-3333-4444-555555555555' })
    sessions(x.ctx).put(rec)
    const task: Task = { id: 't1', agentId: x.main, kind: 'cli', title: rec.title, status: 'failed', startedAt: 1, handle: `claude-code:${rec.id}`, result: 'Provider kept failing after 5 tries' }
    failures.taskEvent!(x.ctx, { event: 'failed', task })
    const id = taskId(task)
    assert.equal(get(x, id)!.ref, rec.id)
    await retryCoding(x, id)
    assert.equal(fake.fakes.length, 1) // the runner started it, with the coding plugin's own ctx
    assert.equal(get(x, id)!.retries, 1)
    await waitFor(() => { const st = sessions(x.ctx).get(rec.id)?.state; return st === 'idle' || st === 'waiting' || get(x, id)?.status === 'resolved' })
    await tick(x.ctx, x.clock.t)
    assert.equal(get(x, id)!.status, 'resolved')
    assert.equal(fake.fakes.length, 1)
    // A session that is gone is cancelled work, not something to keep announcing.
    const gone: Task = { ...task, id: 't2', handle: 'claude-code:no-such-session', result: 'boom' }
    failures.taskEvent!(x.ctx, { event: 'failed', task: gone })
    await tick(x.ctx, x.clock.t)
    assert.equal(get(x, taskId(gone))!.status, 'cancelled')
    assert.equal(x.pushes.length, 0)
  } finally { fake.restore() }
})

// ---- reminders and the owner's buttons ----

t('reminders come at growing gaps, then stop; the card stays until it is resolved', async (x) => {
  const i = await failTurn(x, new ProviderError('fake', 401, 'bad key'))
  await tick(x.ctx, x.clock.t)
  assert.equal(x.pushes.length, 1)
  let at = x.clock.t
  for (let k = 0; k < POLICY.followUpMs.length; k++) {
    await tick(x.ctx, at + POLICY.followUpMs[k]! - 1)
    assert.equal(x.pushes.length, k + 1) // not early
    at += POLICY.followUpMs[k]!
    await tick(x.ctx, at)
    assert.equal(x.pushes.length, k + 2)
    assert.match(x.pushes[k + 1]!.message, /^Still not resolved\./)
    assert.deepEqual(openCards(x), [cardId(i.id)]) // one open card: the older ones were closed
  }
  assert.ok(POLICY.followUpMs.every((g, k) => k === 0 || g > POLICY.followUpMs[k - 1]!))
  await tick(x.ctx, at + 365 * 86_400_000)
  assert.equal(x.pushes.length, POLICY.followUpMs.length + 1) // no more reminders
  assert.deepEqual(openCards(x), [cardId(i.id)]) // still visible
  // The owner fixes the key and sends again: the next good turn resolves it.
  x.st.fail = undefined
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'try now' })
  await waitFor(() => get(x)?.status === 'resolved')
  assert.deepEqual(openCards(x), [])
  assert.equal(x.cleared.length, 1)
})

t('snooze holds reminders until its time, dismiss ends them, and both work from the card', async (x) => {
  const i = await failTurn(x, new ProviderError('fake', 401, 'bad key'))
  await tick(x.ctx, x.clock.t)
  assert.equal(await x.ctx.inbox.act(cardId(i.id), 'snooze-day'), true)
  assert.deepEqual(openCards(x), [])
  assert.equal(get(x)!.snoozedUntil, x.clock.t + 24 * 3600_000)
  await tick(x.ctx, x.clock.t + 5 * 3600_000) // past the 1 h and 4 h reminders
  assert.equal(x.pushes.length, 1)
  assert.deepEqual(openCards(x), [])
  await tick(x.ctx, x.clock.t + 24 * 3600_000)
  assert.equal(x.pushes.length, 2)
  assert.deepEqual(openCards(x), [cardId(i.id)])
  assert.equal(await x.ctx.inbox.act(cardId(i.id), 'dismiss'), true)
  assert.equal(get(x)!.status, 'dismissed')
  await tick(x.ctx, x.clock.t + 30 * 86_400_000 - 1)
  assert.equal(x.pushes.length, 2)
  assert.deepEqual(openCards(x), [])
  assert.equal(await x.ctx.inbox.act(cardId(i.id), 'dismiss'), false) // a second tap does nothing
})

t('the owner\'s Try again runs the same unanswered message through the loop, once', async (x) => {
  const i = await failTurn(x, new ProviderError('fake', 401, 'bad key'))
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  const calls = x.claude.calls.length
  assert.equal(await x.ctx.inbox.act(cardId(i.id), 'retry'), true)
  await waitFor(() => get(x)?.status === 'resolved')
  await idle(x.ctx, x.main)
  assert.equal(x.claude.calls.length, calls + 1)
  assert.equal(users(x), 1)
  assert.equal(get(x)!.retries, 0) // the owner's try is not one of Tabs' three
  await assert.rejects(act(x.ctx, i.id, 'retry'), /already closed/)
})

t('the list and the buttons are reachable over HTTP', async (x) => {
  const i = await failTurn(x, new ProviderError('fake', 401, 'bad key'))
  await tick(x.ctx, x.clock.t)
  const app = createApp(x.ctx, ensureToken(x.root))
  const h = { authorization: `Bearer ${ensureToken(x.root)}` }
  const list = (await (await app.request('/api/failures', { headers: h })).json()) as { items: { id: string; status: string; failures: number; why: string; next: string }[] }
  assert.deepEqual(list.items.map((it) => [it.id, it.status, it.failures]), [[i.id, 'open', 1]])
  assert.ok(list.items[0]!.why && list.items[0]!.next)
  assert.equal((await app.request(`/api/failures/${encodeURIComponent(i.id)}/explode`, { method: 'POST', headers: h })).status, 404)
  assert.equal((await app.request(`/api/failures/${encodeURIComponent(i.id)}/dismiss`, { method: 'POST', headers: h })).status, 200)
  assert.equal(get(x)!.status, 'dismissed')
  assert.deepEqual(openCards(x), []) // the card closed with it
  assert.equal((await app.request(`/api/failures/${encodeURIComponent(i.id)}/dismiss`, { method: 'POST', headers: h })).status, 409)
  assert.equal((await app.request('/api/failures', { method: 'GET' })).status, 401)
})

// ---- restart ----

t('a restart neither loses an open failure nor announces it twice, and does not run an interrupted retry again', async (x) => {
  const i = await failTurn(x, new ProviderError('fake', 401, 'bad key'))
  await tick(x.ctx, x.clock.t)
  const job = failTask(x)
  assert.equal(x.pushes.length, 1)
  assert.equal(cards(x).length, 1)
  // A retry that was in flight when the server died is left marked as running.
  issues(x.ctx).put({ ...i, id: 'turn:ghost:s', subject: 'Ghost reply', label: 'the model provider had a problem', status: 'retrying', cause: 'transient', retryRule: 'auto', retries: 1, retryStartedAt: x.clock.t, notifyAt: undefined, notifiedAt: undefined, followUpAt: undefined })
  // Restart: a new server on the same data folder.
  x.ctx.tasks.stop(); x.ctx.plugins.stop(); x.ctx.scheduler.stop(); x.ctx.db.close()
  const fakebox: PluginManifest = { id: 'fakebox', name: 'Fake box', icon: 'terminal', version: '1.0.0', description: 'Test sandbox', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, provides: [{ slot: 'sandbox', id: 'fake', label: 'Fake', impl: new FakeBox() }] }
  const ctx2 = createCtx({ claude: x.claude, cfg: loadConfig({}, x.root), plugins: [fakebox], slotDefaults: { sandbox: 'fake', retrieval: 'keyword' } })
  const y: X = { ...x, ctx: ctx2 }
  try {
    assert.ok(fs.existsSync(x.root))
    ctx2.inbox.reconcile()
    assert.equal(get(y)!.status, 'open')
    assert.equal(get(y)!.failures, 1)
    assert.equal(cards(y).length, 1) // the same card, not a second one
    assert.deepEqual(openCards(y), [cardId(i.id)])
    const calls = x.claude.calls.length
    await tick(ctx2, x.clock.t)
    await tick(ctx2, x.clock.t + 1000)
    assert.equal(x.pushes.filter((p) => /sign-in was rejected/.test(p.title ?? '')).length, 1) // nothing announced again
    assert.equal(x.claude.calls.length, calls) // the retry that was in flight is not started again
    assert.equal(get(y, 'turn:ghost:s')!.status, 'open')
    assert.equal(get(y, 'turn:ghost:s')!.noAuto, true)
    assert.equal(x.pushes.filter((p) => /Ghost reply/.test(p.title ?? '')).length, 1) // it goes to the owner instead, once
    // The job's card comes at its own time, once, and the first reminder of the reply still comes on schedule.
    await tick(ctx2, x.clock.t + POLICY.followUpMs[0]!)
    assert.equal(x.pushes.filter((p) => /Job "build"/.test(p.title ?? '')).length, 1)
    assert.equal(x.pushes.filter((p) => /sign-in was rejected/.test(p.title ?? '') && /^Still not resolved/.test(p.message)).length, 1)
    // The same failure reported again after the restart is still a duplicate.
    failures.taskEvent!(ctx2, { event: 'failed', task: job })
    assert.equal(get(y, taskId(job))!.failures, 1)
  } finally { ctx2.tasks.stop(); ctx2.plugins.stop(); ctx2.scheduler.stop(); ctx2.db.close() }
})
