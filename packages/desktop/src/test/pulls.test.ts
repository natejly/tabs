import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_FILTERS, loadViews, matches, parseQuery, pastedPr, sortRows, type Row } from '../renderer/src/plugins/pulls/model'

const row = (o: Partial<Row>): Row => ({ url: 'https://github.com/a/b/pull/1', number: 1, title: 'Fix login', repo: 'a/b', author: 'amy', draft: false, state: 'open', updatedAt: '2026-01-02', createdAt: '2026-01-01', labels: ['bug'], decision: '', checks: 'passed', additions: 1, deletions: 1, reviewers: [], mergeable: 'mergeable', ...o })

test('qualifiers, negation and words filter rows', () => {
  assert.deepEqual(parseQuery('label:"good first issue" -author:bot fix').quals.map((q) => [q.key, q.value, q.neg]), [['label', 'good first issue', false], ['author', 'bot', true]])
  const f = (q: string) => matches(row({}), { ...DEFAULT_FILTERS, q })
  assert.ok(f('label:bug login')); assert.ok(!f('-label:bug')); assert.ok(!f('is:draft')); assert.ok(f('checks:passed repo:a/b')); assert.ok(!f('nomatch'))
})
test('a pasted pull request address is found, plain text is not', () => {
  assert.equal(pastedPr(' https://github.com/a/b/pull/12/files '), 'https://github.com/a/b/pull/12')
  assert.equal(pastedPr('fix login'), undefined)
})
test('blocked on me puts review requests first, readiness puts green approved first, largest by lines', () => {
  const a = row({ url: 'a', reviewers: ['me'], author: 'amy', updatedAt: '2026-01-01' })
  const b = row({ url: 'b', author: 'me', decision: 'changes requested' })
  const c = row({ url: 'c', decision: 'approved', additions: 90, deletions: 9 })
  assert.deepEqual(sortRows([c, b, a], 'blocked', 'me').map((r) => r.url), ['a', 'b', 'c'])
  assert.equal(sortRows([a, c], 'readiness', 'me')[0]!.url, 'c')
  assert.equal(sortRows([a, c], 'largest', 'me')[0]!.url, 'c')
})
test('stored views of the wrong shape are dropped and missing filters get defaults', () => {
  assert.deepEqual(loadViews('nope'), [])
  const v = loadViews(JSON.stringify([{ id: '1', name: 'x', filters: { q: 'a' } }, { bad: 1 }]))
  assert.equal(v.length, 1); assert.equal(v[0]!.filters.sort, 'updated')
})
