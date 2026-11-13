import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MeetingSuggestion } from '@boathouse/protocol'
import { actionPrompt, EMPTY_SAY, editSay, liveMood, pickSuggestion, togglePick, whenLabel } from '../renderer/src/plugins/meetings/lib/liveSay'

const s: MeetingSuggestion = { id: 'a', kind: 'answer', text: 'About 40 of the 600 accounts.', source: 'From Memory: latency', at: 0 }
const t: MeetingSuggestion = { id: 'b', kind: 'ask', text: 'Who owns the rollback?', source: 'From the conversation', at: 0 }

test('clicking a suggestion puts its text in Say this, ready to edit', () => {
  const st = pickSuggestion(s)
  assert.deepEqual(st, { say: s.text, picked: 'a', copied: false })
  const edited = editSay(`${st.say} Roughly.`) // typing makes it the owner's own: no card is marked picked
  assert.equal(edited.picked, '')
  assert.equal(edited.say, 'About 40 of the 600 accounts. Roughly.')
})

test('another card replaces the field; the same card again clears it', () => {
  let st = pickSuggestion(s)
  st = togglePick(st, t)
  assert.equal(st.say, t.text)
  assert.equal(st.picked, 'b')
  st = togglePick(st, t)
  assert.deepEqual(st, EMPTY_SAY)
})

test('the Bot is asleep when paused, working while the model runs, listening otherwise', () => {
  assert.equal(liveMood({ phase: 'recording', paused: false, busy: false }), 'listening')
  assert.equal(liveMood({ phase: 'recording', paused: false, busy: true }), 'working')
  assert.equal(liveMood({ phase: 'recording', paused: true, busy: true }), 'sleeping')
  assert.equal(liveMood({ phase: 'processing', paused: false, busy: false }), 'working')
})

test('whenLabel and the action-item message', () => {
  assert.equal(whenLabel(30_000, 0), 'Just now')
  assert.equal(whenLabel(125_000, 0), '2 min ago')
  assert.equal(actionPrompt('Sync', { text: 'finish the empty states', owner: 'Dana', due: 'Monday', done: false }), 'From the meeting "Sync", please do this action item: Dana: finish the empty states, by Monday')
})
