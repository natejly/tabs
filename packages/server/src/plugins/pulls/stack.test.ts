import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ghAllowed } from './ghrun.js'
import { cascadeRebase, mergeScope, stackOf, StackStop, type Git } from './stack.js'

const raw = [{ number: 5, base: { ref: 'main' }, pull_requests: [
  { number: 1, state: 'closed', merged_at: 'x', head: { ref: 'a', sha: 'aaaaaaa' } }, { number: 2, state: 'open', head: { ref: 'b', sha: 'bbbbbbb' } },
  { number: 3, state: 'open', draft: true, head: { ref: 'c', sha: 'ccccccc' } }] }]
test('stack is read and the merge scope names its blocker', () => {
  const st = stackOf(raw, 'o/r')!
  assert.deepEqual(st.layers.map((l) => l.state), ['merged', 'open', 'open'])
  assert.deepEqual([mergeScope(st, 2).layers.map((l) => l.number), mergeScope(st, 2).blocker], [[2], null])
  assert.equal(mergeScope(st, 3).blocker, 'draft-layers'); assert.equal(mergeScope(st, 9).blocker, 'not-in-stack'); assert.equal(stackOf([], 'o/r'), null)
})
test('stack gh calls are allowed, others are not', () => {
  assert.ok(ghAllowed(['api', 'repos/o/r/stacks?pull_request=2'])); assert.ok(ghAllowed(['api', '-X', 'PUT', 'repos/o/r/pulls/2/merge-async', '-f', 'merge_method=squash', '-f', 'merge_action=default', '-f', 'sha=abcdef1']))
  assert.ok(!ghAllowed(['api', '-X', 'PUT', 'repos/o/r/pulls/2/merge', '-f', 'merge_method=squash']))
})
test('rebase goes bottom to top, pushes only moved heads, stops at a conflict', () => {
  const calls: string[][] = []
  const mk = (conflictAt?: string): Git => async (a) => { calls.push(a); if (a[0] === 'rebase' && a[1] === '--quiet' && conflictAt && calls.filter((c) => c[0] === 'checkout').at(-1)![3] === conflictAt) return { code: 1, out: '' }; if (a[0] === 'ls-files') return { code: 0, out: 'u' }; return { code: 0, out: `n${calls.length}` } }
  const layers = [{ number: 2, branch: 'b', sha: 'bbbbbbb' }, { number: 3, branch: 'c', sha: 'ccccccc' }]
  return cascadeRebase(mk(), 'main', layers, 'aaaaaaa').then(async (n) => {
    assert.equal(n, 2); assert.deepEqual(calls.filter((c) => c[0] === 'push').map((c) => c.at(-1)!.split(':')[1]), ['refs/heads/b', 'refs/heads/c'])
    calls.length = 0
    await assert.rejects(cascadeRebase(mk('ccccccc'), 'main', layers), (e) => e instanceof StackStop && e.completed === 1 && /conflicts/.test(e.message))
  })
})
