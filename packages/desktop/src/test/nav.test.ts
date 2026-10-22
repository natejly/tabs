import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADVANCED_PAGES, VIEWS, settingsPage, viewTarget } from '../renderer/src/lib/nav'

test('deep links map to settings pages', () => {
  assert.equal(settingsPage('usage'), 'usage')
  assert.equal(settingsPage('activity'), 'activity')
  assert.equal(settingsPage('settings:server'), 'server')
  assert.equal(settingsPage('settings:apps'), null)
  assert.equal(viewTarget('settings:apps'), 'apps')
  assert.equal(settingsPage('settings:plugins'), 'plugins')
  assert.equal(settingsPage('settings:nope'), null)
  assert.equal(settingsPage('settings'), null)
  assert.equal(settingsPage('library'), null)
  assert.equal(settingsPage('server'), null)
})

test('inbox is a navigable view', () => {
  assert.ok((VIEWS as readonly string[]).includes('inbox'))
})
