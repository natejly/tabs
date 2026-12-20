import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePrInput } from '../claude-code/prcheckout.js'
import { ghAllowed } from './ghrun.js'
import { reviewMutation, splitDiff, threadsOf } from './review.js'

test('splitDiff reads status, binary and path per file', () => {
  const f = splitDiff('diff --git a/a.ts b/a.ts\nnew file mode 100644\n--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+x\ndiff --git a/b.png b/b.png\nBinary files a/b.png and b/b.png differ\ndiff --git a/c b/c\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-y\n')
  assert.deepEqual(f.map((x) => [x.path, x.status, !!x.binary]), [['a.ts', 'A', false], ['b.png', 'M', true], ['c', 'D', false]])
})

test('a review mutation is the owner-press shape and escapes the text', () => {
  const q = reviewMutation('PR_id=', 'REQUEST_CHANGES', 'say "no"\nplease', 'abc1234', [{ path: 'a.ts', line: 3, startLine: 2, side: 'RIGHT', body: 'x\\y' }])
  assert.ok(ghAllowed(['api', 'graphql', '-f', `query=${q}`]))
  assert.match(q, /body:"say \\"no\\"\\nplease"/)
  assert.match(q, /startLine:2,startSide:RIGHT/)
  assert.ok(!ghAllowed(['api', 'graphql', '-f', 'query=mutation{deleteRepository(input:{})}']))
})

test('thread read and the head check are allowed, a bare gh pr diff of a foreign url is not', () => {
  assert.ok(ghAllowed(['pr', 'diff', 'https://github.com/o/r/pull/4']))
  assert.ok(!ghAllowed(['pr', 'diff', 'https://evil.example/o/r/pull/4']))
  const r = threadsOf({ data: { repository: { pullRequest: { id: 'P', headRefOid: 'abc', reviewThreads: { nodes: [{ id: 'T', path: 'a.ts', line: 5, diffSide: 'LEFT', isResolved: true, comments: { nodes: [{ id: 'C', body: 'hi', author: { login: 'u' } }] } }] } } } } })
  assert.equal(r.threads[0]!.side, 'LEFT')
  assert.equal(r.threads[0]!.comments[0]!.who, 'u')
})

test('parsePrInput takes an address, #n, n and a pasted gh command', () => {
  assert.deepEqual(parsePrInput('https://github.com/O/r/pull/12/files'), { ref: 'https://github.com/O/r/pull/12', repo: 'o/r' })
  assert.deepEqual(parsePrInput('#42'), { ref: '42' })
  assert.deepEqual(parsePrInput('gh pr checkout 42 -R o/r'), { ref: '42', repo: 'o/r' })
  assert.equal(parsePrInput('hello'), undefined)
})
