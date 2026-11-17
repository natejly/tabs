import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { generate, OUT } from '../../../../scripts/ui-reference'

test('docs/ui/REFERENCE.md is current (run `pnpm ui:ref` to regenerate)', () => {
  assert.equal(readFileSync(OUT, 'utf8'), generate(), 'docs/ui/REFERENCE.md is stale: run `pnpm ui:ref` and commit it')
})
