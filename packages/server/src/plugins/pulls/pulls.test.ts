import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { ghAllowed, PREVIEW_FIELDS } from './ghrun.js'
import { actionCalls, breakdownOf, detailOf, kindOf, rowOf } from './pulls.js'

const url = 'https://github.com/a/b/pull/7'
test('rowOf rejects non-GitHub PR urls, reads graphql nodes and rolls checks up', () => {
  assert.equal(rowOf({ url: 'https://evil.test/a/b/pull/7', number: 7 }), undefined)
  const r = rowOf({ url, number: 7, title: 't', repository: { nameWithOwner: 'a/b' }, author: { login: 'me' }, reviewDecision: 'CHANGES_REQUESTED', labels: { nodes: [{ name: 'bug' }] }, reviewRequests: { nodes: [{ requestedReviewer: { login: 'x' } }] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } })!
  assert.deepEqual([r.repo, r.checks, r.decision, r.labels, r.reviewers], ['a/b', 'failed', 'changes requested', ['bug'], ['x']])
})
test('detailOf orders the timeline, flags bots, stale and dismissed reviews', () => {
  const d = detailOf({ url, number: 7, state: 'MERGED', headRefOid: 'new', commits: [{ committedDate: '2026-01-04', messageHeadline: 'c' }], comments: [{ id: 'C1', createdAt: '2026-01-01', body: 'hi', author: { login: 'dependabot[bot]' }, reactionGroups: [{ content: 'HEART', users: { totalCount: 2 }, viewerHasReacted: true }] }], reviews: [{ id: 'R1', submittedAt: '2026-01-02', state: 'DISMISSED', commit: { oid: 'old' }, author: { login: 'y' } }], statusCheckRollup: [{ name: 'ci', conclusion: 'FAILURE' }], files: [{ path: 'a.test.ts', additions: 3, deletions: 1 }, { path: 'src/a.ts', additions: 5, deletions: 0 }] })!
  assert.equal(d.state, 'merged'); assert.equal(d.checks, 'failed')
  assert.deepEqual(d.timeline.map((t) => t.kind), ['comment', 'review', 'commit'])
  assert.equal(d.timeline[0]!.bot, true); assert.equal(d.timeline[0]!.reactions[0]!.mine, true)
  assert.equal(d.timeline[1]!.stale, true); assert.equal(d.timeline[1]!.dismissed, true)
  assert.deepEqual(d.breakdown, { code: 5, tests: 4, mocks: 0, generated: 0, docs: 0 })
})
test('change kinds by path', () => {
  assert.deepEqual(['pnpm-lock.yaml', 'docs/a.ts', 'x/__mocks__/m.ts', 'src/a.spec.ts', 'src/a.ts'].map(kindOf), ['generated', 'docs', 'mocks', 'tests', 'code'])
  assert.equal(breakdownOf([]).code, 0)
})
test('every action builds a call the allowlist accepts, and nothing else is accepted', () => {
  const base = { url, id: 'PR_abc=', branch: 'feat/x', method: 'rebase' as const }
  for (const action of ['merge', 'auto-merge', 'disable-auto', 'ready', 'draft', 'close', 'reopen', 'update-branch', 'revert', 'dequeue', 'delete-branch', 'maintainer-edits'] as const)
    for (const call of actionCalls({ ...base, action, deleteBranch: true, comment: 'why', rebase: true }, 'squash')) assert.ok(ghAllowed(call), call.join(' '))
  assert.deepEqual(actionCalls({ url, action: 'merge' }, 'squash')[0], ['pr', 'merge', url, '--squash'])
  assert.ok(ghAllowed(['pr', 'view', url, '--json', PREVIEW_FIELDS]))
  assert.ok(!ghAllowed(['pr', 'create'])); assert.ok(!ghAllowed(['pr', 'merge', 'https://evil.test/a/b/pull/1', '--squash'])); assert.ok(!ghAllowed(['api', '-X', 'DELETE', 'repos/a/b/git/refs/heads/../x']))
  assert.ok(!ghAllowed(['api', 'graphql', '-f', 'query=mutation{deleteRepo}', '-f', 'id=x']))
})

import { glabRow } from './glab.js'
test('glabRow maps a merge request and rejects odd addresses', () => {
  const r = glabRow({ iid: 4, title: 'T', web_url: 'https://gitlab.com/g/p/-/merge_requests/4', state: 'opened', draft: true, author: { username: 'u' }, head_pipeline: { status: 'failed' }, labels: ['x'], references: { full: 'g/p!4' } })!
  assert.deepEqual([r.repo, r.checks, r.draft, r.host, r.state], ['g/p', 'failed', true, 'gitlab', 'open'])
  assert.equal(glabRow({ iid: 4, web_url: 'http://evil/x/-/merge_requests/4' }), undefined)
})

import { artifactsOf } from './pulls.js'
test('artifacts: markdown notes inline, html pages by flag and on request, over-size html dropped', () => {
  const rows = [{ number: 1, name: 'Notes', type: 'generic', body: '# hi', updated_by_actor: { login: 'bot' }, commit_oid: 'abc1234' }, { number: 2, name: 'Page', type: 'embedded_html', body: '<b>x</b>', updated_at: 'T' }, { number: 3, name: 'Big', type: 'embedded_html', body: 'x'.repeat(2 * 1024 * 1024 + 1) }]
  const a = artifactsOf(rows)
  assert.deepEqual(a.items.map((i) => [i.markdown, i.htmlUpdatedAt]), [['# hi', undefined], [null, 'T'], [null, undefined]])
  assert.equal(a.items[0]!.author, 'bot'); assert.equal(a.html, undefined)
  assert.equal(artifactsOf(rows, 2).html, '<b>x</b>'); assert.equal(artifactsOf(rows, 3).html, undefined)
  assert.ok(ghAllowed(['api', 'repos/a/b/pulls/7/artifacts?per_page=5&page=1&commit_oid=abc1234'])); assert.ok(!ghAllowed(['api', 'repos/a/b/pulls/7/artifacts?per_page=500&page=1']))
})
test('merge with cleaned message pins the head and the call is allowed', () => {
  const c = actionCalls({ url, action: 'merge', deleteBranch: true }, 'squash', 'cleaned', 'abc1234')[0]!
  assert.ok(c.includes('--match-head-commit') && ghAllowed(c), c.join(' '))
  assert.ok(ghAllowed(actionCalls({ url, action: 'auto-merge' }, 'merge', 'cleaned', 'abc1234')[0]!))
  assert.deepEqual(actionCalls({ url, action: 'merge' }, 'squash', 'cleaned')[0], ['pr', 'merge', url, '--squash']) // no head, no custom message
})

import { azureRow, teaRow } from './hosts.js'
test('azure and forgejo rows: mapped, other hosts and other repos dropped', () => {
  const a = azureRow({ pullRequestId: 3, title: 'T', status: 'active', isDraft: true, createdBy: { uniqueName: 'Me@x.io', displayName: 'Me' }, repository: { name: 'r', webUrl: 'https://dev.azure.com/o/p/_git/r', project: { name: 'p' } }, reviewers: [{ uniqueName: 'b@x.io', vote: -10 }] })!
  assert.deepEqual([a.row.url, a.row.repo, a.row.draft, a.row.decision, a.row.host, a.author], ['https://dev.azure.com/o/p/_git/r/pullrequest/3', 'p/r', true, 'changes requested', 'azure', 'me@x.io'])
  assert.equal(azureRow({ pullRequestId: 3, repository: { webUrl: 'http://evil/x' } }), undefined)
  const remote = { host: 'git.example.org', path: '/o/r' }
  const f = teaRow({ index: '4', title: 'WIP: x', state: 'open', url: 'https://git.example.org/o/r/pulls/4', author: 'Ann' }, remote, 'open')!
  assert.deepEqual([f.row.number, f.row.draft, f.row.repo, f.row.host, f.author], [4, true, 'o/r', 'forgejo', 'ann'])
  assert.equal(teaRow({ index: '4', url: 'https://evil.example/o/r/pulls/4' }, remote, 'all'), undefined)
  assert.equal(teaRow({ index: '4', url: 'https://git.example.org/other/r/pulls/4' }, remote, 'all'), undefined)
  assert.equal(teaRow({ index: '4', state: 'closed', url: 'https://git.example.org/o/r/pulls/4' }, remote, 'open'), undefined)
})

import { act, sameHead } from './pulls.js'
test('sec-9-09: a merge is pinned to the head the owner read; without one it is refused before gh runs', async () => {
  const sha = 'abc1234def5678'
  for (const action of ['merge', 'auto-merge'] as const) {
    const call = actionCalls({ url, action, sha, deleteBranch: true }, 'squash')[0]!
    assert.deepEqual(call.slice(call.indexOf('--match-head-commit'), call.indexOf('--match-head-commit') + 2), ['--match-head-commit', sha])
    assert.ok(ghAllowed(call), call.join(' '))
  }
  assert.deepEqual(actionCalls({ url, action: 'merge', sha }, 'merge')[0], ['pr', 'merge', url, '--merge', '--match-head-commit', sha])
  assert.deepEqual(actionCalls({ url, action: 'merge', sha }, 'squash', 'cleaned', 'ffff000')[0], ['pr', 'merge', url, '--squash', '--body', 'cleaned', '--match-head-commit', 'ffff000']) // the cleaned message is for the head it was built from, which act() has checked equals sha
  assert.ok(!ghAllowed(['pr', 'merge', url, '--squash', '--match-head-commit', '--delete-branch'])) // the pin needs a sha
  assert.ok(!ghAllowed(['pr', 'merge', url, '--squash', '--match-head-commit', 'not-a-sha']))
  for (const action of ['merge', 'auto-merge'] as const) await assert.rejects(act({} as never, { url, action }), (e: { status?: number }) => e.status === 400)
})
test('sameHead compares the reviewed commit with the current one, a short sha included', () => {
  assert.ok(sameHead('abc1234', 'abc1234def'))
  assert.ok(sameHead('abc1234def', 'abc1234def'))
  for (const [a, b] of [[undefined, 'abc1234'], ['abc1234', ''], ['abc123', 'abc1234def'], ['abc1235', 'abc1234def'], ['', 'abc']] as const) assert.ok(!sameHead(a, b), `${a} vs ${b}`)
})

test('the settings route answers: it lists the computers gh can run on', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const r = await createApp(m.ctx, 'tok').request('/api/pulls/config', { headers: { authorization: 'Bearer tok' } })
    assert.equal(r.status, 200)
    assert.deepEqual(((await r.json()) as { machines: unknown[] }).machines, [])
  } finally { m.cleanup() }
})
