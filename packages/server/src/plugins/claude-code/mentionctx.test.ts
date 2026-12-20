import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterPrs, mentionTail } from './mentionctx.js'

test('mentionTail names models and PRs, drops bad ids', () => {
  assert.equal(mentionTail(), '')
  const t = mentionTail(['opus', 'bad id!', 'opus'], [12, -1, 3.5])
  assert.match(t, /`opus`/); assert.doesNotMatch(t, /bad id/); assert.match(t, /#12/); assert.doesNotMatch(t, /#-1|#3\.5/)
})
test('filterPrs: digits by number prefix, words by title', () => {
  const all = [{ number: 12, title: 'Fix login' }, { number: 120, title: 'Add Docs' }]
  assert.deepEqual(filterPrs(all, '12').map((p) => p.number), [12, 120])
  assert.deepEqual(filterPrs(all, 'docs').map((p) => p.number), [120])
})

import { env as cliEnv } from './forge/cli.js'
import { gitlab } from './forge/gitlab.js'
import { forgejo } from './forge/forgejo.js'
import { azure } from './forge/azure.js'
test('mentionTail names computers, cleaned', () => {
  assert.match(mentionTail([], [], ['Studio "Mac"\n`x`']), /"Studio  Mac   x "/)
})
test('forges list open change requests through their read-only CLI call', async () => {
  const real = cliEnv.execFile
  try {
    cliEnv.execFile = async (file) => ({ stdout: file === 'glab' ? '[{"iid":7,"title":"A"},{"title":"bad"}]' : file === 'tea' ? '[{"index":"3","title":"B"}]' : '[{"pullRequestId":9,"title":"C"}]' })
    assert.deepEqual(await gitlab.list!('/x'), [{ number: 7, title: 'A' }])
    assert.deepEqual(await forgejo.list!('/x'), [{ number: 3, title: 'B' }])
    assert.deepEqual(await azure.list!('/x'), [{ number: 9, title: 'C' }])
  } finally { cliEnv.execFile = real }
})
