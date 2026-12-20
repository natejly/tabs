import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Comment, Event, Summary } from '../renderer/src/plugins/issues/api'
import { DEFAULT_FILTERS, distinct, eventText, feedOf, loadViews, paramsOf, pastedIssue, sameFilters } from '../renderer/src/plugins/issues/model'

test('filters become the server query, "any" is no filter', () => {
  assert.deepEqual(paramsOf(DEFAULT_FILTERS), { state: 'open', involvement: 'all', sort: 'updated' })
  assert.deepEqual(paramsOf({ ...DEFAULT_FILTERS, q: ' crash ', label: 'bug', tracker: 'linear', scope: 'ENG' }), { state: 'open', involvement: 'all', sort: 'updated', q: 'crash', label: 'bug', tracker: 'linear', scope: 'ENG' })
  assert.ok(sameFilters(DEFAULT_FILTERS, { ...DEFAULT_FILTERS })); assert.ok(!sameFilters(DEFAULT_FILTERS, { ...DEFAULT_FILTERS, state: 'closed' }))
})
test('saved views survive bad storage and older shapes', () => {
  assert.deepEqual(loadViews('nope'), []); assert.deepEqual(loadViews(null), [])
  assert.deepEqual(loadViews('[{"id":"1","name":"Mine","filters":{"state":"closed"}},{"bad":1}]'), [{ id: '1', name: 'Mine', filters: { ...DEFAULT_FILTERS, state: 'closed' } }])
})
test('a pasted issue address opens, other text searches', () => {
  assert.ok(pastedIssue('https://github.com/a/b/issues/3')); assert.ok(pastedIssue('https://acme.atlassian.net/browse/ABC-9')); assert.ok(pastedIssue('https://linear.app/x/issue/ENG-1/y'))
  assert.equal(pastedIssue('https://github.com/a/b/pull/3'), undefined); assert.equal(pastedIssue('crash on save'), undefined)
})
test('comments and events read as one time-ordered feed', () => {
  const c = (id: string, at: string): Comment => ({ id, author: { login: 'a' }, body: id, createdAt: at, url: null })
  const e: Event = { id: 'e', kind: 'labeled', actor: { login: 'ann' }, createdAt: '2026-01-02', detail: 'bug' }
  assert.deepEqual(feedOf([c('c2', '2026-01-03'), c('c1', '2026-01-01')], [e]).map((x) => x.at), ['2026-01-01', '2026-01-02', '2026-01-03'])
  assert.equal(eventText(e), 'ann added label bug'); assert.equal(eventText({ ...e, actor: null, kind: 'closed', detail: null }), 'Someone closed this')
  assert.deepEqual(distinct([{ labels: [{ name: 'b' }, { name: 'a' }] }, { labels: [{ name: 'a' }] }] as Summary[], (r) => r.labels.map((l) => l.name)), ['a', 'b'])
})
