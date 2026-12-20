import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeRemote } from './remote.js'

test('checkouts of one repository share one identity whatever the remote form', () => {
  const want = 'github.com/acme/tabs'
  for (const u of ['git@github.com:acme/tabs.git', 'https://github.com/Acme/Tabs.git', 'https://user@github.com/acme/tabs/', 'ssh://git@github.com:22/acme/tabs.git']) assert.equal(normalizeRemote(u), want, u)
  assert.notEqual(normalizeRemote('git@github.com:acme/other.git'), want)
})
