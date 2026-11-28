import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brandHomepage } from '../renderer/src/components/apps/AppIcon'
import { linkIconPlan } from '../renderer/src/lib/linkicons/known'
import { visibleSettingsPages } from '../renderer/src/lib/nav'

test('Models, Safety, Shortcuts and Advanced settings pages show without Dev mode', () => {
  for (const p of ['models', 'safety', 'shortcuts', 'advanced']) assert.ok(visibleSettingsPages(false).includes(p as never), p)
})

test('built-in apps resolve to a bundled brand mark', () => {
  for (const name of ['Claude Code', 'ChatGPT plan', 'Messages']) {
    assert.equal(linkIconPlan(brandHomepage(name))?.kind, 'known', name)
  }
  assert.equal(brandHomepage('Acme', 'https://x.example'), 'https://x.example')
})
