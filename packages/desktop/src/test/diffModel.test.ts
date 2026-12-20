import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTree, groupRepos, repoTree, firstChangedLine, isTestFile, matchLines, parsePatch, patchHash, toSplit } from '../renderer/src/plugins/claude-code/diffModel'

const patch = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,4 +1,5 @@\n keep\n-old1\n-old2\n+new1\n+new2\n+new3\n tail\n\\ No newline at end of file\n'

test('context lines carry both line numbers', () => {
  const { lines } = parsePatch(patch)
  assert.deepEqual(lines.filter((l) => l.kind === 'ctx').map((l) => [l.old, l.no]), [[1, 1], [4, 5]])
})

test('toSplit pairs a removal run with the addition run after it', () => {
  const rows = toSplit(parsePatch(patch).lines)
  assert.equal(rows[0]!.span?.kind, 'hunk')
  assert.deepEqual(rows.slice(2, 5).map((r) => [r.left?.text, r.right?.text]), [['old1', 'new1'], ['old2', 'new2'], [undefined, 'new3']])
  assert.deepEqual([rows[1]!.left?.no, rows[1]!.right?.no, rows[5]!.left?.no, rows[5]!.right?.no], [1, 1, 4, 5])
  assert.equal(rows.at(-1)!.span?.kind, 'meta')
})

test('pure additions leave the left side empty', () => {
  const rows = toSplit(parsePatch('@@ -0,0 +1,2 @@\n+a\n+b\n').lines)
  assert.deepEqual(rows.slice(1).map((r) => [r.left, r.right?.text]), [[undefined, 'a'], [undefined, 'b']])
})

test('buildTree: folders first, single-child folders joined', () => {
  const t = buildTree(['z.md', 'src/a/b/c.ts', 'src/a/b/d.ts', 'src/x.ts', 'lib/k/m.ts'])
  assert.deepEqual(t.map((n) => n.name), ['lib/k', 'src', 'z.md'])
  assert.equal(t[0]!.path, 'lib/k')
  const src = t[1]!
  assert.deepEqual(src.children.map((n) => n.name), ['a/b', 'x.ts'])
  assert.deepEqual(src.children[0]!.children.map((n) => n.path), ['src/a/b/c.ts', 'src/a/b/d.ts'])
})

test('isTestFile, patchHash and matchLines', () => {
  assert.ok(['a.test.ts', 'x/b.spec.tsx', 'pkg/tests/c.ts', 'd_test.go', 'src/test_e.py'].every(isTestFile))
  assert.ok(!['src/latest.ts', 'contest/a.ts', 'a.ts'].some(isTestFile))
  assert.equal(patchHash('abc'), patchHash('abc'))
  assert.notEqual(patchHash('abc'), patchHash('abd'))
  assert.deepEqual(matchLines([{ text: 'Foo' }, { text: 'bar' }, { text: 'foobar' }], 'FOO'), [0, 2])
  assert.deepEqual(matchLines([{ text: 'x' }], ''), [])
})

import { shaOfUrl, SHA } from '../renderer/src/plugins/claude-code/tab/diffNav'
test('a commit sha is read from a bare id or a forge commit URL, nothing else', () => {
  assert.equal(shaOfUrl('https://github.com/a/b/commit/ABCDEF1234567'), 'abcdef1234567')
  assert.equal(shaOfUrl('https://gitlab.com/a/b/-/commit/abcdef1?x=1'), 'abcdef1')
  assert.equal(shaOfUrl('https://example.com/commit/xyz'), undefined)
  assert.ok(SHA.test('abcdef1') && !SHA.test('abcdef') && !SHA.test('ABCDEF1'))
})

test('open in editor starts at the first added line', () => {
  assert.deepEqual(firstChangedLine(parsePatch(patch).lines), { line: 2 })
  assert.equal(firstChangedLine(parsePatch('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,1 @@\n-x\n y\n').lines), undefined)
})

test('turn diffs group files by repository, and a single repository stays a plain list', () => {
  const f = (path: string, repo?: string) => ({ path, repo })
  assert.equal(groupRepos([f('a', 'x'), f('b', 'x')]), null)
  const g = groupRepos([f('web/a', 'web'), f('README', 'proj'), f('web/b', 'web')])!
  assert.deepEqual(g.repos, ['web', 'proj'])
  assert.deepEqual(g.files.map((x) => x.path), ['web/a', 'web/b', 'README'])
  assert.deepEqual(repoTree(g).map((n) => [n.name, n.children.length]), [['web', 1], ['proj', 1]])
})
