import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plainFacts } from './facts.js'

test('plainFacts: the owner reads words, not "Measured: 0 commits ahead of its base"', () => {
  const t = plainFacts({ commitsAhead: 0, filesChanged: 1, insertions: 1, deletions: 0, pushed: false, dirty: true } as never)
  assert.equal(t, 'Nothing committed yet, 1 file changed (+1 −0), changes not saved.')
  assert.doesNotMatch(t, /Measured|ahead|base/)
  assert.equal(plainFacts({ commitsAhead: 2, filesChanged: 3, insertions: 5, deletions: 1, dirty: false } as never), '2 commits, 3 files changed (+5 −1), everything committed.')
  assert.equal(plainFacts(undefined), 'Nothing could be read from the task.')
})
