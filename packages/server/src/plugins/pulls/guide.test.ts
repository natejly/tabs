import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffTextOf, factsOfDiff } from './guide.js'
import { splitDiff } from './review.js'

const files = splitDiff('diff --git a/src/auth/login.ts b/src/auth/login.ts\n--- a/src/auth/login.ts\n+++ b/src/auth/login.ts\n@@ -1 +1,2 @@\n-old\n+new\n+more\ndiff --git a/.env b/.env\n--- a/.env\n+++ b/.env\n@@ -1 +1 @@\n-A=1\n+A=sekrit\ndiff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n--- a/pnpm-lock.yaml\n+++ b/pnpm-lock.yaml\n@@ -1 +1 @@\n-x\n+lockline\n')

test('a pull request\'s facts are counted from its patches, risky paths flagged', () => {
  const f = factsOfDiff('main', 'feat', files)
  assert.deepEqual([f.files[0]!.add, f.files[0]!.del, f.files[0]!.flags], [2, 1, ['auth']])
  assert.equal(f.add, 4)
})

test('the model never reads a secret file or a lockfile', () => {
  const t = diffTextOf(files)
  assert.match(t, /\+new/)
  assert.doesNotMatch(t, /sekrit|lockline/)
})
