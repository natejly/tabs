import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brandHomepage } from '../renderer/src/components/apps/AppIcon'
import { linkIconPlan } from '../renderer/src/lib/linkicons/known'
import { visibleSettingsPages } from '../renderer/src/lib/nav'

test('Bots & Models settings page shows without Dev mode', () => {
  assert.ok(visibleSettingsPages(false).includes('bots'))
})

test('built-in coding apps resolve to a bundled brand mark', () => {
  for (const name of ['Claude Code', 'Cursor', 'Codex', 'ChatGPT plan', 'Messages']) {
    assert.equal(linkIconPlan(brandHomepage(name))?.kind, 'known', name)
  }
  assert.equal(brandHomepage('Cursor', 'https://x.example'), 'https://x.example')
})
