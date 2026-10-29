import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { themeWeb } from './themeWeb.js'

test('checked-in browser-extension themes.js matches the generator', () => {
  const file = readFileSync(new URL('../../../clients/browser-extension/themes.js', import.meta.url), 'utf8')
  assert.equal(file, themeWeb(), 'stale: run `pnpm --filter @boathouse/desktop exec tsx scripts/theme-web.ts`')
})
