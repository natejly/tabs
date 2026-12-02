import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mateFor } from '@boathouse/protocol'
import { crewmateWeb } from '../../scripts/crewmate-web'

const file = new URL('../../../../clients/browser-extension/crewmate-engine.js', import.meta.url)

test('checked-in browser-extension crewmate-engine.js matches the generator', async () => {
  assert.equal(readFileSync(file, 'utf8'), await crewmateWeb(), 'stale: run `pnpm --filter @boathouse/desktop exec tsx scripts/crewmate-web.ts`')
})

test('the extension mateFor agrees with protocol mateFor', async () => {
  const mod = await import('data:text/javascript;base64,' + Buffer.from(readFileSync(file, 'utf8')).toString('base64'))
  const ids = ['main', 'a1', 'bot-7', 'kite', 'hex-calendar', '', 'x'.repeat(40)]
  for (const id of ids) assert.deepEqual(mod.mateFor(id), mateFor(id), id)
  assert.deepEqual(mod.mateFor('z', undefined, true), mateFor('z', undefined, true))
  const stored = { mate: { shape: 'hex', color: 'butter' } }
  assert.deepEqual(mod.mateFor('q', stored), mateFor('q', stored))
  assert.deepEqual(mod.mateFor('q', { mate: { shape: 'nope', color: 'x' } }), mateFor('q', { mate: { shape: 'nope', color: 'x' } }))
})
