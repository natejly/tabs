import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { autoTitle, cleanTitle, ensure, excerpt, onEntry, patch, remove, reorder, threadOfEntry, view } from './threads.js'

const setup = (reviewer: (r: unknown) => unknown = () => ({ title: 'Plan the trip' })) => {
  const claude = new FakeClaude([], reviewer as never)
  const m = makeCtx(claude)
  const agent = m.ctx.agents.ensureMain()
  return { ...m, claude, agent }
}
const say = (m: ReturnType<typeof setup>, sid: string, text: string) => {
  const e = m.ctx.tx.add(m.agent.id, sid, { kind: 'user_message', text, initiator: 'user' } as never)
  onEntry(m.ctx, e)
}
const ids = (m: ReturnType<typeof setup>) => view(m.ctx, m.ctx.agents.get(m.agent.id)!).map((t) => t.id)
const entries = (m: ReturnType<typeof setup>, sid: string) => (m.ctx.db.prepare('SELECT COUNT(*) AS n FROM entries WHERE agent_id=? AND session_id=?').get(m.agent.id, sid) as { n: number }).n

test('delete removes the row, its entries and side turns; the open thread moves to the newest other one', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const B = m.ctx.agents.switchTo(m.agent.id, 'thread-b').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, B); say(m, B, 'beta')
    m.ctx.tx.add(m.agent.id, `${B}~p1`, { kind: 'user_message', text: 'side', initiator: 'user' } as never)
    remove(m.ctx, m.agent.id, B)
    assert.deepEqual(ids(m), [A])
    assert.equal(entries(m, B) + entries(m, `${B}~p1`), 0)
    assert.equal(entries(m, A), 1, 'other threads untouched')
    assert.equal(m.ctx.agents.get(m.agent.id)!.currentSessionId, A)
    assert.throws(() => remove(m.ctx, m.agent.id, A), (e: { status?: number }) => e.status === 400) // A is the Main chat
    assert.equal(entries(m, A), 1)
  } finally { m.cleanup() }
})

test('delete refuses a running thread with 409', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const B = m.ctx.agents.switchTo(m.agent.id, 'thread-b').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, B); say(m, B, 'beta')
    m.ctx.loop.chatLoad = () => ({ running: [B], queued: [] })
    assert.throws(() => remove(m.ctx, m.agent.id, B), (e: { status?: number }) => e.status === 409)
    assert.equal(entries(m, B), 1)
  } finally { m.cleanup() }
})

test('the Main chat cannot be archived or deleted (400); a side thread can be archived', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const B = m.ctx.agents.switchTo(m.agent.id, 'thread-b').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, B); say(m, B, 'beta')
    const bad = (e: { status?: number; message?: string }) => e.status === 400 && /Main chat/.test(e.message ?? '')
    assert.throws(() => patch(m.ctx, m.agent.id, A, { archived: true }), bad)
    assert.throws(() => remove(m.ctx, m.agent.id, A), bad)
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!).find((t) => t.id === A)!.archived, false)
    assert.equal(patch(m.ctx, m.agent.id, B, { archived: true }).archived, true)
    assert.equal(patch(m.ctx, m.agent.id, A, { pinned: true }).pinned, true, 'other edits on Main still work')
  } finally { m.cleanup() }
})

test('auto title replaces the placeholder; the call uses the low model and the thread-title source', async () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'help me plan a trip to Lisbon in May')
    await waitFor(() => view(m.ctx, m.agent)[0]!.title === 'Plan the trip') // onEntry fired the background call
    await autoTitle(m.ctx, m.agent, A, 'stale', 'x') // a stale placeholder changes nothing
    assert.equal(view(m.ctx, m.agent)[0]!.title, 'Plan the trip')
    const r = m.claude.reviews.at(-1)!
    assert.equal(r.source, 'thread-title')
    assert.equal(r.model, m.ctx.settings.lowModel(m.agent))
  } finally { m.cleanup() }
})

test('an owner rename wins over a late auto title; a failing model keeps the placeholder', async () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'first words')
    const ph = view(m.ctx, m.agent)[0]!.title
    patch(m.ctx, m.agent.id, A, { title: 'Mine' })
    await autoTitle(m.ctx, m.agent, A, ph, 'first words')
    assert.equal(view(m.ctx, m.agent)[0]!.title, 'Mine')
  } finally { m.cleanup() }
  const f = setup(() => { throw new Error('down') })
  try {
    const A = f.agent.currentSessionId
    ensure(f.ctx, f.agent, A); say(f, A, 'first words')
    await autoTitle(f.ctx, f.agent, A, 'first words', 'first words')
    assert.equal(view(f.ctx, f.agent)[0]!.title, 'first words')
  } finally { f.cleanup() }
})

test('cleanTitle drops quotes and trailing punctuation', () => {
  assert.equal(cleanTitle('  "Plan a trip."  '), 'Plan a trip')
  assert.equal(cleanTitle(5), '')
})

test('a reply landing in an archived thread brings its tab back', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const B = m.ctx.agents.switchTo(m.agent.id, 'thread-b').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, B); say(m, B, 'beta')
    patch(m.ctx, m.agent.id, B, { archived: true })
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!).find((t) => t.id === B)!.archived, true)
    onEntry(m.ctx, m.ctx.tx.add(m.agent.id, B, { kind: 'assistant_text', text: 'done', streaming: false } as never))
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!).find((t) => t.id === B)!.archived, false)
  } finally { m.cleanup() }
})

test('lastMessage is a plain excerpt of the latest owner or Bot message, never a tool entry', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'hello')
    onEntry(m.ctx, m.ctx.tx.add(m.agent.id, A, { kind: 'assistant_text', text: '**Done.** See [the doc](http://x.y) now', streaming: false } as never))
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!)[0]!.lastMessage, 'Done. See the doc now')
    onEntry(m.ctx, m.ctx.tx.add(m.agent.id, A, { kind: 'tool_call', name: 'shell', input: {} } as never))
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!)[0]!.lastMessage, 'Done. See the doc now')
    assert.equal(excerpt('x'.repeat(300)).length, 140)
  } finally { m.cleanup() }
})

test('pin and order persist on the thread; unplaced threads trail placed ones', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const B = m.ctx.agents.switchTo(m.agent.id, 'thread-b').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, B); say(m, B, 'beta')
    patch(m.ctx, m.agent.id, B, { pinned: true })
    reorder(m.ctx, m.agent.id, [B, A])
    const v = view(m.ctx, m.ctx.agents.get(m.agent.id)!)
    assert.equal(v.find((t) => t.id === B)!.pinned, true)
    assert.ok(v.find((t) => t.id === B)!.order < v.find((t) => t.id === A)!.order)
    const C = m.ctx.agents.switchTo(m.agent.id, 'thread-c').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, C)
    assert.ok(view(m.ctx, m.ctx.agents.get(m.agent.id)!).find((t) => t.id === C)!.order > 2)
  } finally { m.cleanup() }
})

test('a pending approval marks the thread until it settles', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const e = m.ctx.tx.add(m.agent.id, A, { kind: 'approval', status: 'pending' } as never)
    onEntry(m.ctx, e)
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!)[0]!.approval, true)
    onEntry(m.ctx, { ...e, body: { ...e.body, status: 'approved' } } as never)
    assert.equal(view(m.ctx, m.ctx.agents.get(m.agent.id)!)[0]!.approval, false)
  } finally { m.cleanup() }
})

test('threadOfEntry names the thread an entry is in; side turns map to their thread; unknown is undefined', () => {
  const m = setup()
  try {
    const A = m.agent.currentSessionId
    ensure(m.ctx, m.agent, A); say(m, A, 'alpha')
    const B = m.ctx.agents.switchTo(m.agent.id, 'thread-b').currentSessionId
    ensure(m.ctx, m.ctx.agents.get(m.agent.id)!, B)
    const card = m.ctx.tx.add(m.agent.id, B, { kind: 'assistant_text', text: 'ask', streaming: false } as never)
    const side = m.ctx.tx.add(m.agent.id, `${B}~p1`, { kind: 'assistant_text', text: 'side', streaming: false } as never)
    assert.equal(threadOfEntry(m.ctx, m.agent.id, card.entryId), B)
    assert.equal(threadOfEntry(m.ctx, m.agent.id, side.entryId), B)
    assert.equal(threadOfEntry(m.ctx, m.agent.id, 'nope'), undefined)
  } finally { m.cleanup() }
})
