import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renameKeepingExt, stemOf } from '../renderer/src/lib/fileActions'

test('keeps the extension when none typed', () => assert.equal(renameKeepingExt('plan.md', 'roadmap'), 'roadmap.md'))
test('an explicit extension wins', () => assert.equal(renameKeepingExt('plan.md', 'roadmap.txt'), 'roadmap.txt'))
test('no extension stays bare', () => assert.equal(renameKeepingExt('README', 'notes'), 'notes'))
test('rejects empty and slashes', () => {
  assert.equal(renameKeepingExt('a.md', '  '), null)
  assert.equal(renameKeepingExt('a.md', 'x/y'), null)
})
test('stemOf', () => { assert.equal(stemOf('a.b.md'), 'a.b'); assert.equal(stemOf('.env'), '.env') })
