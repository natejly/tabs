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
  assert.match(measuredLine({ at: 1, commitsAhead: 0, baseStale: true }), /base not refreshed \(offline\)/)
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
