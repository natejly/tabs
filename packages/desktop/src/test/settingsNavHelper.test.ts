import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SETTINGS_PAGE_LABELS } from '@boathouse/protocol'
import { ALIASES, SETTINGS_PAGES } from '../renderer/src/lib/nav'
import { PAGE_LABELS, pageOf } from '../../e2e/settingsNav'

test('e2e openSettingsPage labels equal the nav labels in Settings.tsx', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../renderer/src/pages/Settings.tsx'), 'utf8')
  assert.match(src, /label: SETTINGS_PAGE_LABELS\[id\]/) // Settings.tsx takes its labels from the shared constants
  for (const id of SETTINGS_PAGES) {
    assert.equal(PAGE_LABELS[id], SETTINGS_PAGE_LABELS[id], id)
  }
})

test('e2e pageOf resolves every retired id through the lib/nav alias map, plus old tab labels', () => {
  for (const [old, now] of Object.entries(ALIASES)) assert.equal(pageOf(old), now, old)
  for (const id of SETTINGS_PAGES) assert.equal(pageOf(id), id)
  assert.equal(pageOf('Raw health'), 'advanced/server')
  assert.equal(pageOf('Loop log'), 'advanced/server')
  assert.equal(pageOf('Autonomy'), 'safety')
  assert.equal(pageOf('Models'), 'models')
  assert.equal(pageOf('providers'), 'models')
  assert.equal(pageOf('rawhealth'), 'advanced/server')
  assert.equal(pageOf('Usage'), 'models')
  assert.equal(pageOf('Approvals & privacy'), 'safety')
  assert.throws(() => pageOf('nope'))
})
