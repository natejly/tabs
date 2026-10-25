import assert from 'node:assert/strict'
import { test } from 'node:test'
import { typingBots } from '../renderer/src/lib/typing'

const text = (agentId: string, t: string, streaming = true, authorAgentId?: string) => ({ agentId, authorAgentId, sessionId: 's', body: { kind: 'assistant_text', streaming, text: t } })

test('typingBots: dots for each active Bot until its reply text streams', () => {
  assert.deepEqual(typingBots(['a'], []), ['a'])
  assert.deepEqual(typingBots(['a'], [text('a', '')]), ['a'])          // stream opened, no text yet
  assert.deepEqual(typingBots(['a'], [text('a', 'Hi')]), [])           // text arrived: the message replaces the dots
  assert.deepEqual(typingBots(['a'], [text('a', 'Done', false)]), ['a']) // an earlier finished reply doesn't count
  assert.deepEqual(typingBots(['a', 'b'], [text('crew', 'Hi', true, 'b')]), ['a']) // crew: one per Bot, by author
  assert.deepEqual(typingBots(['a', 'a'], []), ['a'])
  assert.deepEqual(typingBots([], [text('a', 'x')]), [])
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
