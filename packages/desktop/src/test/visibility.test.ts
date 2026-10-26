import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody, TurnStats } from '@boathouse/protocol'
import { decisionWidget, errorView, isReadTool, isStockAck, presenceLine, recentTurns, routineChrome, routineMeta, statusLine, visibleEntry } from '../renderer/src/lib/visibility'

const e = (body: EntryBody, n = 1): Entry => ({ seq: n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body, createdAt: n })
const turn = (usd: number): TurnStats => ({ model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, usd, priced: true, ms: 5, toolCalls: 0 })

test('simple chat hides thinking, tools and routine noise; Dev mode shows all', () => {
  const hidden: EntryBody[] = [
    { kind: 'thinking', summary: 'x', streaming: false },
    { kind: 'tool_call', toolUseId: 't', name: 'box_shell', input: {}, status: 'done', startedAt: 1 },
    { kind: 'routine_event', routineId: 'r', name: 'n', event: 'fired' },
    { kind: 'task_event', taskId: 't', taskKind: 'subagent', title: 't', event: 'started' },
    { kind: 'user_message', text: 'tick', initiator: 'routine' },
  ]
  const shown: EntryBody[] = [
    { kind: 'user_message', text: 'hi', initiator: 'user' },
    { kind: 'assistant_text', text: 'hey', streaming: false },
    { kind: 'outbox', id: 'o', pluginId: 'p', summary: 's', dueAt: 1, status: 'held' },
    { kind: 'error', message: 'boom' },
    { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: {}, fallback: 'f', state: 'active' },
    { kind: 'routine_report', routineId: 'r', name: 'Watch', text: 'Package arrived', done: true },
    { kind: 'event_line', text: 'New routine “Morning digest”', open: { kind: 'routine', id: 'r' } },
  ]
  for (const b of hidden) { assert.equal(visibleEntry(e(b), false), false, b.kind); assert.equal(visibleEntry(e(b), true), true, b.kind) }
  const plan = e({ kind: 'plan', todos: [{ content: 'Ship', status: 'pending' }] })
  assert.equal(visibleEntry(plan, false), false)
  assert.equal(visibleEntry(plan, true), false)
  const todo = e({ kind: 'tool_call', toolUseId: 't', name: 'todo_write', input: {}, status: 'done', startedAt: 1 })
  assert.equal(visibleEntry(todo, true), false)
  for (const b of shown) assert.equal(visibleEntry(e(b), false), true, b.kind)
  const search = e({ kind: 'tool_call', toolUseId: 't', name: 'web_search', input: { query: 'tide' }, status: 'done', startedAt: 1 })
  assert.equal(visibleEntry(search, false), false)
  assert.equal(visibleEntry(search, true), true)
  const mail = e({ kind: 'widget', pluginId: 'google', type: 'google.email', data: {}, fallback: 'Checking email', state: 'active' })
  assert.equal(visibleEntry(mail, false), false)
  assert.equal(visibleEntry(mail, true), true)
  assert.equal(isReadTool('web_search'), true)
  assert.equal(isReadTool('box_shell'), false)
  assert.equal(decisionWidget('botintro.summary'), true)
  assert.equal(decisionWidget('onboarding.setup'), true)
  assert.equal(decisionWidget('google.draft'), true)
  assert.equal(decisionWidget('google.email'), false)
  assert.equal(decisionWidget('shop.purchase'), true)
  assert.equal(decisionWidget('claude-code.pick_repo'), true)
  assert.equal(decisionWidget('claude-code.session'), false)
  assert.equal(decisionWidget('computer.handoff'), true)
  const session = e({ kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', data: {}, fallback: 'Coding', state: 'active' })
  assert.equal(visibleEntry(session, false), false)
  assert.equal(visibleEntry(session, true), false)
  const partial = e({ kind: 'assistant_text', text: 'Hel', streaming: true })
  assert.equal(visibleEntry(partial, false), false)
  assert.equal(visibleEntry(partial, true), true)
  for (const text of ['Working on it', 'On it.', 'Checking now', 'Working on it in the main chat']) {
    assert.equal(visibleEntry(e({ kind: 'assistant_text', text, streaming: false }), false), false, text)
    assert.equal(visibleEntry(e({ kind: 'assistant_text', text, streaming: false }), true), true, text)
  }
  assert.equal(visibleEntry(e({ kind: 'assistant_text', text: 'On it. The tide is at 4.', streaming: false }), false), true)
  assert.equal(isStockAck('Working on it.'), true)
  assert.equal(isStockAck('Reading a file'), false)
  assert.equal(presenceLine(true, 'Working on it'), null)
  assert.equal(presenceLine(true, 'Reading a file'), 'Reading a file')
  assert.equal(presenceLine(true, 'Searching your inbox…'), 'Searching your inbox')
  assert.equal(presenceLine(true, 'Reading a file...'), 'Reading a file')
  assert.equal(statusLine('Working on it in the main chat', false), null)
  assert.equal(statusLine('Working on it in the main chat', true), 'Working on it in the main chat')
})

test('errors are plain in simple mode, raw in Dev mode', () => {
  const raw = '{"type":"error","error":{"message":"overloaded"}}'
  assert.equal(errorView({ kind: 'error', message: raw }, false).text, 'Something went wrong. Try again.')
  assert.equal(errorView({ kind: 'error', message: raw }, false).retry, true)
  assert.equal(errorView({ kind: 'error', message: raw }, false).detail, undefined)
  assert.equal(errorView({ kind: 'error', message: raw, code: 'x' }, true).detail, `${raw}\n(x)`)
  assert.equal(errorView({ kind: 'error', message: 'Stopped: the Bot repeated the same action' }, false).text, 'Stopped: the Bot repeated the same action')
})

test('recentTurns keeps the last stamped reply of each turn, newest first', () => {
  const es = [
    e({ kind: 'user_message', text: 'a', initiator: 'user' }, 1),
    e({ kind: 'assistant_text', text: 'one', streaming: false, turn: turn(1) }, 2),
    e({ kind: 'assistant_text', text: 'two', streaming: false, turn: turn(2) }, 3),
    e({ kind: 'user_message', text: 'b', initiator: 'user' }, 4),
    e({ kind: 'assistant_text', text: 'three', streaming: false, turn: turn(3) }, 5),
  ]
  assert.deepEqual(recentTurns(es).map((t) => t.turn.usd), [3, 2])
})

test('routine chrome (Routine badge, Held, Watch finished) is Dev-only, as one meta row', () => {
  const pro = { source: 'routine', why: 'Reminder "x"' }
  assert.equal(routineChrome(pro, false), false)
  assert.equal(routineChrome(pro, true), true)
  assert.equal(routineChrome({ source: 'heartbeat', why: '' }, false), true)
  assert.deepEqual(routineMeta({ proactive: pro, held: true, done: true }, 'routine_report'), { text: 'Routine · Held · Watch finished', why: 'Reminder "x"' })
  assert.equal(routineMeta({ proactive: { source: 'heartbeat', why: '' } }, 'assistant_text'), null)
})

test('conversation totals sum the last stamped reply of each owner turn; unpriced is labelled', async () => {
  const { conversationTotals, costLabel, tokenParts, thinkingView } = await import('../renderer/src/lib/visibility')
  const t = (inp: number, usd: number, priced = true): TurnStats => ({ ...turn(usd), inputTokens: inp, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 2, priced })
  const u = (n: number) => e({ kind: 'user_message', text: 'q', initiator: 'user' }, n)
  const a = (n: number, s: TurnStats) => e({ kind: 'assistant_text', text: 'r', streaming: false, turn: s }, n)
  // turn 1 has two stamped replies (cumulative): only the last counts
  const tot = conversationTotals([u(1), a(2, t(100, 0.1)), a(3, t(150, 0.15)), u(4), a(5, t(50, 0, false))])
  assert.equal(tot.turns, 2)
  assert.equal(tot.inputTokens, 200)
  assert.equal(tot.cacheReadTokens, 10); assert.equal(tot.cacheWriteTokens, 4)
  assert.equal(tot.pricedTurns, 1); assert.equal(tot.unpricedTurns, 1)
  assert.equal(conversationTotals([]).turns, 0)
  assert.equal(costLabel(0, 0, 2), 'unpriced')
  assert.match(costLabel(0.15, 1, 1), /\+ 1 unpriced$/)
  assert.deepEqual(tokenParts({ inputTokens: 12_000, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 2000 }), ['12k in', '3 out', '2k cache write'])
  // thinking rows
  assert.deepEqual(thinkingView('', true), { label: 'Thinking', preview: '', expandable: false })
  assert.deepEqual(thinkingView('  \nFirst line\nsecond', false), { label: 'Thinking', preview: 'First line', expandable: true })
  assert.equal(thinkingView('abc', true).label, 'Thinking')
  assert.equal(thinkingView('abc', true).expandable, true)
})

test('NO_REPLY never shows: hidden entry, stripped text', async () => {
  const { visibleEntry, replyText } = await import('../renderer/src/lib/visibility')
  const e = (text: string, streaming = false) => ({ seq: 1, entryId: 'e', agentId: 'a', createdAt: 1, updatedSeq: 1, body: { kind: 'assistant_text', text, streaming } }) as never
  assert.equal(visibleEntry(e('NO_REPLY'), true), false)
  assert.equal(visibleEntry(e('NO_', true), true), false)
  assert.equal(visibleEntry(e('No problem', true), true), true)
  assert.equal(replyText({ text: 'Done. NO_REPLY' }), 'Done.')
})
