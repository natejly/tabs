import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { extract } from './extract.js'

// Pool of 2: a third concurrent extract waits for a slot instead of failing.
test('three concurrent extracts all succeed', { timeout: 120_000 }, async () => {
  const bytes = fs.readFileSync(new URL('./fixtures/hello.pdf', import.meta.url))
  const r = await Promise.all([1, 2, 3].map(() => extract('pdf', bytes)))
  for (const x of r) assert.match(x.text, /\S/)
})
