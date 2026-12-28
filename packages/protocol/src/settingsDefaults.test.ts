import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, PROJECT_BUILTIN, themeById } from './index.js'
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

test('the default look: Orchid in both halves, a wide chat column, replies shown a paragraph at a time', () => {
  assert.equal(DEFAULT_SETTINGS.theme, 'orchid-dark')
  assert.equal(DEFAULT_SETTINGS.themeDark, DEFAULT_SETTINGS.theme)
  assert.equal(DEFAULT_SETTINGS.themeLight, 'orchid')
  for (const [id, base] of [[DEFAULT_SETTINGS.themeDark, 'dark'], [DEFAULT_SETTINGS.themeLight, 'light']] as const) {
    assert.equal(themeById(id).id, id, `${id} is a built-in theme`) // a stale id would fall back silently
    assert.equal(themeById(id).base, base)
  }
  assert.equal(DEFAULT_SETTINGS.chatWidth, 'wide')
  assert.equal(DEFAULT_SETTINGS.responseStreaming, 'paragraph')
  assert.equal(PROJECT_BUILTIN.responseStreaming, DEFAULT_SETTINGS.responseStreaming) // the project form's "Built-in default" names the same value
})
