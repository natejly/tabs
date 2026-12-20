import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actionArgs, detailOf, rowOf } from './pulls.js'

const url = 'https://github.com/a/b/pull/7'
test('rowOf rejects non-GitHub PR urls and reads repo', () => {
  assert.equal(rowOf({ url: 'https://evil.test/a/b/pull/7', number: 7 }), undefined)
  assert.equal(rowOf({ url, number: 7, title: 't', repository: { nameWithOwner: 'a/b' }, author: { login: 'me' } })?.repo, 'a/b')
})
test('detailOf orders the timeline and maps state', () => {
  const d = detailOf({ url, number: 7, state: 'MERGED', commits: [{ committedDate: '2026-01-02', messageHeadline: 'c' }], comments: [{ createdAt: '2026-01-01', body: 'hi', author: { login: 'x' } }], reviews: [], statusCheckRollup: [{ name: 'ci', conclusion: 'FAILURE' }] })!
  assert.equal(d.state, 'merged'); assert.equal(d.checks, 'failed')
  assert.deepEqual(d.timeline.map((t) => t.kind), ['comment', 'commit'])
})
test('actionArgs', () => {
  assert.deepEqual(actionArgs('merge', url), ['pr', 'merge', url, '--squash'])
  assert.deepEqual(actionArgs('auto-merge', url, 'rebase'), ['pr', 'merge', url, '--auto', '--rebase'])
  assert.deepEqual(actionArgs('draft', url), ['pr', 'ready', url, '--undo'])
})
