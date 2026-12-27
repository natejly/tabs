import assert from 'node:assert/strict'
import { test } from 'node:test'
import { typingBots, statusBots, statusPaused, openText, flowStep, flowTyping, flowExpiry, TEXT_GAP_MS, type TextFlow } from '../renderer/src/lib/typing'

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

test('a steer acknowledgement changes nothing: the Bot is still working on the turn it was sent into', () => {
  const me = { agentId: 'a', sessionId: 's', body: { kind: 'user_message', text: 'look on ebay' } }
  const ack = { entryId: 'k', agentId: 'a', sessionId: 's', body: { kind: 'assistant_text', streaming: false, text: 'Got it.', ack: true } }
  assert.deepEqual(statusBots(['a'], [me, ack]), ['a']) // the status line stays
  assert.deepEqual(typingBots(['a'], [me, text('a', 'Hi'), ack]), ['a'])
  assert.equal(openText([me, { ...text('a', 'Hi'), entryId: 'r' }, ack], 's').get('a')?.key, 'r')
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

// The reply dots: text tokens only, held for TEXT_GAP_MS so a brief gap does not flicker.
const ent = (entryId: string, kind: string, extra: Record<string, unknown> = {}, agentId = 'a', authorAgentId?: string) => ({ entryId, agentId, authorAgentId, sessionId: 's', body: { kind, ...extra } })
const say = (id: string, t: string, streaming = true, author?: string) => ent(id, 'assistant_text', { streaming, text: t }, 'a', author)
const run = (steps: { entries: ReturnType<typeof ent>[]; at: number; tool?: string[] }[]) => {
  let f = new Map<string, TextFlow>()
  return steps.map((st) => { f = flowStep(f, openText(st.entries, 's'), st.at, st.tool); return flowTyping(f, st.at) })
}

test('openText: only a growing text block counts; thinking, tool calls and finished replies are not text', () => {
  assert.equal(openText([ent('1', 'thinking', { streaming: true, summary: 'hm' })], 's').size, 0)
  assert.equal(openText([say('1', '')], 's').size, 0)                                   // stream open, nothing typed yet
  assert.deepEqual([...openText([say('1', 'Hi')], 's')], [['a', { key: '1', len: 2 }]])
  assert.equal(openText([say('1', 'Hi', false)], 's').size, 0)
  assert.equal(openText([say('1', 'Hi'), ent('2', 'tool_call', { name: 'x' })], 's').size, 0) // the text entry stays flagged streaming while a tool_use starts: the tool ends it
  assert.equal(openText([say('1', 'Hi'), ent('2', 'thinking', { streaming: true })], 's').size, 0)
  assert.equal(openText([say('1', 'Hi'), ent('u', 'user_message', { text: 'again' })], 's').size, 0)
  assert.deepEqual([...openText([say('1', 'x', true, 'b'), say('2', 'y', true, 'c')], 's').keys()].sort(), ['b', 'c']) // crew: per author
})

test('flow: thinking and tools show no dots; text shows them; a tool or a 600ms lull hands back', () => {
  const T = TEXT_GAP_MS
  const out = run([
    { entries: [ent('t', 'thinking', { streaming: true })], at: 0 },                    // thinking: no dots
    { entries: [ent('t', 'thinking', { streaming: false }), ent('c', 'tool_call')], at: 100 }, // tool: no dots
    { entries: [ent('c', 'tool_call'), say('x', 'He')], at: 200 },                       // first text delta: dots at once
    { entries: [ent('c', 'tool_call'), say('x', 'Hello')], at: 200 + T - 50 },           // still arriving
    { entries: [ent('c', 'tool_call'), say('x', 'Hello')], at: 200 + T - 50 + T - 1 },   // just inside the gap: stays up (no flicker)
    { entries: [ent('c', 'tool_call'), say('x', 'Hello')], at: 200 + T - 50 + T },       // 600ms without a delta: back to the character
    { entries: [ent('c', 'tool_call'), say('x', 'Hello w')], at: 2000 },                 // growth of the same block after a lapse restarts the dots
  ])
  assert.deepEqual(out, [[], [], ['a'], ['a'], ['a'], [], ['a']])
})

test('flow: a tool_use that starts mid-text ends the dots at once, and only a new text block brings them back', () => {
  const out = run([
    { entries: [say('x', 'Let me look')], at: 0 },
    { entries: [say('x', 'Let me look')], at: 100, tool: ['a'] },                       // tool_use began (live signal)
    { entries: [say('x', 'Let me look up')], at: 150 },                                  // a late flush of the same block: not typing
    { entries: [say('x', 'Let me look up', false), ent('c', 'tool_call')], at: 200 },
    { entries: [ent('c', 'tool_call'), say('y', 'Found')], at: 5000 },                   // the next text block: dots again
  ])
  assert.deepEqual(out, [['a'], [], [], [], ['a']])
})

test('flow: crew bots are tracked apart; expiry says when to re-render', () => {
  let f = flowStep(new Map(), openText([say('1', 'hi', true, 'b'), say('2', 'yo', true, 'c')], 's'), 0)
  assert.deepEqual(flowTyping(f, 0).sort(), ['b', 'c'])
  f = flowStep(f, openText([say('1', 'hi', true, 'b'), say('2', 'yo there', true, 'c')], 's'), 400) // only c grew
  assert.deepEqual(flowTyping(f, 700), ['c'])
  assert.equal(flowExpiry(f, 700), TEXT_GAP_MS - 300)
  assert.equal(flowExpiry(flowStep(f, new Map(), 700), 700), undefined)
})
