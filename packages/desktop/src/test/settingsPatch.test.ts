import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { mergeSettingsPatch, sameSettings } from '../renderer/src/lib/settingsPatch'

test('mergeSettingsPatch: top-level keys replace, nested records merge one level, the input is untouched', () => {
  const cur = { ...DEFAULT_SETTINGS, trustedDomains: ['a.com'], agentBox: 'm1' }
  const n = mergeSettingsPatch(cur, { theme: DEFAULT_SETTINGS.theme === 'dark' ? 'light' : 'dark', agentBox: null, budget: { ntfy: false }, loop: { maxRounds: 7 } as typeof cur.loop, trustedDomains: ['b.com'] })
  assert.notEqual(n.theme, cur.theme)
  assert.equal(n.agentBox, null)
  assert.deepEqual(n.trustedDomains, ['b.com']) // arrays replace
  assert.equal(n.budget.ntfy, false)
  assert.deepEqual([n.loop.maxRounds, n.loop.persistence], [7, cur.loop.persistence]) // untouched nested keys kept
  assert.equal(cur.budget.ntfy, DEFAULT_SETTINGS.budget.ntfy)
  assert.equal(n.context, cur.context) // keys not in the patch keep identity
})

test('sameSettings keeps the current object for an identical copy', () => {
  assert.equal(sameSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS }), DEFAULT_SETTINGS)
  const d = { ...DEFAULT_SETTINGS, accent: 'x-changed' as never }
  assert.equal(sameSettings(DEFAULT_SETTINGS, d), d)
})
