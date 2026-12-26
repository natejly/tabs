import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCommand, matchCommands } from '../renderer/src/lib/commands'
import { helpLine } from '../renderer/src/lib/helpme'
import { botTabOf, settingsPage, viewTarget, visibleSettingsPages } from '../renderer/src/lib/nav'
import { PLAIN } from '../renderer/src/lib/plain'

test('everyday: settings lists the task pages', () => {
  // The T3-style Settings rebuild added Appearance, Chat, Labs and About (Labs is no longer behind Dev mode: DECISIONS.md answer 2).
  assert.deepEqual(visibleSettingsPages(false), ['general', 'appearance', 'chat', 'browser', 'backends', 'models', 'tools', 'safety', 'connections', 'integrations', 'shortcuts', 'voice', ...(process.platform === 'darwin' ? ['snapshots'] : []), 'archive', 'advanced', 'labs', 'about'])
  assert.equal(visibleSettingsPages(false).includes('advanced/engines'), false)
  const dev = visibleSettingsPages(true)
  for (const id of ['general', 'backends', 'connections', 'models', 'shortcuts', 'safety', 'advanced', 'advanced/tuning', 'advanced/engines', 'advanced/server'] as const) {
    assert.ok(dev.includes(id), id)
  }
  assert.equal(helpLine({ view: 'chat' }), 'This is your chat. Type a message to start.')
  const names = matchCommands('', false).map((c) => c.name)
  for (const on of ['remember', 'guide', 'help', 'context', 'model']) assert.ok(names.includes(on), on)
  for (const off of ['code', 'computer', 'edit']) assert.equal(names.includes(off), false, off)
  assert.equal(findCommand('talk', false), undefined) // voice was archived
  assert.equal(findCommand('code', false), undefined)
})

test('productivity: Routines live on the Bot in both modes', () => {
  assert.equal(settingsPage(viewTarget('routines')), null)
  assert.equal(botTabOf(viewTarget('routines')), 'routines')
})

test('research: the Files help line', () => {
  assert.match(helpLine({ view: 'library' }), /notes and documents/)
})
