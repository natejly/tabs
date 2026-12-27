import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { clearCheckpoint, saveCheckpoint } from '../../checkpoint.js'
import type { TurnRequest } from '../../claude.js'
import { kvSet } from '../../db.js'
import { Inbox } from '../../inbox.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import steerplan from './index.js'
import { STALE_ROUNDS, staleCheck } from './steer.js'

// The plan card stays true through a whole piece of work: live updates, long stretches without one, a failed turn, its retry, the end of a turn and a later one.
const steps = (s1 = 'in_progress', s2 = 'pending', s3 = 'pending') => [{ id: 's1', content: 'Find the problem set', status: s1 }, { id: 's2', content: 'Derive the answers', status: s2 }, { id: 's3', content: 'Save the file', status: s3 }]
const tail = (r: TurnRequest) => JSON.stringify(r.messages.at(-1)?.content)

const work: PluginManifest = {
  id: 'worktool', name: 'Work', icon: 'x', version: '1', description: 'work', hot: ['work_step'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'work_step', description: 'one piece of work', properties: { n: { type: 'number' } }, required: [], readOnly: true, summary: () => 'work', run: async (i) => `ok ${String((i as { n?: number }).n)}` }], // a different call and result each time: the loop's repeat guard is not what is tested
}
let n = 0
const workCall = () => [toolUse(`w${++n}`, 'work_step', { n })]

const setup = (script: ConstructorParameters<typeof FakeClaude>[0]) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, undefined, [work])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'worktool'] })
  const sid = () => m.ctx.agents.get(main.id)!.currentSessionId
  const entries = () => [...m.ctx.tx.page(main.id, undefined, 200, sid())]
  const cards = () => entries().filter((e): e is Entry & { body: Extract<Entry['body'], { kind: 'plan' }> } => e.body.kind === 'plan')
  const statuses = () => cards().at(-1)!.body.todos.map((t) => t.status).join(',')
  return { ...m, claude, main, sid, entries, cards, statuses }
}
const send = (s: ReturnType<typeof setup>, id: string, msg: string) => s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: id, text: msg, initiator: 'user' })
/** Starts a background job of this chat. */
const job = (s: ReturnType<typeof setup>, kind: 'shell' | 'subagent' = 'shell') => s.ctx.tasks.start(s.main.id, kind, 'Build the site', undefined, { sessionId: s.sid(), homeAgentId: s.main.id }).task.id

test('live: each todo_write shows on the one card at once, while the turn is still running', async () => {
  const seen: string[] = []
  let s!: ReturnType<typeof setup>
  const look = (next: () => ReturnType<typeof workCall>) => () => { seen.push(s.statuses()); return next() }
  s = setup([
    [toolUse('p1', 'todo_write', { todos: steps() })],
    look(workCall),
    look(() => [toolUse('p2', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })]),
    look(workCall),
    look(() => [toolUse('p3', 'todo_write', { todos: steps('completed', 'completed', 'in_progress') })]),
    look(() => [toolUse('p4', 'todo_write', { todos: steps('completed', 'completed', 'completed') })]),
    look(() => [text('All three are done.')]),
  ])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    assert.deepEqual(seen, [
      'in_progress,pending,pending', 'in_progress,pending,pending',
      'completed,in_progress,pending', 'completed,in_progress,pending',
      'completed,completed,in_progress', 'completed,completed,completed',
    ])
    assert.equal(s.cards().length, 1, 'one card, updated in place')
  } finally { s.cleanup() }
})

test('stall: many tool rounds with the plan untouched ask for an update once, then back off; nothing is marked for the Bot', async () => {
  const reqs: TurnRequest[] = []
  const keep = (next: () => ReturnType<typeof workCall>) => (req: TurnRequest) => { reqs.push(req); return next() }
  const rounds = STALE_ROUNDS + 3
  const s = setup([
    [toolUse('p1', 'todo_write', { todos: steps() })],
    ...Array.from({ length: rounds }, () => keep(workCall)),
    keep(() => [toolUse('p2', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })]),
    keep(workCall),
    keep(() => [text('Still on it, shall I carry on?')]),
  ])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    const asked = reqs.map((r) => /tool rounds without changing your plan/.test(tail(r)))
    assert.equal(asked.filter(Boolean).length, 1, 'asked once in the stretch, not at every round')
    const at = asked.indexOf(true)
    assert.equal(at, STALE_ROUNDS, 'after STALE_ROUNDS rounds with no change') // reqs[0] follows the todo_write round
    assert.match(tail(reqs[at]!), /s1 \[in_progress\] Find the problem set/)
    assert.doesNotMatch(tail(reqs[at + 1]!), /plan-check/)
    assert.equal(s.statuses(), 'completed,in_progress,pending', 'only what the Bot wrote')
    assert.equal(s.cards().length, 1)
  } finally { s.cleanup() }
})

test('stall: a plan from an earlier turn that a long later turn never touches is asked about too', async () => {
  const reqs: TurnRequest[] = []
  const s = setup([
    [toolUse('p1', 'todo_write', { todos: steps() })],
    [text('Shall I start?')],
    ...Array.from({ length: STALE_ROUNDS + 2 }, () => (req: TurnRequest) => { reqs.push(req); return workCall() }),
    (req: TurnRequest) => { reqs.push(req); return [text('Looked around. Anything else?')] },
  ])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    await send(s, 'u2', 'yes, start')
    await s.ctx.loop.idle(s.main.id)
    assert.match(tail(reqs[0]!), /open-plan/, 'the new turn starts with the open plan')
    assert.equal(reqs.filter((r) => /tool rounds without changing your plan/.test(tail(r))).length, 1)
    assert.equal(s.statuses(), 'in_progress,pending,pending', 'rounds passing complete nothing')
  } finally { s.cleanup() }
})

test('stall: at most three asks a turn, 6, 12 and 24 rounds apart, each a few short lines however long the plan is; an update starts the count again', () => {
  const s = setup([])
  try {
    const todos = (first: string) => Array.from({ length: 12 }, (_, i) => ({ id: `s${i + 1}`, content: `${i + 1} ${'x'.repeat(300)}`, status: i === 0 ? first : i === 8 ? 'in_progress' : 'pending' }))
    const card = s.ctx.tx.add(s.main.id, s.sid(), { kind: 'plan', todos: todos('pending') } as never)
    const run = (since: number, from: number, to: number) => { const at: number[] = [], notes: string[] = []; for (let r = from; r < to; r++) { const x = staleCheck(s.ctx, s.main.id, s.sid(), r, since); if (x) { at.push(r); notes.push(x) } } return { at, notes } }
    const one = run(1, 0, 200)
    assert.deepEqual(one.at, [6, 18, 42])
    for (const x of one.notes) assert.ok(x.length < 850, `${x.length} characters`)
    assert.match(one.notes[0]!, /\ns9 \[in_progress\]/, 'the running step is shown although it is far down the list')
    assert.match(one.notes[0]!, /\n\(7 more\)\n/)
    assert.deepEqual(run(2, 0, 5).at, [], 'a new turn')
    s.ctx.tx.update(card.entryId, { todos: todos('completed') } as never)
    assert.deepEqual(run(2, 5, 12).at, [11], 'six rounds after the update, not after the turn began')
    s.ctx.tx.update(card.entryId, { todos: todos('completed').map((t) => ({ ...t, status: 'completed' })) } as never)
    assert.deepEqual(run(3, 0, 50).at, [], 'a finished plan is never asked about')
  } finally { s.cleanup() }
})

test('failure, retry, end of turn and a later turn: progress is kept and no step is completed for the Bot', async () => {
  let resumed: TurnRequest | undefined
  let later: TurnRequest | undefined
  const s = setup([
    [toolUse('p1', 'todo_write', { todos: steps() })],
    workCall,
    [toolUse('p2', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })],
    workCall,
    () => { throw new Error('529 overloaded') }, // the provider fails mid-step
    (req) => { resumed = req; return [toolUse('p3', 'todo_write', { todos: steps('completed', 'completed', 'in_progress') })] },
    workCall, // a tool that succeeds says nothing about s3
    [text('The file is half written. Shall I finish it?')],
    (req) => { later = req; return [text('s3 is still open.')] },
  ])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    assert.ok(s.entries().some((e) => e.body.kind === 'error'), 'the turn ended on an error card')
    assert.equal(s.statuses(), 'completed,in_progress,pending', 'a failed turn keeps the plan exactly as the Bot left it')

    // The turn is run again as an unanswered one (what a restart, or a retry of a failed turn, does).
    kvSet(s.ctx.db, `inflight:${s.main.id}`, JSON.stringify({ session: s.sid(), source: 'user' }))
    s.ctx.loop.resume()
    await waitFor(() => !!resumed)
    await s.ctx.loop.idle(s.main.id)
    const note = JSON.stringify(resumed!.messages)
    assert.match(note, /<resume>/)
    assert.match(note, /Completed:\\n- s1 Find the problem set/)
    assert.match(note, /Next: s2 Derive the answers/)
    assert.equal(s.cards().length, 1, 'the retry carries on the same card')
    assert.equal(s.statuses(), 'completed,completed,in_progress', 'the turn ended and a tool succeeded: s3 is still in progress')

    await send(s, 'u2', 'what is left?')
    await s.ctx.loop.idle(s.main.id)
    assert.match(tail(later!), /open-plan/)
    assert.match(tail(later!), /s3 \[in_progress\] Save the file/)
    assert.equal(s.statuses(), 'completed,completed,in_progress')
    assert.equal(s.cards().length, 1)
  } finally { s.cleanup() }
})

test('a job that ends or stalls with the plan open reminds the Bot on its wake message and changes no step', async () => {
  const wakes: TurnRequest[] = []
  const s = setup([[toolUse('p', 'todo_write', { todos: steps() })], [text('Waiting on the build?')], ...Array.from({ length: 4 }, () => (req: TurnRequest) => { wakes.push(req); return [text('noted')] })])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    s.ctx.tasks.finish(job(s), 'done', 'exit 0', true)
    await waitFor(() => wakes.length === 1)
    await s.ctx.loop.idle(s.main.id)
    assert.match(tail(wakes[0]!), /open-plan/)
    assert.match(tail(wakes[0]!), /this finishes no step by itself/)
    assert.equal(s.statuses(), 'in_progress,pending,pending', 'a job that succeeded completes nothing')
    // A worker that stalls under a running step: the Bot is told, and the step stays in progress.
    const sub = s.ctx.tasks.start(s.main.id, 'subagent', 'Find and solve', undefined, { sessionId: s.sid(), homeAgentId: s.main.id })
    await s.ctx.tasks.tick(Date.now() + 3600_000)
    await waitFor(() => wakes.length === 2)
    await s.ctx.loop.idle(s.main.id)
    assert.ok(s.ctx.tasks.list(s.main.id).find((t) => t.id === sub.task.id)?.stalledAt)
    const line = /<open-plan>.*<\/open-plan>/.exec(tail(wakes[1]!))?.[0] ?? ''
    assert.match(line, /this finishes no step by itself.*s1 \[in_progress\] Find the problem set/)
    assert.ok(line.length < 850)
    assert.equal(s.statuses(), 'in_progress,pending,pending')
    // A coding session wakes the Bot through its own message, not as a job: the same reminder.
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'code', text: 'The coding session "Fix it" finished.', initiator: 'task', reportsWork: true, hidden: true, plain: true })
    await s.ctx.loop.idle(s.main.id)
    assert.match(tail(wakes[2]!), /open-plan/)
    // The owner stopped the plan: a job that ends later does not tell the Bot to go on with it.
    s.ctx.tx.update(s.cards().at(-1)!.entryId, { stopped: true } as never)
    s.ctx.tasks.finish(job(s), 'done', 'exit 0', true)
    await waitFor(() => wakes.length === 4)
    await s.ctx.loop.idle(s.main.id)
    assert.doesNotMatch(tail(wakes[3]!), /open-plan/)
  } finally { s.cleanup() }
})

test('a task turn that reports no ended work is not reminded of the plan: the owner\'s Retry of a failed job, an app notice', async () => {
  const wakes: TurnRequest[] = []
  const s = setup([[toolUse('p', 'todo_write', { todos: steps() })], [text('Waiting on the build?')], ...Array.from({ length: 3 }, () => (req: TurnRequest) => { wakes.push(req); return [text('noted')] })])
  const next = async (n: number) => { await waitFor(() => wakes.length === n); await s.ctx.loop.idle(s.main.id); return tail(wakes[n - 1]!) }
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    const id = job(s)
    s.ctx.tasks.finish(id, 'failed', 'No such folder', true, undefined, { tool: 'run_in_background', input: { command: 'make site' } })
    assert.match(await next(1), /<open-plan>/, 'the failure itself does')
    assert.equal(s.ctx.tasks.retry(id), true)
    const retry = await next(2)
    assert.match(retry, /with exactly this input and do nothing else/)
    assert.doesNotMatch(retry, /open-plan|todo_write/)
    await new Inbox(s.ctx).sendWake(s.main.id, 'The app noted this (not the owner\'s words):\n- Gmail needs you to sign in again', []) // the app's own sender: the test ctx replaces it with a recorder
    const notice = await next(3)
    assert.match(notice, /sign in again/)
    assert.doesNotMatch(notice, /open-plan|todo_write/)
    assert.equal(s.statuses(), 'in_progress,pending,pending')
  } finally { s.cleanup() }
})

test('a job that ends while the Bot is working: its wake message, read after that turn, carries the plan as it is then, or none once it is finished', async () => {
  for (const kind of ['shell', 'subagent'] as const) {
    for (const [left, wants] of [[steps('completed', 'completed', 'completed'), undefined], [steps('completed', 'completed', 'in_progress'), /s3 \[in_progress\] Save the file/]] as const) {
      let wake: TurnRequest | undefined
      let id = ''
      const s: ReturnType<typeof setup> = setup([
        [toolUse('p1', 'todo_write', { todos: steps() })],
        () => { id = job(s, kind); return workCall() },
        () => { s.ctx.tasks.finish(id, 'done', 'exit 0', true); return workCall() }, // mid-turn: the wake waits behind this turn
        [toolUse('p2', 'todo_write', { todos: left })],
        [text('That is it, want anything else?')],
        (req) => { wake = req; return [text('noted')] },
      ])
      try {
        await send(s, 'u', 'go')
        await waitFor(() => !!wake)
        await s.ctx.loop.idle(s.main.id)
        assert.match(tail(wake!), /Build the site/, 'the wake turn of the job')
        assert.doesNotMatch(tail(wake!), /s1 \[in_progress\]|s2 \[pending\]|s2 \[in_progress\]/, `${kind}: no list from when the job ended`)
        if (wants) assert.match(tail(wake!), wants)
        else assert.doesNotMatch(tail(wake!), /open-plan|\[pending\]|\[in_progress\]/, `${kind}: the plan is finished`)
        assert.equal(tail(wake!).split('<open-plan>').length - 1, wants ? 1 : 0)
        assert.equal(s.statuses(), left.map((t) => t.status).join(','))
        assert.equal(s.cards().length, 1)
      } finally { s.cleanup() }
    }
  }
})

test('stall: a plan the owner stopped is not asked about, until the Bot writes it again or the owner has it carried on', async () => {
  const s = setup([])
  try {
    const run = (since: number) => { let k = 0; for (let r = 0; r < 60; r++) if (staleCheck(s.ctx, s.main.id, s.sid(), r, since)) k++; return k }
    const card = s.ctx.tx.add(s.main.id, s.sid(), { kind: 'plan', todos: steps() } as never)
    assert.equal(run(1), 3)
    steerplan.onInterrupt!(s.ctx, { agentId: s.main.id, sessionId: s.sid() })
    assert.equal(s.statuses(), 'pending,pending,pending')
    assert.equal(run(2), 0, 'the owner went on to something else')
    // Retry or a replan carries the plan on (its checkpoint is live again) before the Bot has written it
    saveCheckpoint(s.ctx.db, s.main.id, { sessionId: s.sid(), source: 'user', todos: steps().map((t) => ({ ...t, dependsOn: [] })) as never, effects: [] })
    assert.equal(run(3), 3)
    clearCheckpoint(s.ctx.db, s.main.id)
    s.ctx.tx.update(card.entryId, { todos: steps('completed', 'in_progress'), stopped: false } as never) // what todo_write does
    assert.equal(run(4), 3)
  } finally { s.cleanup() }
})

test('stall: after Stop, a long turn about something else gets no plan-check', async () => {
  const reqs: TurnRequest[] = []
  const s: ReturnType<typeof setup> = setup([
    [toolUse('p1', 'todo_write', { todos: steps() })],
    () => { s.ctx.loop.interrupt(s.main.id); return workCall() },
    ...Array.from({ length: STALE_ROUNDS * 4 }, () => (req: TurnRequest) => { reqs.push(req); return workCall() }),
    (req: TurnRequest) => { reqs.push(req); return [text('Here is what you asked for. Anything else?')] },
  ])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.cards().at(-1)!.body.stopped, true)
    await send(s, 'u2', 'look something else up')
    await s.ctx.loop.idle(s.main.id)
    assert.equal(reqs.length, STALE_ROUNDS * 4 + 1)
    assert.deepEqual(reqs.flatMap((r, i) => (/<plan-check>/.test(tail(r)) ? [i] : [])), [])
    assert.equal(s.statuses(), 'pending,pending,pending')
  } finally { s.cleanup() }
})

test('stall: a request answered beside the main turn neither resets its count nor is asked about its plan', async () => {
  const main: TurnRequest[] = [], side: TurnRequest[] = []
  let ends = 0
  const rounds = STALE_ROUNDS * 2
  const s: ReturnType<typeof setup> = setup(Array.from({ length: 80 }, () => (req: TurnRequest) => {
    if (JSON.stringify(req.messages).includes('<parallel>')) { side.push(req); return side.length <= rounds ? workCall() : [text(`aside ${++ends}`)] }
    main.push(req)
    if (main.length === 1) return [toolUse('p1', 'todo_write', { todos: steps() })]
    if (main.length === 2) void s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'side', text: 'what time is it', initiator: 'user', parallel: true })
    return main.length <= rounds + 2 ? workCall() : [text('Still going, shall I carry on?')]
  }))
  try {
    await send(s, 'u', 'go')
    await waitFor(() => ends === 1)
    await s.ctx.loop.idle(s.main.id)
    const asked = (r: TurnRequest[]) => r.flatMap((x, i) => (/tool rounds without changing your plan/.test(tail(x)) ? [i] : []))
    assert.ok(side.length > STALE_ROUNDS && main.length > STALE_ROUNDS + 2, 'both ran long enough to be asked')
    assert.deepEqual(asked(main), [STALE_ROUNDS + 1])
    assert.deepEqual(asked(side), [], 'it was told not to do that work')
    // Each turn drops only its own count when it ends.
    const t = { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.sid(), mSessionId: s.sid() }
    for (let r = 0; r < STALE_ROUNDS; r++) assert.equal(staleCheck(s.ctx, s.main.id, s.sid(), r, 7), undefined)
    await steerplan.turnEnd!(s.ctx, { ...t, mSessionId: `${s.sid()}~p1` }, {} as never, {} as never)
    assert.match(String(staleCheck(s.ctx, s.main.id, s.sid(), STALE_ROUNDS, 7)), /plan-check/)
  } finally { s.cleanup() }
})
