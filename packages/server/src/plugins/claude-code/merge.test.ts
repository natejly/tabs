import { recentErrors } from '../../errors.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeDiffFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { done, init, installFake, newRec } from './fakesdk.js'
import { mem } from './memory.js'
import { enqueue, idle, push, qaCommandFor, qaReview, recoverMerges } from './merge.js'
import { liveRec, save, startSession, stop } from './runner.js'
import { DEFAULT_CONFIG, merges, saveConfig, sessions, type Rec } from './store.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const hasMergeHead = (cwd: string) => { try { g(cwd, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'); return true } catch { return false } }

interface X {
  ctx: Ctx; target: string; tmp: string; agentId: string
  /** A session on a new branch `name` (one committed file `<name>.txt`), in its own worktree. */
  session(name: string, over?: Partial<Rec>): Rec
  setQa(qa?: string): void
  http(p: string, method?: string, body?: unknown): Promise<Response>
}
function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, opts, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-merge-')))
    const target = path.join(tmp, 'target')
    fs.mkdirSync(target)
    g(target, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(target, 'base.txt'), 'base\n')
    g(target, 'add', '.')
    g(target, 'commit', '-q', '-m', 'init')
    const setQa = (qa?: string) => saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: target, base: 'main', mergeInto: target, ...(qa ? { qa } : {}) }] })
    setQa('true')
    const agentId = ctx.agents.ensureMain().id
    const app = createApp(ctx, 'tok')
    try {
      await fn({
        ctx, target, tmp, agentId,
        session(branch, over = {}) {
          const wt = path.join(tmp, branch)
          g(target, 'worktree', 'add', '-q', '-b', branch, wt, 'main')
          fs.writeFileSync(path.join(wt, `${branch}.txt`), `${branch}\n`)
          g(wt, 'add', '.')
          g(wt, 'commit', '-q', '-m', `add ${branch}`)
          const s = newRec(agentId, wt, { branch, title: `Task ${branch}`, ...over })
          sessions(ctx).put(s)
          return s
        },
        setQa,
        http: async (p, method = 'GET', body) => app.request(`/api/claude-code${p}`, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      })
    } finally {
      await idle(ctx)
      cleanup()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
}
const run = async (x: X, id: string, mode: 'qa' | 'merge' = 'merge') => {
  const job = enqueue(x.ctx, id, mode)
  await idle(x.ctx)
  return merges(x.ctx).get(job.id)!
}

t('uncommitted changes fail the job', async (x) => {
  const s = x.session('feat')
  fs.writeFileSync(path.join(s.cwd, 'dirty.txt'), 'x')
  const j = await run(x, s.id)
  assert.equal(j.state, 'failed')
  assert.match(j.error!, /Uncommitted changes on feat; steer the session to commit first/)
  assert.equal(sessions(x.ctx).get(s.id)!.merge!.state, 'failed')
})

t('QA exit 1 fails with the output tail', async (x) => {
  x.setQa('echo boom-output; exit 1')
  const j = await run(x, x.session('feat').id)
  assert.equal(j.state, 'failed')
  assert.equal(j.qaExit, 1)
  assert.match(j.qaTail!, /boom-output/)
  assert.equal(fs.existsSync(path.join(x.target, 'feat.txt')), false)
})

t('no QA command detected fails; package.json scripts are detected', async (x) => {
  x.setQa(undefined)
  const s = x.session('feat')
  assert.match((await run(x, s.id, 'qa')).error!, /No QA command for this repo/)
  fs.writeFileSync(path.join(s.cwd, 'package.json'), JSON.stringify({ scripts: { test: 'echo hi' } }))
  g(s.cwd, 'add', '.')
  g(s.cwd, 'commit', '-q', '-m', 'pkg')
  const { env } = await import('./merge.js')
  const orig = env.sh
  const seen: string[] = []
  env.sh = async (cmd) => (seen.push(cmd), { exit: 0, out: 'ok' })
  try {
    const j = await run(x, s.id, 'qa')
    assert.equal(j.state, 'passed')
    assert.deepEqual(seen, ['pnpm test'])
  } finally {
    env.sh = orig
  }
})

t('qa mode passes and does not merge', async (x) => {
  const j = await run(x, x.session('feat').id, 'qa')
  assert.equal(j.state, 'passed')
  assert.equal(fs.existsSync(path.join(x.target, 'feat.txt')), false)
})

t('merge into a clean target: merged, merge commit, inbox item with a push action', async (x) => {
  const s = x.session('feat')
  const j = await run(x, s.id)
  assert.equal(j.state, 'merged')
  assert.equal(j.mergedInto, 'main')
  assert.ok(fs.existsSync(path.join(x.target, 'feat.txt')))
  assert.match(g(x.target, 'log', '--merges', '--format=%s'), /Merge branch 'feat'/)
  const item = x.ctx.inbox.get(`merge:${j.id}`)!
  assert.equal(item.title, 'Ready to push: Task feat')
  assert.equal(item.summary, 'Merged feat into main. Push?')
  assert.equal(item.actionable, true)
  assert.deepEqual(item.actions, [{ id: 'push', label: 'Push' }])
  assert.equal(item.agentId, x.agentId)
  assert.equal(sessions(x.ctx).get(s.id)!.merge!.state, 'merged')
})

t('merge without a target fails', async (x) => {
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: x.target, base: 'main', qa: 'true' }] })
  assert.match((await run(x, x.session('feat').id)).error!, /Set a merge target/)
})

t('a conflicting branch ends as conflict, aborted, with the paths listed', async (x) => {
  const wt = path.join(x.tmp, 'feat')
  g(x.target, 'worktree', 'add', '-q', '-b', 'feat', wt, 'main')
  fs.writeFileSync(path.join(wt, 'base.txt'), 'from feat\n')
  g(wt, 'commit', '-q', '-am', 'feat edits base')
  const s = newRec(x.agentId, wt, { branch: 'feat' })
  sessions(x.ctx).put(s)
  fs.writeFileSync(path.join(x.target, 'base.txt'), 'from main\n')
  g(x.target, 'commit', '-q', '-am', 'main edits base')
  const j = await run(x, s.id)
  assert.equal(j.state, 'conflict')
  assert.equal(j.error, 'Conflicts: base.txt')
  assert.equal(hasMergeHead(x.target), false)
  assert.equal(g(x.target, 'status', '--porcelain').trim(), '')
})

t('two jobs run in creation order and never overlap', async (x) => {
  const log = path.join(x.tmp, 'qa.log')
  x.setQa(`echo "start $(basename "$PWD")" >> '${log}'; sleep 0.3; echo "end $(basename "$PWD")" >> '${log}'`)
  const a = x.session('aaa')
  const b = x.session('bbb')
  const ja = enqueue(x.ctx, a.id, 'qa')
  const jb = enqueue(x.ctx, b.id, 'qa')
  assert.throws(() => enqueue(x.ctx, a.id, 'qa'), /already has a merge job/)
  await idle(x.ctx)
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['start aaa', 'end aaa', 'start bbb', 'end bbb'])
  assert.equal(merges(x.ctx).get(ja.id)!.state, 'passed')
  assert.equal(merges(x.ctx).get(jb.id)!.state, 'passed')
  assert.throws(() => enqueue(x.ctx, 'nope', 'qa'), /No such session/)
})

t('push runs a plain git push against a bare remote and retracts the inbox item', async (x) => {
  const bare = path.join(x.tmp, 'remote.git')
  g(x.tmp, 'init', '-q', '--bare', '-b', 'main', bare)
  g(x.target, 'remote', 'add', 'origin', bare)
  g(x.target, 'push', '-q', '-u', 'origin', 'main')
  const j = await run(x, x.session('feat').id)
  assert.equal(j.state, 'merged')
  const queued = merges(x.ctx).put({ ...j, id: 'other', state: 'queued' })
  await assert.rejects(push(x.ctx, queued.id), /Only a merged job/)
  await push(x.ctx, j.id)
  assert.equal(merges(x.ctx).get(j.id)!.state, 'pushed')
  assert.ok(merges(x.ctx).get(j.id)!.pushedAt)
  assert.equal(x.ctx.inbox.get(`merge:${j.id}`), undefined)
  assert.match(g(bare, 'log', '--merges', '--format=%s', 'main'), /Merge branch 'feat'/)
})

t('a failing push keeps merged and records the error', async (x) => {
  const j = await run(x, x.session('feat').id) // no remote configured
  assert.equal(j.state, 'merged')
  await assert.rejects(push(x.ctx, j.id))
  const after = merges(x.ctx).get(j.id)!
  assert.equal(after.state, 'merged')
  assert.ok(after.error)
  assert.ok(x.ctx.inbox.get(`merge:${j.id}`))
})

t('recoverMerges fails a stale running job and aborts a leftover merge', async (x) => {
  const wt = path.join(x.tmp, 'feat')
  g(x.target, 'worktree', 'add', '-q', '-b', 'feat', wt, 'main')
  fs.writeFileSync(path.join(wt, 'base.txt'), 'from feat\n')
  g(wt, 'commit', '-q', '-am', 'feat edits base')
  fs.writeFileSync(path.join(x.target, 'base.txt'), 'from main\n')
  g(x.target, 'commit', '-q', '-am', 'main edits base')
  assert.throws(() => g(x.target, 'merge', '--no-ff', '--no-edit', 'feat'))
  assert.equal(hasMergeHead(x.target), true)
  const s = newRec(x.agentId, wt, { branch: 'feat' })
  sessions(x.ctx).put({ ...s, merge: { jobId: 'j1', state: 'running' } })
  merges(x.ctx).put({ id: 'j1', sessionId: s.id, repoId: 'r1', branch: 'feat', cwd: wt, mode: 'merge', state: 'running', createdAt: 1 })
  await recoverMerges(x.ctx)
  assert.equal(merges(x.ctx).get('j1')!.state, 'failed')
  assert.equal(merges(x.ctx).get('j1')!.error, 'server restarted')
  assert.equal(hasMergeHead(x.target), false)
  assert.equal(sessions(x.ctx).get(s.id)!.merge!.state, 'failed')
})

t('routes: diff shape, merges list/create, DELETE only when queued', async (x) => {
  const s = x.session('feat')
  fs.writeFileSync(path.join(s.cwd, 'untracked.txt'), 'u\n')
  const d = (await (await x.http(`/sessions/${s.id}/diff`)).json()) as { files: CodeDiffFile[] }
  assert.deepEqual(d.files.map((f) => [f.path, f.status]), [['feat.txt', 'A'], ['untracked.txt', '?']])
  assert.match(d.files[0]!.patch!, /\+feat/)
  assert.match(d.files[1]!.patch!, /\+u/)
  assert.equal((await x.http('/sessions/nope/diff')).status, 404)

  const queued = merges(x.ctx).put({ id: 'q1', sessionId: s.id, repoId: 'r1', branch: 'feat', cwd: s.cwd, mode: 'qa', state: 'queued', createdAt: 1 })
  merges(x.ctx).put({ ...queued, id: 'r1j', state: 'running' })
  assert.equal((await x.http('/merges/r1j', 'DELETE')).status, 409)
  assert.equal((await x.http('/merges/q1', 'DELETE')).status, 200)
  assert.equal(merges(x.ctx).get('q1'), undefined)
  merges(x.ctx).del('r1j')

  fs.rmSync(path.join(s.cwd, 'untracked.txt'))
  assert.equal((await x.http('/merges', 'POST', { sessionId: 'nope' })).status, 404)
  const created = await x.http('/merges', 'POST', { sessionId: s.id, mode: 'qa' })
  assert.equal(created.status, 201)
  await idle(x.ctx)
  const list = (await (await x.http('/merges')).json()) as { state: string }[]
  assert.deepEqual(list.map((j) => j.state), ['passed'])
  assert.equal((await x.http(`/merges/${(list[0] as unknown as { id: string }).id}/push`, 'POST')).status, 409)
})

t('enqueue refuses while the session is running or waiting', async (x) => {
  const s = x.session('feat')
  for (const state of ['running', 'waiting'] as const) {
    sessions(x.ctx).put({ ...s, state })
    assert.throws(() => enqueue(x.ctx, s.id, 'qa'), /Wait for the session to finish its turn/)
  }
  assert.equal(merges(x.ctx).list().length, 0)
})

t('a branch that changes during QA fails the job', async (x) => {
  const s = x.session('feat')
  x.setQa('echo late > late.txt')
  const j = await run(x, s.id)
  assert.equal(j.state, 'failed')
  assert.match(j.error!, /The branch changed during QA; queue it again/)
  fs.rmSync(path.join(s.cwd, 'late.txt'))
  x.setQa("git -c user.name=t -c user.email=t@t commit -q --allow-empty -m sneaky")
  const j2 = await run(x, s.id)
  assert.match(j2.error!, /The branch changed during QA/)
  assert.equal(fs.existsSync(path.join(x.target, 'feat.txt')), false)
})

t('recoverMerges drains every queued job after a restart', async (x) => {
  const ss = ['aaa', 'bbb', 'ccc'].map((n) => x.session(n))
  ss.forEach((s, i) => merges(x.ctx).put({ id: `j${i}`, sessionId: s.id, repoId: 'r1', branch: s.branch!, cwd: s.cwd, mode: 'qa', state: 'queued', createdAt: i + 1 }))
  await recoverMerges(x.ctx)
  await idle(x.ctx)
  assert.deepEqual(['j0', 'j1', 'j2'].map((id) => merges(x.ctx).get(id)!.state), ['passed', 'passed', 'passed'])
})

t('push refuses when the target is no longer on the branch that was merged into', async (x) => {
  const j = await run(x, x.session('feat').id)
  assert.equal(j.state, 'merged')
  g(x.target, 'checkout', '-q', '-b', 'other')
  await assert.rejects(push(x.ctx, j.id), /no longer on main/)
  assert.equal(merges(x.ctx).get(j.id)!.state, 'merged')
})

t('merge state set on a live session lands on the shared record and survives a runner save', async (x) => {
  storeKey(x.ctx, 'anthropic', 'sk-ant-test-1234')
  const fake = installFake([[init(), done()]])
  const origLevel = mem.level
  mem.level = () => 50
  const s = x.session('feat', { origin: 'user' }) // owner-opened: an agent-run session closes after its turn
  try {
    await startSession(x.ctx, s)
    await waitFor(() => liveRec(x.ctx, s.id)?.state === 'idle')
    const live = liveRec(x.ctx, s.id)!
    const job = enqueue(x.ctx, s.id, 'qa')
    assert.equal(live.merge?.jobId, job.id)
    await idle(x.ctx)
    assert.equal(live.merge?.state, 'passed')
    save(x.ctx, live, true)
    assert.equal(sessions(x.ctx).get(s.id)!.merge?.state, 'passed')
  } finally {
    await stop(x.ctx, s.id)
    fake.restore()
    mem.level = origLevel
  }
})

t('a merge worker error outside the job marks it failed and tells the owner', async (x) => {
  const s = x.session('boom')
  const realLog = x.ctx.audit.log.bind(x.ctx.audit)
  let thrown = false
  x.ctx.audit.log = ((a: string, ag: string | undefined, d?: Record<string, unknown>) => {
    if (!thrown && a === 'code_merge' && d?.state === 'running') { thrown = true; throw new Error('store down') }
    return realLog(a, ag, d)
  }) as typeof x.ctx.audit.log
  const j = enqueue(x.ctx, s.id, 'qa')
  await idle(x.ctx)
  assert.equal(merges(x.ctx).get(j.id)!.state, 'failed')
  assert.match(merges(x.ctx).get(j.id)!.error ?? '', /Merge worker error/)
  assert.ok(x.ctx.inbox.get(`merge-worker:${j.id}`))
  assert.ok(recentErrors().some((r) => r.surface === 'job' && r.level === 'loud' && /store down/.test(r.msg))) // counted by the Health summary
})

t('QA failing on the merged result resets the target to its pre-merge commit', async (x) => {
  const before = g(x.target, 'rev-parse', 'HEAD').trim()
  x.setQa('test "$(git rev-parse --show-toplevel)" != "' + x.target + '"') // passes in the worktree, fails in the target
  const j = await run(x, x.session('feat').id)
  assert.equal(j.state, 'failed')
  assert.match(j.error!, /merged result/)
  assert.equal(g(x.target, 'rev-parse', 'HEAD').trim(), before)
  assert.equal(fs.existsSync(path.join(x.target, 'feat.txt')), false)
})

t('typecheck-only QA warns that no tests ran', async (x) => {
  x.setQa(undefined)
  const s = x.session('feat')
  fs.writeFileSync(path.join(s.cwd, 'package.json'), JSON.stringify({ scripts: { typecheck: 'true' } }))
  g(s.cwd, 'add', '.')
  g(s.cwd, 'commit', '-q', '-m', 'pkg')
  const { env } = await import('./merge.js')
  const orig = env.sh
  env.sh = async () => ({ exit: 0, out: 'ok' })
  try {
    const j = await run(x, s.id)
    assert.equal(j.state, 'merged')
    assert.match(j.qaTail!, /no tests ran/)
    assert.match(x.ctx.inbox.get(`merge:${j.id}`)!.summary, /no tests ran/)
  } finally {
    env.sh = orig
  }
})

// E20: a QA command the agent could have written needs the owner's eyes first.
t('E20: qaCommandFor records where the command came from', async (x) => {
  const wt = x.session('qa-origin').cwd
  assert.deepEqual(qaCommandFor(wt, 'make check'), { cmd: 'make check', origin: 'repo' })
  assert.equal(qaCommandFor(wt), undefined)
  fs.writeFileSync(path.join(wt, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc', test: 'node t.js' } }))
  assert.deepEqual(qaCommandFor(wt), { cmd: 'pnpm typecheck && pnpm test', origin: 'worktree' })
})

t('E20: repo.qa with a clean diff runs unasked; a worktree-derived command or a diff touching package.json, a lockfile or scripts/ shows the command', async (x) => {
  const s = x.session('qa-review') // x.setQa('true') is the default: repo.qa set
  assert.equal(await qaReview(x.ctx, s), undefined)
  for (const [i, f] of ['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'scripts/qa.sh', 'pkg/package.json'].entries()) {
    const w = x.session(`qa-touch-${i}`)
    fs.mkdirSync(path.dirname(path.join(w.cwd, f)), { recursive: true })
    fs.writeFileSync(path.join(w.cwd, f), '{}\n')
    g(w.cwd, 'add', '.'); g(w.cwd, 'commit', '-q', '-m', f)
    assert.equal(await qaReview(x.ctx, w), 'true', f)
  }
})

t('E20: with no repo.qa the command comes from the worktree and is always reviewed', async (x) => {
  x.setQa()
  const s = x.session('qa-derived')
  fs.writeFileSync(path.join(s.cwd, 'package.json'), JSON.stringify({ scripts: { test: 'node t.js' } }))
  g(s.cwd, 'add', '.'); g(s.cwd, 'commit', '-q', '-m', 'pkg')
  assert.equal(await qaReview(x.ctx, s), 'pnpm test')
})
