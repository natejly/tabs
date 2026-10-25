import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SURFACES, type Mode } from '@boathouse/protocol'
import { ADVANCED_PAGES, AUTONOMY, VIEWS, autonomyOf, resolvePage, settingsPage, viewTarget, visibleSettingsPages } from '../renderer/src/lib/nav'

test('deep links map to settings pages', () => {
  assert.equal(settingsPage('usage'), 'usage')
  assert.equal(settingsPage('activity'), 'activity')
  assert.equal(settingsPage('settings:system'), 'system')
  assert.equal(settingsPage('settings:computer'), 'computer')
  assert.equal(settingsPage('settings:apps'), 'apps')
  assert.equal(settingsPage(viewTarget('apps')), 'apps')
  assert.equal(settingsPage('settings:plugins'), 'apps')
  assert.equal(settingsPage('settings:nope'), null)
  assert.equal(settingsPage('settings'), null)
  assert.equal(settingsPage('library'), null)
  assert.equal(settingsPage('server'), null)
  assert.equal(settingsPage(viewTarget('routines')), 'routines')
  assert.equal(settingsPage(viewTarget('tasks')), 'routines')
})

test('retired page ids alias to their new home', () => {
  for (const [old, now] of [['plugins', 'apps'], ['providers', 'models'], ['crew', 'limits'], ['server', 'system'], ['computers', 'system'], ['tasks', 'routines']] as const) {
    assert.equal(settingsPage(`settings:${old}`), now)
    assert.equal(resolvePage(old), now)
  }
  assert.equal(resolvePage('apps'), 'apps')
  assert.deepEqual([...ADVANCED_PAGES], ['context', 'approvals', 'limits', 'loop'])
  assert.deepEqual(visibleSettingsPages(false), ['general', 'appearance', 'apps', 'devices', 'usage', 'models', 'system'])
  assert.ok(visibleSettingsPages(true).includes('computer'))
  assert.ok(visibleSettingsPages(true).includes('memory'))
  assert.ok(visibleSettingsPages(true).includes('appearance'))
})

test('autonomy is one mode, or mixed when surfaces disagree', () => {
  const same = Object.fromEntries(SURFACES.map((s) => [s, 'needs-approval'])) as Record<(typeof SURFACES)[number], Mode>
  assert.equal(autonomyOf(same), 'needs-approval')
  assert.equal(autonomyOf({ ...same, host_shell: 'blocked' }), 'mixed')
  assert.deepEqual(AUTONOMY.map((m) => m.id), ['needs-approval', 'auto-review', 'always-allow', 'blocked'])
})

test('inbox is a navigable view', () => {
  assert.ok((VIEWS as readonly string[]).includes('inbox'))
  assert.ok(!(VIEWS as readonly string[]).includes('apps'))
  assert.ok(!(VIEWS as readonly string[]).includes('tasks'))
  assert.ok(!(VIEWS as readonly string[]).includes('routines'))
})
