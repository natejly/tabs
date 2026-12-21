import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../../testutil.js' // first, then the plugin: the other claude-code tests load in this order (import cycle)
import './index.js'
import { diffSnap, snapOf, type PrSnap } from './prwatch.js'
import { gh, GhRefused, Q_REPLY, Q_THREADS, env as ghEnv } from './gh.js'
import { ownerOf } from './ghacct.js'
import { tailOf } from './prtools.js'

const base: PrSnap = { state: 'open', checks: 'pending', conflict: false, comments: 1, reviews: 0 }

test('a first read is a baseline, a later one wakes only for what changed', () => {
  assert.deepEqual(diffSnap(undefined, base).events, [])
  assert.deepEqual(diffSnap(base, base).events, [])
  assert.deepEqual(diffSnap(base, { ...base, checks: 'failed' }).events, ['a check failed'])
  assert.deepEqual(diffSnap(base, { ...base, checks: 'passed' }).events, ['the checks passed'])
  assert.deepEqual(diffSnap({ ...base, checks: 'none' }, { ...base, checks: 'passed' }).events, [])
  assert.deepEqual(diffSnap(base, { ...base, conflict: true }).events, ['the branch now conflicts with its base'])
})
test('comments and reviews are comment-only wakes; merge ends watching', () => {
  const d = diffSnap(base, { ...base, comments: 3, reviews: 1, decision: 'CHANGES_REQUESTED' })
  assert.equal(d.commentOnly, true)
  assert.deepEqual(d.events, ['2 new comments', '1 new review (changes requested)'])
  assert.equal(diffSnap(base, { ...base, checks: 'failed', comments: 2 }).commentOnly, false)
  const m = diffSnap(base, { ...base, state: 'merged' })
  assert.equal(m.stop, 'merged')
})
test('snapOf maps gh json; tailOf keeps the end, trims lines and hides secrets', () => {
  const s = snapOf({ state: 'OPEN', mergeable: 'CONFLICTING', headRefOid: 'abc', comments: [{}, {}], reviews: [], statusCheckRollup: [{ conclusion: 'FAILURE' }] })
  assert.deepEqual(s, { state: 'open', head: 'abc', checks: 'failed', conflict: true, comments: 2, reviews: 0, queued: false })
  const t = tailOf(Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n') + '\n' + 'x'.repeat(900), 5)
  const lines = t.split('\n')
  assert.match(lines[0]!, /earlier lines left out/)
  assert.equal(lines.length, 6)
  assert.ok(lines.at(-1)!.length < 410)
})

test('a merge-queue drop wakes; staying queued or merging does not', () => {
  const q = { ...base, queued: true }
  assert.deepEqual(diffSnap(q, { ...base, queued: false }).events, ['it was dropped from the merge queue (auto-merge is off)'])
  assert.equal(diffSnap(q, { ...base, queued: false }).commentOnly, false)
  assert.deepEqual(diffSnap(q, q).events, [])
  assert.equal(diffSnap(q, { ...base, queued: false, state: 'merged' }).stop, 'merged')
  assert.equal(snapOf({ state: 'OPEN', autoMergeRequest: { enabledAt: 'x' } }).queued, true)
})

test('gh allowlist: the pull request tool shapes pass, anything else is refused, and a chosen login rides GH_TOKEN for that call only', async () => {
  const calls: { args: string[]; token?: string }[] = []
  const was = ghEnv.execFile
  ghEnv.execFile = (async (_f: string, args: string[], o: { env: NodeJS.ProcessEnv }) => { calls.push({ args, token: o.env.GH_TOKEN }); return { stdout: args[0] === 'auth' ? 'tok-123\n' : '{}' } }) as typeof ghEnv.execFile
  try {
    await gh(['pr', 'merge', '7', '--squash', '--auto', '--delete-branch'])
    await gh(['pr', 'create', '--base', 'main', '--head', 'x', '--title', 't', '--body', '', '--draft', '--label', 'bug'])
    await gh(['api', 'graphql', '-f', `query=${Q_THREADS}`, '-f', 'owner=o', '-f', 'name=r', '-F', 'number=3'])
    await gh(['api', 'graphql', '-f', `query=${Q_REPLY}`, '-f', 'thread=PRRT_abc123', '-f', 'body=hi'])
    for (const bad of [['pr', 'merge', '7', '--admin'], ['pr', 'merge', '--squash'], ['api', 'graphql', '-f', 'query=mutation{deleteRepository}', '-f', 'owner=o', '-f', 'name=r', '-F', 'number=3'], ['api', 'repos/o/r/issues', '-f', 'body=x'], ['auth', 'token'], ['pr', 'edit', '-1', '--title', 'x']]) await assert.rejects(gh(bad), GhRefused)
    calls.length = 0
    await gh(['pr', 'view', '7', '--json', 'url,number,state,isDraft,headRefName,statusCheckRollup'], undefined, 15_000, 'work-acct')
    assert.deepEqual(calls.map((c) => [c.args[0], c.token]), [['auth', undefined], ['pr', 'tok-123']])
  } finally { ghEnv.execFile = was }
})

test('ownerOf reads the owner from an address or a path', () => {
  assert.equal(ownerOf('https://github.com/Acme/app/pull/3'), 'acme')
  assert.equal(ownerOf('Acme/app'), 'acme')
  assert.equal(ownerOf(undefined), undefined)
})
