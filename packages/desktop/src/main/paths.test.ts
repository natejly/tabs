import assert from 'node:assert/strict'
import { test } from 'node:test'
import { packagedFork } from './paths'

test('packaged children run outside the bundle with Python bytecode off', () => {
  const r = packagedFork({ FOO: '1' }, '/Applications/B.app/Contents/Resources', '/Users/a/.boathouse')
  assert.equal(r.cwd, '/Users/a/.boathouse')
  assert.equal(r.env.PYTHONDONTWRITEBYTECODE, '1')
  assert.equal(r.env.BOATHOUSE_RESOURCES, '/Applications/B.app/Contents/Resources')
  assert.equal(r.env.FOO, '1')
  assert.equal(packagedFork({ PYTHONDONTWRITEBYTECODE: '0' }, '/r', '/d').env.PYTHONDONTWRITEBYTECODE, '0') // an explicit owner choice wins
})
