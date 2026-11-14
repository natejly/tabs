import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, PlanItem } from '@boathouse/protocol'
import { clearCheckpoint, effectsOf, loadCheckpoint, saveCheckpoint, stepsFrom } from '../../checkpoint.js'
import { createApp } from '../../http.js'
import type { TurnRequest } from '../../claude.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { addStep, answerReplan, askReplan, editStep, mergeReplan, moveStep, removeStep, retryStep, skipStep } from './steer.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const all = (r?: TurnRequest) => JSON.stringify(r?.messages ?? [])
type Card = Entry & { body: Extract<Entry['body'], { kind: 'plan' }> }

const setup = (script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const main = m.ctx.agents.ensureMain()
  const app = createApp(m.ctx, 'tok')
  const sid = () => m.ctx.agents.get(main.id)!.currentSessionId
  const post = (path: string, body: object) => app.request(`/api/steerplan/${path}`, { method: 'POST', headers: H, body: JSON.stringify({ agentId: main.id, sessionId: sid(), ...body }) })
  const card = () => [...m.ctx.tx.page(main.id, undefined, 200, sid())].reverse().find((e): e is Card => e.body.kind === 'plan')!
  /** A plan card with no open checkpoint: what is left once a run has ended. */
  const idle = (todos: PlanItem[]) => m.ctx.tx.add(main.id, sid(), { kind: 'plan', todos })
  const by = (id: string) => card().body.todos.find((t) => t.id === id)
  return { ...m, claude, main, app, post, card, sid, idle, by }
}
const failed: PlanItem[] = [
  { id: 's1', content: 'one', status: 'completed', result: 'r1', dependsOn: [] },
  { id: 's2', content: 'two', status: 'failed', result: 'boom', dependsOn: ['s1'] },
  { id: 's3', content: 'three', status: 'failed', result: 'Failed: an earlier step failed.', dependsOn: ['s2'] },
]

test('retry after the run ended: the step and what failed behind it go back to pending, and a new turn starts with a short owner message', async () => {
  let r: TurnRequest | undefined
  const s = setup([(req) => { r = req; return [text('on it')] }])
  try {
    s.idle(failed)
    const res = await retryStep(s.ctx, s.main.id, s.sid(), 's2')
    assert.deepEqual(res, {})
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.by('s2')?.status, 'pending')
    assert.equal(s.by('s3')?.status, 'pending')
    assert.equal(s.by('s1')?.status, 'completed')
    assert.equal(s.by('s2')?.result, undefined)
    const sent = all(r)
    assert.match(sent, /Retry step 2: two/)
    assert.match(sent, /owner-plan-changes/)
    assert.match(sent, /Retry s2 \\"two\\"/)
  } finally { s.cleanup() }
})

test('edit & retry: the failed step carries the new text into the retry', async () => {
  const s = setup([[text('ok')]])
  try {
    s.idle(failed)
    assert.equal((await s.post('retry', { id: 's2', text: '  two,   in   the   cheaper way ' })).status, 200)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.by('s2')?.content, 'two, in the cheaper way')
    assert.equal(s.by('s2')?.status, 'pending')
    assert.match(all(s.claude.calls[0]), /Retry step 2: two, in the cheaper way/)
    assert.equal((await s.post('retry', { id: 's1' })).status, 409) // a finished step is not retried
  } finally { s.cleanup() }
})

test('a step that already did something irreversible asks first; confirmed, it runs again and the record is dropped', async () => {
  const s = setup([[text('ok')]])
  try {
    const todos = stepsFrom([{ id: 's1', content: 'one', status: 'completed' }, { id: 's2', content: 'Email the venue', status: 'in_progress' }, { id: 's3', content: 'three', status: 'pending' }] as PlanItem[])
    saveCheckpoint(s.ctx.db, s.main.id, { sessionId: s.sid(), source: 'user', todos, effects: [{ key: 'gmail_send:{"to":"a"}', result: 'Sent to a@b.c', step: 's2' }] })
    clearCheckpoint(s.ctx.db, s.main.id) // the run ended: only the ledger remembers the send
    s.idle([{ id: 's1', content: 'one', status: 'completed' }, { id: 's2', content: 'Email the venue', status: 'failed', result: 'later error' }, { id: 's3', content: 'three', status: 'failed' }])
    const first = await retryStep(s.ctx, s.main.id, s.sid(), 's2')
    assert.match(first.confirm ?? '', /already ran gmail send.*Sent to a@b\.c.*Run it again\?/)
    assert.equal(s.by('s2')?.status, 'failed', 'nothing changed without the confirm')
    assert.equal(s.claude.calls.length, 0, 'and no turn started')
    assert.equal(effectsOf(s.ctx.db, s.main.id, s.sid(), 's2').length, 1)
    assert.equal((await s.post('retry', { id: 's2', confirm: true })).status, 200)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.by('s2')?.status, 'pending')
    assert.equal(effectsOf(s.ctx.db, s.main.id, s.sid(), 's2').length, 0)
    assert.match(all(s.claude.calls[0]), /may repeat what it already did/)
  } finally { s.cleanup() }
})

test('edit works on a failed step, not on a finished one', () => {
  const s = setup()
  try {
    s.idle(failed)
    editStep(s.ctx, s.main.id, s.sid(), 's2', ' two but better ')
    assert.equal(s.by('s2')?.content, 'two but better')
    assert.equal(s.by('s2')?.edited, true)
    assert.equal(s.by('s2')?.status, 'failed')
    assert.throws(() => editStep(s.ctx, s.main.id, s.sid(), 's1', 'x'), /already started/)
  } finally { s.cleanup() }
})

test('add, remove and move work on the card with no run, and are told with the next owner turn', async () => {
  const s = setup([[text('ok')]])
  try {
    s.idle([{ id: 's1', content: 'one', status: 'completed' }, { id: 's2', content: 'two', status: 'pending' }, { id: 's3', content: 'three', status: 'pending' }, { id: 's4', content: 'four', status: 'pending' }])
    const id = addStep(s.ctx, s.main.id, s.sid(), 'extra', 's2', true)
    assert.equal(id, 'o1')
    assert.deepEqual(s.card().body.todos.map((t) => t.id), ['s1', 's2', 'o1', 's3', 's4'])
    assert.deepEqual(s.by('o1')?.dependsOn, ['s2'])
    removeStep(s.ctx, s.main.id, s.sid(), 's4')
    moveStep(s.ctx, s.main.id, s.sid(), 's3', 'up')
    assert.deepEqual(s.card().body.todos.map((t) => t.id), ['s1', 's2', 's3', 'o1'])
    assert.throws(() => removeStep(s.ctx, s.main.id, s.sid(), 's1'), /stays in the plan/)
    assert.throws(() => moveStep(s.ctx, s.main.id, s.sid(), 's2', 'up'), /not started/) // s1 is done
    assert.equal(s.claude.calls.length, 0, 'nothing is sent while idle')
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'carry on', initiator: 'user' })
    await s.ctx.loop.idle(s.main.id)
    const sent = all(s.claude.calls[0])
    assert.match(sent, /Added step o1 \\"extra\\" after s2/)
    assert.match(sent, /Removed s4/)
    assert.match(sent, /Moved s3 \\"three\\" up/)
    assert.match(sent, /The plan as it stands now/)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u2', text: 'again', initiator: 'user' })
    await s.ctx.loop.idle(s.main.id)
    assert.doesNotMatch(JSON.stringify(s.claude.calls[1]!.messages.at(-1)), /owner-plan-changes/, 'told once')
  } finally { s.cleanup() }
})

test('changes made during a run reach the model at the next boundary, and a rewritten list gets the removal and the addition put back', async () => {
  let r2: TurnRequest | undefined
  let own: ReturnType<typeof setup>
  const plan = (a: string, b: string, c: string, d: string) => ({ todos: [{ id: 's1', content: 'one', status: a }, { id: 's2', content: 'two', status: b }, { id: 's3', content: 'three', status: c }, { id: 's4', content: 'four', status: d }] })
  const s = setup([
    [toolUse('p', 'todo_write', plan('in_progress', 'pending', 'pending', 'pending'))],
    () => {
      addStep(own.ctx, own.main.id, own.sid(), 'extra', 's2', true)
      removeStep(own.ctx, own.main.id, own.sid(), 's4')
      return [toolUse('p2', 'todo_write', plan('completed', 'in_progress', 'pending', 'pending'))] // the model ignores both
    },
    (req) => { r2 = req; return [text('done')] },
  ])
  own = s
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await s.ctx.loop.idle(s.main.id)
    const note = all(r2)
    assert.match(note, /Added step o1/)
    assert.match(note, /s4 was removed by the owner/)
    assert.deepEqual(s.card().body.todos.map((t) => t.id), ['s1', 's2', 'o1', 's3'])
  } finally { s.cleanup() }
})

test('a skip made while the run goes is told at the next boundary even when the model does not rewrite its list', async () => {
  let r2: TurnRequest | undefined
  let own: ReturnType<typeof setup>
  const plan = (a: string, b: string, c: string) => ({ todos: [{ id: 's1', content: 'one', status: a }, { id: 's2', content: 'two', status: b }, { id: 's3', content: 'three', status: c }] })
  const s = setup([
    [toolUse('p', 'todo_write', plan('in_progress', 'pending', 'pending'))],
    () => { skipStep(own.ctx, own.main.id, own.sid(), 's3', true); return [toolUse('q', 'todo_write', plan('completed', 'in_progress', 'cancelled'))] },
    (req) => { r2 = req; return [text('done')] },
  ])
  own = s
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await s.ctx.loop.idle(s.main.id)
    assert.match(all(r2), /Skip s3/)
  } finally { s.cleanup() }
})

test('replan: the Bot answers with todo_write, the card holds it as a proposal with the done steps kept, and Use this plan keeps them', async () => {
  let ask: TurnRequest | undefined
  const s = setup([
    (req) => { ask = req; return [toolUse('p', 'todo_write', { todos: [{ id: 's2', content: 'two, another way', status: 'pending' }, { id: 's4', content: 'four', status: 'pending' }, { id: 's1', content: 'ONE REWRITTEN', status: 'pending' }] })] },
    [text('Here is a new plan.')],
  ])
  try {
    s.idle(failed)
    await askReplan(s.ctx, s.main.id, s.sid(), 'the venue is closed')
    await s.ctx.loop.idle(s.main.id)
    assert.match(all(ask), /Replan: the venue is closed/)
    assert.match(all(ask), /replan-request/)
    const c = s.card()
    assert.equal(c.body.replan?.status, 'proposed')
    assert.equal(c.body.replan?.base?.length, 3)
    const ids = c.body.todos.map((t) => t.id)
    assert.deepEqual(ids, ['s2', 's4', 's1'])
    assert.equal(s.by('s1')?.status, 'completed', 'a done step is never rewritten')
    assert.equal(s.by('s1')?.content, 'one')
    assert.equal(s.by('s1')?.result, 'r1')
    assert.equal(s.by('s2')?.status, 'pending')
    assert.equal(loadCheckpoint(s.ctx.db, s.main.id), undefined, 'nothing runs on the proposal')
    assert.equal((await s.post('replan/answer', { accept: true })).status, 200)
    assert.equal(s.card().body.replan, undefined)
    assert.equal(s.by('s2')?.content, 'two, another way')
    assert.equal(s.by('s1')?.result, 'r1')
    assert.equal((await s.post('replan/answer', { accept: true })).status, 409)
  } finally { s.cleanup() }
})

test('replan: Keep current puts the earlier plan back; a replan with no todo_write is dropped; a running Bot cannot be asked', async () => {
  const s = setup([[toolUse('p', 'todo_write', { todos: [{ id: 'n1', content: 'brand new', status: 'pending' }] })], [text('here')], [text('I would rather talk')]])
  try {
    s.idle(failed)
    await askReplan(s.ctx, s.main.id, s.sid(), '')
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.card().body.replan?.status, 'proposed')
    answerReplan(s.ctx, s.main.id, s.sid(), false)
    assert.deepEqual(s.card().body.todos.map((t) => [t.id, t.status]), [['s1', 'completed'], ['s2', 'failed'], ['s3', 'failed']])
    assert.equal(s.card().body.replan, undefined)
    await askReplan(s.ctx, s.main.id, s.sid(), 'again')
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.card().body.replan, undefined, 'no todo_write: no proposal')
    assert.equal(s.card().body.todos.length, 3)
    assert.equal(s.card().body.todos[1]!.status, 'failed')
  } finally { s.cleanup() }
})

test('mergeReplan: finished steps stay, the proposal decides the rest, dangling dependencies are dropped', () => {
  const base: PlanItem[] = [{ id: 'a', content: 'A', status: 'completed', result: 'ra' }, { id: 'b', content: 'B', status: 'failed' }]
  const out = mergeReplan(base, [{ id: 'c', content: 'C', status: 'in_progress', dependsOn: ['b', 'a'] }])
  assert.deepEqual(out.map((t) => [t.id, t.status, t.dependsOn]), [['a', 'completed', []], ['c', 'pending', ['a']]])
  assert.equal(out[0]!.result, 'ra')
})
