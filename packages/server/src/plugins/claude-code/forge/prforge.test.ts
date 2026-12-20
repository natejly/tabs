import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import '../../../testutil.js' // first, then the plugin: the other claude-code tests load in this order (import cycle)
import '../index.js'
import { forgeOf, forgeProblem } from './index.js'
import { setForgesOff } from './offer.js'
import { fakeForge } from './fakeforge.js'

const REMOTE = { host: 'gitlab.example.com', path: '/o/r' }
const withFake = async (fn: (f: ReturnType<typeof fakeForge>) => Promise<void>): Promise<void> => {
  const f = fakeForge(); const restore = f.install()
  try { await fn(f) } finally { restore(); f.cleanup() }
}

test('GitLab read gives what the watch diffs; comment, ci logs and re-run go through glab', async () => {
  await withFake(async (f) => {
    f.pr('7', { web_url: 'https://gitlab.example.com/o/r/-/merge_requests/7', iid: 7, state: 'opened', source_branch: 'feat', sha: 'abc123', has_conflicts: true, user_notes_count: 4, approved_by: [{}], head_pipeline: { status: 'failed' }, title: 'T' })
    const gl = forgeOf('gitlab')
    const r = await gl.read!('https://gitlab.example.com/o/r/-/merge_requests/7', undefined, REMOTE)
    assert.ok(r.ok)
    assert.deepEqual([r.read.view.checks, r.read.conflict, r.read.comments, r.read.reviews, r.read.view.head], ['failed', true, 4, 1, 'abc123'])
    await gl.comment!('7', 'hello', undefined, REMOTE)
    fs.writeFileSync(path.join(f.dir, 'ciget.json'), JSON.stringify({ jobs: [{ id: 11, name: 'test', status: 'failed' }, { id: 12, name: 'lint', status: 'success' }] }))
    fs.writeFileSync(path.join(f.dir, 'trace.txt'), 'a\nb\nc\n')
    assert.match(await gl.ci!.logs('7', 2, undefined, REMOTE), /test \(job 11\)[\s\S]*b\nc/)
    assert.match(await gl.ci!.rerun('7', undefined, REMOTE), /Retrying test/)
    const calls = f.calls().map((c) => c.slice(1, 3).join(' '))
    assert.ok(['mr note', 'ci get', 'ci trace', 'ci retry'].every((x) => calls.includes(x)), calls.join(','))
  })
})

test('Forgejo read counts comments and mergeability; a provider switched off is not offered', async () => {
  await withFake(async (f) => {
    f.teaList([{ index: '3', state: 'open', head: 'x', url: 'https://git.example.com/o/r/pulls/3', title: 'T', mergeable: 'false', comments: '2' }])
    const r = await forgeOf('forgejo').read!('3', undefined, { host: 'git.example.com', path: '/o/r' })
    assert.ok(r.ok)
    assert.deepEqual([r.read.conflict, r.read.comments], [true, 2])
    setForgesOff(['gitlab'])
    try { assert.match((await forgeProblem('https://gitlab.com/g/r'))!, /switched off in Settings/) } finally { setForgesOff([]) }
  })
})
