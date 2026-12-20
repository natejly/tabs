import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampTreeW, fileIcon, flattenChain } from '../renderer/src/plugins/claude-code/tab/filesTree'

const d = (path: string) => ({ name: path.split('/').pop()!, path, kind: 'dir' as const })

test('flattens single-folder runs and stops at a branch', () => {
  const nodes = { a: { path: 'a', entries: [d('a/b')], truncated: false }, 'a/b': { path: 'a/b', entries: [d('a/b/c'), d('a/b/x')], truncated: false } }
  assert.deepEqual(flattenChain(d('a'), nodes, new Set(['a', 'a/b'])), { tail: 'a/b', label: 'a/b' })
  assert.deepEqual(flattenChain(d('a'), nodes, new Set()), { tail: 'a', label: 'a' })
})
test('icons and width', () => {
  assert.equal(fileIcon({ name: 'x.ts', kind: 'file' }), 'code')
  assert.equal(fileIcon({ name: 'x.png', kind: 'file' }), 'image')
  assert.equal(clampTreeW(9999), 560)
  assert.equal(clampTreeW(1), 160)
})
