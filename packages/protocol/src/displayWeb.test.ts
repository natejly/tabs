import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { displayWeb } from './displayWeb.js'

test('checked-in browser-extension display.js matches the generator', () => {
  const file = readFileSync(new URL('../../../clients/browser-extension/display.js', import.meta.url), 'utf8')
  assert.equal(file, displayWeb(), 'stale: run `pnpm --filter @boathouse/desktop exec tsx scripts/display-web.ts`')
})
