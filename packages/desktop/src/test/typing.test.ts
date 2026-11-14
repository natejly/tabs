import assert from 'node:assert/strict'
import { test } from 'node:test'
import { typingBots, statusBots, statusPaused } from '../renderer/src/lib/typing'

const text = (agentId: string, t: string, streaming = true, authorAgentId?: string) => ({ agentId, authorAgentId, sessionId: 's', body: { kind: 'assistant_text', streaming, text: t } })

test('typingBots: dots only while actively streaming text', () => {
  assert.deepEqual(typingBots(['a'], []), [])                              // waiting: no dots yet
  assert.deepEqual(typingBots(['a'], [text('a', '')]), [])                 // stream opened, no text: still no dots
  assert.deepEqual(typingBots(['a'], [text('a', 'Hi')]), ['a'])            // text arrived: show dots
  assert.deepEqual(typingBots(['a'], [text('a', 'Done', false)]), [])      // finished reply: no dots
  assert.deepEqual(typingBots(['a', 'b'], [text('crew', 'Hi', true, 'b')]), ['b']) // crew: only the streaming bot
  assert.deepEqual(typingBots(['a', 'a'], [text('a', 'x')]), ['a'])
  assert.deepEqual(typingBots([], [text('a', 'x')]), [])
  // last-wins: a later done entry clears dots even if an earlier streaming entry exists
  assert.deepEqual(typingBots(['a'], [text('a', 'Hi'), text('a', 'Done', false)]), [])
  assert.deepEqual(typingBots(['a'], [text('a', 'Done', false), text('a', 'Hi')]), ['a'])
})

test('statusBots: shimmer for active bots not streaming yet; clears on turn completion', () => {
  assert.deepEqual(statusBots(['a'], []), ['a'])                           // waiting: shimmer
  assert.deepEqual(statusBots(['a'], [text('a', '')]), ['a'])              // empty stream: shimmer
  assert.deepEqual(statusBots(['a'], [text('a', 'Hi')]), [])               // streaming text: dots instead, no shimmer
  assert.deepEqual(statusBots(['a'], [text('a', 'Done', false)]), [])      // reply complete: clear shimmer
  assert.deepEqual(statusBots(['a', 'b'], [text('crew', 'Hi', true, 'b')]), ['a']) // crew: non-streaming bot
  assert.deepEqual(statusBots(['a', 'a'], []), ['a'])
  // last-wins: a later done entry clears shimmer
  assert.deepEqual(statusBots(['a'], [text('a', ''), text('a', 'Done', false)]), [])
  // a new owner message starts a fresh turn: shimmer again despite the earlier finished reply
  const me = { agentId: 'a', sessionId: 's', body: { kind: 'user_message', text: 'again' } }
  assert.deepEqual(statusBots(['a'], [text('a', 'Done', false), me]), ['a'])
  assert.deepEqual(typingBots(['a'], [text('a', 'Hi'), me]), []) // a stuck stream from an aborted turn doesn't carry over
})

test('statusBots: work after a finished reply brings the status back; a final reply stays hidden', () => {
  const work = (kind: string) => ({ agentId: 'a', sessionId: 's', body: { kind } })
  assert.deepEqual(statusBots(['a'], [text('a', 'On it', false), work('tool_call')]), ['a'])
  assert.deepEqual(statusBots(['a'], [text('a', 'On it', false), work('thinking')]), ['a'])
  assert.deepEqual(statusBots(['a'], [text('a', 'On it', false), work('tool_call'), text('a', 'Built', false)]), [])
  assert.deepEqual(statusBots(['a'], [text('a', 'On it', false), work('approval')]), [])
})

import { senderRuns } from '../renderer/src/lib/bubbles'
test('senderRuns: name on the first bubble of a run, avatar on the last, none for the owner', () => {
  const bot = (id: string, author: string) => ({ type: 'entry', entry: { entryId: id, agentId: 'crew', authorAgentId: author, body: { kind: 'assistant_text', text: 'x' } } })
  const me = (id: string) => ({ type: 'entry', entry: { entryId: id, agentId: 'crew', body: { kind: 'user_message', initiator: 'user', text: 'x' } } })
  const items = [me('1'), bot('2', 'a'), bot('3', 'a'), bot('4', 'b'), me('5'), bot('6', 'b')] as never[]
  assert.deepEqual(senderRuns(items), [
    { sender: null, first: false, last: false },
    { sender: 'a', first: true, last: false },
    { sender: 'a', first: false, last: true },
    { sender: 'b', first: true, last: true },
    { sender: null, first: false, last: false },
    { sender: 'b', first: true, last: true },
  ])
})

test('statusPaused: only a pending approval pauses the shimmer', () => {
  const ap = (status: string) => ({ agentId: 'a', body: { kind: 'approval', status } })
  assert.equal(statusPaused([ap('pending')]), true)
  assert.equal(statusPaused([ap('approved'), text('a', 'x')]), false)
  assert.equal(statusPaused([]), false)
})
