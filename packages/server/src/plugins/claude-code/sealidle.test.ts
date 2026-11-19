import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { startCheckpoints } from './checkpoint.js'
import { done, init, installFake, newRec, say, setup } from './fakesdk.js'
import { startSession, stop } from './runner.js'
import { codeBus, sessions } from './store.js'

const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' })
const hasEnd = (cwd: string, sid: string): boolean => g(cwd, 'for-each-ref', `refs/boathouse/checkpoints/${sid}/1-end`).trim().length > 0

for (const origin of ['user', 'agent'] as const) {
  test(`the turn-end checkpoint exists before the session reads idle (${origin}-opened): a file saved the moment it reads idle is not in it`, async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-seal-')))
    g(repo, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'a1\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init')
    const wt = path.join(repo, '.claude', 'worktrees', 'task')
    g(repo, 'worktree', 'add', '-q', '-b', 'task', wt, 'main')
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, repo, {}, true)
    const fake = installFake([[init(), say('done'), done()]])
    const off = startCheckpoints(ctx)
    const idleSaw: boolean[] = []
    const watch = (sid: string, ev: { kind: string; state?: string }): void => { // the owner's view: the instant `idle` is published, is the end checkpoint already there?
      if (ev.kind === 'status' && ev.state === 'idle') idleSaw.push(hasEnd(wt, sid))
    }
    codeBus.on('event', watch as never)
    try {
      const rec = newRec(ctx.agents.ensureMain().id, wt, { origin, branch: 'task', madeWt: wt })
      await startSession(ctx, rec)
      await waitFor(() => sessions(ctx).get(rec.id)!.state === 'idle', 15000)
      assert.deepEqual(idleSaw, [true], 'the end ref was there when idle was published')
      fs.writeFileSync(path.join(wt, 'owner.txt'), 'owner\n') // saved right after idle
      await new Promise((r) => setTimeout(r, 800))
      assert.equal(g(wt, 'ls-tree', '-r', '--name-only', g(wt, 'rev-parse', `refs/boathouse/checkpoints/${rec.id}/1-end`).trim()).includes('owner.txt'), false, 'owner.txt is not in the end snapshot')
    } finally { codeBus.off('event', watch as never); off(); fake.restore(); for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {}); cleanup() }
  })
}
