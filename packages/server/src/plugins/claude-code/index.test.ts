import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec, setup } from './fakesdk.js'
import { addWorktree } from './git.js'
import plugin, { ORCHESTRATE } from './index.js'
import { sessions } from './store.js'

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })

test('deleting a Bot prunes its sessions\' clean worktree and merged branch, and keeps a dirty one', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-prune-')))
  try {
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    setup(ctx, repo)
    const agentId = ctx.agents.ensureMain().id
    const clean = await addWorktree(repo, 'clean-one', 'HEAD'), dirty = await addWorktree(repo, 'dirty-one', 'HEAD')
    fs.writeFileSync(path.join(dirty.path, 'wip.txt'), 'unfinished')
    sessions(ctx).put(newRec(agentId, clean.path, { branch: clean.branch }))
    sessions(ctx).put(newRec(agentId, dirty.path, { branch: dirty.branch }))
    await plugin.onAgentDelete!(ctx, agentId)
    assert.ok(!fs.existsSync(clean.path))
    assert.ok(!g(repo, 'branch', '--list', 'clean-one').trim())
    assert.ok(fs.existsSync(path.join(dirty.path, 'wip.txt')))
    assert.deepEqual(sessions(ctx).list(agentId), [])
  } finally { fs.rmSync(repo, { recursive: true, force: true }); cleanup() }
})

test('the context is the repo name list (no "report back" promise: a finished session never starts a Bot turn)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try { assert.equal(await plugin.context!(ctx, {} as never, () => true), undefined) } finally { cleanup() } // no approved repos: no line

})

test('with an approved repo the context also carries the orchestration guidance', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setup(ctx, '/tmp/x')
    const line = await plugin.context!(ctx, { id: ctx.agents.ensureMain().id } as never, () => true)
    assert.match(String(line), /^Repos for code start: Repo\./)
    assert.ok(String(line).endsWith(ORCHESTRATE))
  } finally { cleanup() }
})
