import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCommand, matchCommands } from '../renderer/src/lib/commands'
import { helpLine } from '../renderer/src/lib/helpme'
import { resolvePage, visibleSettingsPages } from '../renderer/src/lib/nav'
import { PLAIN } from '../renderer/src/lib/plain'
import { startersFor } from '../renderer/src/lib/starters'
import { completeness, holdFor, MIN_HOLD_MS, OPEN_HOLD_MS } from '../renderer/src/lib/talk/endpoint'
import { createTalkState, DEFAULT_TALK_CFG, talkReduce } from '../renderer/src/lib/talk/machine'
import { paneTabs } from '../renderer/src/lib/paneTabs'

test('everyday: one welcome line, and settings lists the task pages', () => {
  assert.equal(PLAIN.welcomeTitle, 'Welcome')
  assert.match(PLAIN.welcomeBody, /microphone/i)
  assert.equal(PLAIN.welcomeAction, 'Got it')
  assert.deepEqual(visibleSettingsPages(false), ['general', 'appearance', 'models', 'bots', 'voice', 'memory', 'connections', 'notifications', 'privacy', 'usage'])
  assert.equal(visibleSettingsPages(false).includes('advanced/computer'), false)
  const dev = visibleSettingsPages(true)
  for (const id of ['general', 'appearance', 'memory', 'connections', 'models', 'bots', 'voice', 'usage', 'privacy', 'notifications', 'advanced/computer', 'advanced/context', 'advanced/loop', 'advanced/engines', 'advanced/voice', 'advanced/server', 'advanced/logs'] as const) {
    assert.ok(dev.includes(id), id)
  }
  assert.equal(helpLine({ view: 'chat' }), 'This is your chat. Tap the microphone to keep talking.')
  const names = matchCommands('', false).map((c) => c.name)
  for (const on of ['talk', 'remember', 'guide', 'help', 'context', 'model']) assert.ok(names.includes(on), on)
  for (const off of ['code', 'computer', 'edit']) assert.equal(names.includes(off), false, off)
  assert.equal(findCommand('talk', false)?.name, 'talk')
  assert.equal(findCommand('code', false), undefined)
})

test('everyday and coder: activity tabs show only while that work is on', () => {
  const idle = { dev: false, meeting: false, subagents: false }
  assert.deepEqual(paneTabs(idle), ['Details', 'Library', 'Computer', 'Context'])
  assert.deepEqual(paneTabs({ ...idle, dev: true }), ['Details', 'Library', 'Computer', 'Context'])
  assert.equal((paneTabs({ ...idle, dev: true }) as string[]).includes('Coding'), false) // coding work is a chat card, not a tab
  assert.ok(paneTabs({ ...idle, dev: true }).includes('Computer'))
})

test('productivity: Routines live under Bots in both modes', () => {
  assert.equal(visibleSettingsPages(true).includes('bots'), true)
  assert.equal(visibleSettingsPages(false).includes('bots'), true)
  assert.equal(resolvePage('routines'), 'bots')
  assert.deepEqual(startersFor({ name: 'Inbox', role: 'Inbox helper', plugins: ['google'] }).slice(0, 2), [
    'Summarize unread email', 'Draft a reply I can send',
  ])
})

test('research: starters and the Files help line', () => {
  assert.deepEqual(startersFor({ name: 'Research', role: 'Research', plugins: ['web', 'retrieval', 'files', 'docs'] }), [
    'Look this up and summarize it', 'Compare two options for me', 'What changed about this recently',
  ])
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
