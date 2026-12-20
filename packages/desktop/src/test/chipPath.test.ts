import assert from 'node:assert/strict'
import { test } from 'node:test'
import { absoluteIn } from '../shared/chipPath'

test('a tool row path resolves inside the session folder only', () => {
  assert.equal(absoluteIn('/w/repo', 'src/a.ts'), '/w/repo/src/a.ts')
  assert.equal(absoluteIn('/w/repo/', './src/a.ts'), '/w/repo/src/a.ts')
  assert.equal(absoluteIn('/w/repo', '/etc/hosts'), '/etc/hosts') // absolute: the main process re-checks it exists and is a file
  assert.equal(absoluteIn('/w/repo', '../secret'), undefined)
  assert.equal(absoluteIn('/w/repo', 'a/../../x'), undefined)
  assert.equal(absoluteIn(undefined, 'a.ts'), undefined)
  assert.equal(absoluteIn('/w', 'a\0b'), undefined)
  assert.equal(absoluteIn('/w', ''), undefined)
})
