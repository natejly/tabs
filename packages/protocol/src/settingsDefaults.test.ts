import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from './index.js'
import { defaultsDiff, resetPatch } from './settings-registry.js'

test('defaults diff: nothing differs at defaults; a change shows, resets through a nested copy, and Restore skips Safety', () => {
  assert.deepEqual(defaultsDiff(DEFAULT_SETTINGS, DEFAULT_SETTINGS), [])
  const s = { ...DEFAULT_SETTINGS, theme: 'midnight', budget: { ...DEFAULT_SETTINGS.budget, ntfy: !DEFAULT_SETTINGS.budget.ntfy }, trustedDomains: ['x.test'] } as typeof DEFAULT_SETTINGS
  const d = defaultsDiff(s, DEFAULT_SETTINGS)
  assert.deepEqual(d.map((x) => x.id).sort(), ['appearance.theme', 'autonomy.trusted-domains', 'general.notifications'].sort())
  assert.deepEqual(defaultsDiff(s, DEFAULT_SETTINGS, { all: false }).map((x) => x.id).sort(), ['appearance.theme', 'general.notifications'])
  const p = resetPatch(d, s, DEFAULT_SETTINGS) as Record<string, any>
  assert.equal(p.theme, DEFAULT_SETTINGS.theme)
  assert.deepEqual(p.budget, DEFAULT_SETTINGS.budget) // the rest of budget rides along unchanged
})
