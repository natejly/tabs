import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { ALIASES, SETTINGS_PAGES } from '../renderer/src/lib/nav'
import { PAGE_LABELS, pageOf } from '../../e2e/settingsNav'

test('e2e openSettingsPage labels equal the nav labels in Settings.tsx', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../renderer/src/pages/Settings.tsx'), 'utf8')
  for (const id of SETTINGS_PAGES) {
    const m = new RegExp(`['"]?${id.replace('/', '\\/')}['"]?: \\{ label: '([^']+)'`).exec(src)
    assert.equal(PAGE_LABELS[id], m?.[1], id)
  }
})

test('e2e pageOf resolves every retired id through the lib/nav alias map, plus old tab labels', () => {
  for (const [old, now] of Object.entries(ALIASES)) assert.equal(pageOf(old), now, old)
  for (const id of SETTINGS_PAGES) assert.equal(pageOf(id), id)
  assert.equal(pageOf('Raw health'), 'advanced/logs')
  assert.equal(pageOf('Loop log'), 'advanced/logs')
  assert.equal(pageOf('Autonomy'), 'privacy')
  assert.equal(pageOf('Models'), 'models')
  assert.equal(pageOf('providers'), 'models')
  assert.equal(pageOf('rawhealth'), 'advanced/logs')
  assert.equal(pageOf('Usage'), 'usage')
  assert.throws(() => pageOf('nope'))
})
