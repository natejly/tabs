import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capMessage, claimedPr, gather, MESSAGE_CAP, measuredLine, prLine } from './facts.js'
import { checksOf, gh, GhRefused } from './gh.js'
import { git, GitRefused } from './git.js'

test('capMessage: redacts, keeps up to 100,000 characters, and says so when it cuts', () => {
  assert.equal(capMessage('short'), 'short')
  assert.doesNotMatch(capMessage('key sk-abcdefghijklmnopqrstuvwxyz12'), /sk-abcdefgh/)
  const big = capMessage('a'.repeat(MESSAGE_CAP + 50))
  assert.ok(big.startsWith('a'.repeat(MESSAGE_CAP)) && big.endsWith('[cut at 100000 characters]'))
  assert.equal(capMessage('b'.repeat(MESSAGE_CAP)).length, MESSAGE_CAP)
})

test('claimedPr: the last GitHub pull request URL in the message', () => {
  assert.equal(claimedPr('Opened https://github.com/o/r/pull/7 and then https://github.com/o/r/pull/9.'), 'https://github.com/o/r/pull/9')
  assert.equal(claimedPr('see https://github.com/o/r/issues/7 or https://example.com/pull/3'), undefined)
  assert.equal(claimedPr(undefined), undefined)
})

test('measuredLine and prLine: labelled facts, unknowns said as unknown', () => {
  assert.equal(measuredLine({ at: 1, base: 'origin/main', commitsAhead: 1, filesChanged: 1, insertions: 2, deletions: 0, pushed: false, dirty: true }), 'Measured: 1 commit ahead of origin/main, 1 file changed (+2 −0), not pushed, uncommitted changes remain')
  assert.equal(measuredLine({ at: 1 }), 'Measured: git could not be read.')
  assert.match(measuredLine({ at: 1, worktreeGone: true }), /working folder is gone/)
  assert.match(measuredLine({ at: 1, commitsAhead: 0, baseStale: true }), /couldn't check the base branch for updates/)
  assert.match(measuredLine({ at: 1, base: 'main', commitsAhead: 0, baseStale: true }), /couldn't check main for updates$/)
  assert.doesNotMatch(measuredLine({ at: 1, commitsAhead: 0, baseStale: true }), /offline|refreshed/)
  assert.equal(prLine({ at: 1, pr: { url: 'u', number: 1, state: 'open', draft: true, checks: 'pending', verifiedAt: 1 } }), 'PR: u · open (draft) · checks pending')
  assert.equal(prLine({ at: 1, prNote: 'No remote: the work is on branch x only.' }), 'No remote: the work is on branch x only.')
  assert.equal(prLine({ at: 1 }), undefined)
})

test('checksOf: failed beats pending beats passed; none when there are no checks', () => {
  assert.equal(checksOf([]), 'none')
  assert.equal(checksOf(undefined), 'none')
  assert.equal(checksOf([{ conclusion: 'SUCCESS' }, { conclusion: 'SKIPPED' }]), 'passed')
  assert.equal(checksOf([{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS', conclusion: '' }]), 'pending')
  assert.equal(checksOf([{ status: 'IN_PROGRESS', conclusion: '' }, { conclusion: 'FAILURE' }]), 'failed')
  assert.equal(checksOf([{ state: 'PENDING' }]), 'pending')
  assert.equal(checksOf([{ state: 'SUCCESS' }]), 'passed')
})

test('gh wrapper: only --version, auth status and pr view; the server never runs pr create or merge', async () => {
  for (const a of [['pr', 'create'], ['pr', 'merge', '1'], ['pr', 'view', '--web', '--json', 'url'], ['pr', 'view', '1', '--json', 'url,body'], ['api', 'x'], ['auth', 'login'], ['pr', 'view', '-R', '--json', 'url,number,state,isDraft,headRefName,statusCheckRollup']]) {
    await assert.rejects(gh(a), GhRefused, a.join(' '))
  }
})

test('git wrapper: the new read-only shapes work, destructive ones are still refused', async () => {
  for (const a of [['push', 'origin', 'main'], ['rev-list', '--delete', 'x'], ['diff', '--numstat', '--output=/tmp/x', 'HEAD'], ['fetch', '--upload-pack=evil', 'main'], ['remote', 'add', 'x', 'y'], ['remote', 'set-url', 'origin', 'x'], ['fetch', 'origin', '--force'], ['branch', '-D', 'x']]) {
    await assert.rejects(git('/', a), GitRefused, a.join(' '))
  }
})

test('gather never throws: a missing folder and a non-repo give partial facts', async () => {
  const gone = await gather({ cwd: '/definitely/not/here', branch: 'b', now: 5, message: 'hi' })
  assert.deepEqual([gone.worktreeGone, gone.message, gone.at], [true, 'hi', 5])
  const plain = await gather({ cwd: '/tmp', branch: 'b', now: 6, fallbackBase: 'origin/main' })
  assert.equal(plain.commitsAhead, undefined)
  assert.equal(plain.reviewOn, 'local')
})

import fs from 'node:fs'
import path from 'node:path'
import { nameStatus, numstat } from './facts.js'
import { fixture } from './gitfix.js'
test('numstat and nameStatus parse -z output, renames included', () => {
  assert.deepEqual(numstat('3\t1\tsrc/a.ts\0-\t-\tbin.png\0'), [{ path: 'src/a.ts', add: 3, del: 1 }, { path: 'bin.png', add: 0, del: 0 }])
  assert.deepEqual(numstat('0\t0\t\0old name.ts\0new name.ts\0'), [{ path: 'new name.ts', add: 0, del: 0 }])
  assert.deepEqual([...nameStatus('A\0new.py\0M\0a.ts\0D\0gone.ts\0R100\0old.ts\0moved.ts\0T\0link\0')], [['new.py', 'A'], ['a.ts', 'M'], ['gone.ts', 'D'], ['moved.ts', 'R'], ['link', 'M']])
})

test('gather: result.files carries A, M, D and R from git, not M for everything', async () => {
  const fix = fixture()
  try {
    const wt = path.join(fix.repo, '.claude', 'worktrees', 'st')
    fix.g(fix.repo, 'worktree', 'add', '-q', '-b', 'st', wt, 'origin/main')
    const tracked = fix.g(wt, 'ls-files').split('\n').filter(Boolean)
    const [mod, del, mv] = [tracked[0]!, tracked[1], tracked[2]]
    fs.writeFileSync(path.join(wt, mod), `${fs.readFileSync(path.join(wt, mod), 'utf8')}\nmore\n`)
    fs.writeFileSync(path.join(wt, 'added.py'), 'print(1)\n')
    if (del) fix.g(wt, 'rm', '-q', del)
    if (mv) fix.g(wt, 'mv', mv, `${mv}.moved`)
    fix.g(wt, 'add', '-A'); fix.g(wt, 'commit', '-q', '-m', 'x')
    const r = await gather({ cwd: wt, branch: 'st', ship: { mode: 'pr', base: 'origin/main' }, now: 1, noPr: true })
    const by = Object.fromEntries((r.files ?? []).map((f) => [f.path, f.status]))
    assert.equal(by['added.py'], 'A')
    assert.equal(by[mod], 'M')
    if (del) assert.equal(by[del], 'D')
    if (mv) assert.equal(by[`${mv}.moved`], 'R')
    assert.equal(r.filesChanged, (r.files ?? []).length)
  } finally { fs.rmSync(fix.dir, { recursive: true, force: true }) }
})

test('gather: measured again with prev (as a rewind does) drops the files the rewind removed', async () => {
  const fix = fixture()
  try {
    const wt = path.join(fix.repo, '.claude', 'worktrees', 'rw')
    fix.g(fix.repo, 'worktree', 'add', '-q', '-b', 'rw', wt, 'origin/main')
    fs.writeFileSync(path.join(wt, 'one.ts'), 'a\n'); fs.writeFileSync(path.join(wt, 'two.ts'), 'b\nc\n')
    const first = await gather({ cwd: wt, branch: 'rw', ship: { mode: 'pr', base: 'origin/main' }, now: 1, noPr: true })
    assert.equal(first.filesChanged, 2)
    fs.rmSync(path.join(wt, 'two.ts')) // the rewind removed it
    const again = await gather({ cwd: wt, branch: 'rw', ship: { mode: 'pr', base: 'origin/main' }, prev: first, now: 2, noPr: true })
    assert.deepEqual([again.filesChanged, again.insertions, again.files?.map((f) => f.path)], [1, 1, ['one.ts']])
  } finally { fs.rmSync(fix.dir, { recursive: true, force: true }) }
})

test('gather: uncommitted edits and new untracked files count as the session\'s change (what the Diff tab shows)', async () => {
  const fix = fixture()
  try {
    const wt = path.join(fix.repo, '.claude', 'worktrees', 'dirty')
    fix.g(fix.repo, 'worktree', 'add', '-q', '-b', 'dirty', wt, 'origin/main')
    const [mod] = fix.g(wt, 'ls-files').split('\n').filter(Boolean)
    fs.writeFileSync(path.join(wt, mod!), `${fs.readFileSync(path.join(wt, mod!), 'utf8')}\nmore\n`)
    fs.writeFileSync(path.join(wt, 'fresh.ts'), 'a\nb\n')
    const r = await gather({ cwd: wt, branch: 'dirty', ship: { mode: 'pr', base: 'origin/main' }, now: 1, noPr: true })
    assert.equal(r.commitsAhead, 0)
    assert.equal(r.dirty, true)
    assert.equal(r.filesChanged, 2)
    assert.equal(r.insertions, 4)
    assert.deepEqual(Object.fromEntries((r.files ?? []).map((f) => [f.path, f.status])), { [mod!]: 'M', 'fresh.ts': 'A' })
  } finally { fs.rmSync(fix.dir, { recursive: true, force: true }) }
})
