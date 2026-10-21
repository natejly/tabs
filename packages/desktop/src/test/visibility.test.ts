import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody, TurnStats } from '@grokbot/protocol'
import { errorView, recentTurns, routineChrome, routineMeta, visibleEntry } from '../renderer/src/lib/visibility'

const e = (body: EntryBody, n = 1): Entry => ({ seq: n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body, createdAt: n })
const turn = (usd: number): TurnStats => ({ model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, usd, priced: true, ms: 5, toolCalls: 0 })

test('simple chat hides thinking, tools and routine noise; Tweaker shows all', () => {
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
  ]
  for (const b of hidden) { assert.equal(visibleEntry(e(b), false), false, b.kind); assert.equal(visibleEntry(e(b), true), true, b.kind) }
  for (const b of shown) assert.equal(visibleEntry(e(b), false), true, b.kind)
})

test('errors are plain in simple mode, raw in Tweaker mode', () => {
  const raw = '{"type":"error","error":{"message":"overloaded"}}'
  assert.match(errorView({ kind: 'error', message: raw }, false).text, /Something went wrong/)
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

test('routine chrome (Routine badge, Held, Watch finished) is Tweaker-only, as one meta row', () => {
  const pro = { source: 'routine', why: 'Reminder "x"' }
  assert.equal(routineChrome(pro, false), false)
  assert.equal(routineChrome(pro, true), true)
  assert.equal(routineChrome({ source: 'heartbeat', why: '' }, false), true)
  assert.deepEqual(routineMeta({ proactive: pro, held: true, done: true }, 'routine_report'), { text: 'Routine · Held · Watch finished', why: 'Reminder "x"' })
  assert.equal(routineMeta({ proactive: { source: 'heartbeat', why: '' } }, 'assistant_text'), null)
})
