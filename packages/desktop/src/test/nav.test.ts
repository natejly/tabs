import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADVANCED_PAGES, VIEWS, resolvePage, settingsPage, viewTarget } from '../renderer/src/lib/nav'

test('deep links map to settings pages', () => {
  assert.equal(settingsPage('usage'), 'usage')
  assert.equal(settingsPage('activity'), 'activity')
  assert.equal(settingsPage('settings:system'), 'system')
  assert.equal(settingsPage('settings:apps'), 'apps')
  assert.equal(settingsPage(viewTarget('apps')), 'apps')
  assert.equal(settingsPage('settings:plugins'), 'apps')
  assert.equal(settingsPage('settings:nope'), null)
  assert.equal(settingsPage('settings'), null)
  assert.equal(settingsPage('library'), null)
  assert.equal(settingsPage('server'), null)
})

test('retired page ids alias to their new home', () => {
  for (const [old, now] of [['plugins', 'apps'], ['providers', 'models'], ['crew', 'limits'], ['server', 'system'], ['computers', 'system']] as const) {
    assert.equal(settingsPage(`settings:${old}`), now)
    assert.equal(resolvePage(old), now)
  }
  assert.equal(resolvePage('apps'), 'apps')
  assert.deepEqual([...ADVANCED_PAGES], ['models', 'context', 'approvals', 'limits', 'system'])
})

test('inbox is a navigable view', () => {
  assert.ok((VIEWS as readonly string[]).includes('inbox'))
  assert.ok(!(VIEWS as readonly string[]).includes('apps'))
})
