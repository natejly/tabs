import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCommand, matchCommands } from '../renderer/src/lib/commands'
import { helpLine } from '../renderer/src/lib/helpme'
import { settingsPage, viewTarget, visibleSettingsPages } from '../renderer/src/lib/nav'
import { PLAIN } from '../renderer/src/lib/plain'
import { STARTER_CARDS } from '../renderer/src/lib/starterCards'
import { completeness, holdFor, MIN_HOLD_MS, OPEN_HOLD_MS } from '../renderer/src/lib/talk/endpoint'
import { createTalkState, DEFAULT_TALK_CFG, talkReduce } from '../renderer/src/lib/talk/machine'

test('everyday: settings lists the task pages', () => {
  assert.deepEqual(visibleSettingsPages(false), ['general', 'models', 'bots', 'voice', 'memory', 'connections', 'privacy', 'usage'])
  assert.equal(visibleSettingsPages(false).includes('advanced/computer'), false)
  const dev = visibleSettingsPages(true)
  for (const id of ['general', 'memory', 'connections', 'models', 'bots', 'voice', 'usage', 'privacy', 'advanced/computer', 'advanced/tuning', 'advanced/engines', 'advanced/server', 'advanced/logs'] as const) {
    assert.ok(dev.includes(id), id)
  }
  assert.equal(helpLine({ view: 'chat' }), 'This is your chat. Tap the microphone to keep talking.')
  const names = matchCommands('', false).map((c) => c.name)
  for (const on of ['talk', 'remember', 'guide', 'help', 'context', 'model']) assert.ok(names.includes(on), on)
  for (const off of ['code', 'computer', 'edit']) assert.equal(names.includes(off), false, off)
  assert.equal(findCommand('talk', false)?.name, 'talk')
  assert.equal(findCommand('code', false), undefined)
})

test('productivity: Routines live under Bots in both modes', () => {
  assert.equal(visibleSettingsPages(true).includes('bots'), true)
  assert.equal(visibleSettingsPages(false).includes('bots'), true)
  assert.equal(settingsPage(viewTarget('routines')), 'bots')
})

test('research: six starter cards and the Files help line', () => {
  assert.equal(STARTER_CARDS.length, 6)
  assert.ok(STARTER_CARDS.every((c) => c.text.length > 0 && c.tag.length > 0))
  assert.match(helpLine({ view: 'library' }), /notes and documents/)
})

test('creative: bye hangs up, silence ends the call, a pending card swallows speech', async () => {
  const { voiceTurn } = await import('../renderer/src/lib/talk/endCall')
  assert.equal(await voiceTurn('bye', async () => null), 'end')
  assert.equal(await voiceTurn('what time is it', async () => null), 'send')
  const s = createTalkState(0)
  const said = talkReduce(s, { type: 'utterance', text: 'what time is it' })
  assert.equal(said.actions.filter((a) => a.type === 'send').length, 1)
  const ended = talkReduce(s, { type: 'end', reason: 'button' })
  assert.equal(ended.state.phase, 'ending')
  assert.ok(ended.actions.some((a) => a.type === 'end' && a.reason === 'button'))
  const idle = talkReduce(s, { type: 'tick', nowMs: DEFAULT_TALK_CFG.idleEndMs })
  assert.ok(idle.actions.some((a) => a.type === 'end' && a.reason === 'idle'))
  const held = talkReduce({ ...s, pending: ['a1'], phase: 'waiting' }, { type: 'utterance', text: 'yes' })
  assert.deepEqual(held.actions, [])
  assert.equal(completeness('Bye.'), 'complete')
  assert.equal(holdFor({ text: 'Bye.', maxMs: 1000 }), MIN_HOLD_MS)
  assert.equal(holdFor({ text: 'and then', maxMs: 1000 }), OPEN_HOLD_MS) // an open line waits the ceiling
})
