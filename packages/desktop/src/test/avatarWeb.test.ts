import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { avatarWebJs } from '../../scripts/avatar-tables'

test('checked-in browser-extension avatar-art.js matches the generator', () => {
  const file = readFileSync(new URL('../../../../clients/browser-extension/avatar-art.js', import.meta.url), 'utf8')
  assert.equal(file, avatarWebJs(), 'stale: run `pnpm --filter @boathouse/desktop exec tsx --tsconfig tsconfig.web.json scripts/avatar-web.tsx`')
})
