import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { diffTurn, list, prune, snapshot, startCheckpoints, undoTurn } from './checkpoint.js'
import { addEvent, DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'
import { commitsSince, diffCommit, git, GitRefused, gitIndexed } from './git.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' })

/** A repo with one commit, and a session worktree under .claude/worktrees. */
function fixture() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-ck-')))
  g(repo, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a1\n'); fs.writeFileSync(path.join(repo, 'b.txt'), 'b1\n'); fs.mkdirSync(path.join(repo, 'sub')); fs.writeFileSync(path.join(repo, 'sub/c.txt'), 'c1\n')
  fs.writeFileSync(path.join(repo, '.gitignore'), 'ignored.log\n')
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init')
  const wt = path.join(repo, '.claude', 'worktrees', 'task')
  g(repo, 'worktree', 'add', '-q', '-b', 'task', wt, 'main')
  return { repo, wt }
}
const w = (wt: string, f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.writeFileSync(path.join(wt, f), t) }
const r = (wt: string, f: string) => fs.readFileSync(path.join(wt, f), 'utf8')

test('checkpoints leave the index, HEAD, branches and stash alone; a turn diff and undo cover modified, deleted and new files', opts, async () => {
  const { repo, wt } = fixture()
  w(wt, 'b.txt', 'b-staged\n'); g(wt, 'add', 'b.txt') // the owner's own staged change
  const before = { status: g(wt, 'status', '--porcelain'), cached: g(wt, 'diff', '--cached'), head: g(wt, 'rev-parse', 'HEAD'), branches: g(repo, 'branch', '--list'), stash: g(repo, 'stash', 'list') }
  const c0 = await snapshot(wt, 's1')
  assert.equal(c0.turn, 0)
  w(wt, 'a.txt', 'a2\n'); fs.rmSync(path.join(wt, 'sub/c.txt')); w(wt, 'new/d.txt', 'd1\n'); w(wt, 'ignored.log', 'x')
  const c1 = await snapshot(wt, 's1')
  assert.equal(c1.turn, 1)
  assert.deepEqual((await list(wt, 's1')).map((c) => c.turn), [0, 1])
  assert.match(g(repo, 'for-each-ref', 'refs/boathouse/checkpoints/s1/'), /refs\/boathouse\/checkpoints\/s1\/0/)
  // the user's state is exactly as it was apart from the files the "turn" wrote
  assert.equal(g(wt, 'diff', '--cached'), before.cached)
  assert.equal(g(wt, 'rev-parse', 'HEAD'), before.head)
  assert.equal(g(repo, 'branch', '--list'), before.branches)
  assert.equal(g(repo, 'stash', 'list'), before.stash)
  assert.match(g(wt, 'status', '--porcelain'), /^M  b\.txt/m) // still staged, untouched
  // turn diff: modified, deleted, added; the ignored file is in no snapshot
  const files = await diffTurn(wt, 's1', 1)
  assert.deepEqual(files.map((f) => `${f.status} ${f.path}`).sort(), ['A new/d.txt', 'D sub/c.txt', 'M a.txt'])
  assert.match(files.find((f) => f.path === 'a.txt')!.patch!, /\+a2/)
  await assert.rejects(diffTurn(wt, 's1', 5))
  // undo restores everything to checkpoint 0 and drops checkpoint 1
  const touched = await undoTurn(wt, 's1', 1)
  assert.deepEqual(touched.sort(), ['a.txt', 'new/d.txt', 'sub/c.txt'])
  assert.equal(r(wt, 'a.txt'), 'a1\n'); assert.equal(r(wt, 'sub/c.txt'), 'c1\n'); assert.equal(r(wt, 'b.txt'), 'b-staged\n')
  assert.ok(!fs.existsSync(path.join(wt, 'new')), 'the new file and its empty folder are gone')
  assert.ok(fs.existsSync(path.join(wt, 'ignored.log')), 'ignored files are never touched')
  assert.deepEqual((await list(wt, 's1')).map((c) => c.turn), [0])
  assert.equal(g(wt, 'diff', '--cached'), before.cached)
  assert.equal(g(wt, 'rev-parse', 'HEAD'), before.head)
  // a later snapshot reuses the freed number
  assert.equal((await snapshot(wt, 's1')).turn, 1)
})

test('undo refuses once the session committed, and never reaches outside the worktree', opts, async () => {
  const { wt } = fixture()
  await snapshot(wt, 's2')
  w(wt, 'a.txt', 'a2\n'); g(wt, 'commit', '-qam', 'work')
  await snapshot(wt, 's2')
  await assert.rejects(undoTurn(wt, 's2', 1), /committed/)
  assert.equal(r(wt, 'a.txt'), 'a2\n')
  assert.deepEqual((await list(wt, 's2')).map((c) => c.turn), [0, 1])
  await assert.rejects(undoTurn(wt, 's2', 0), /No checkpoint/)
})

test('the commits list and a single commit diff', opts, async () => {
  const { wt } = fixture()
  w(wt, 'a.txt', 'a2\n'); g(wt, 'commit', '-qam', 'first change')
  w(wt, 'z.txt', 'z\n'); g(wt, 'add', 'z.txt'); g(wt, 'commit', '-qm', 'second change')
  const cs = await commitsSince(wt, 'main')
  assert.deepEqual(cs.map((c) => c.subject), ['second change', 'first change'])
  assert.deepEqual((await diffCommit(wt, cs[0]!.sha)).map((f) => `${f.status} ${f.path}`), ['A z.txt'])
})

test('prune deletes the session refs and only those', opts, async () => {
  const { repo, wt } = fixture()
  await snapshot(wt, 'p1'); await snapshot(wt, 'p1'); await snapshot(wt, 'p2')
  await prune(repo, 'p1')
  assert.deepEqual((await list(repo, 'p1')), [])
  assert.equal((await list(repo, 'p2')).length, 1)
  assert.equal(g(repo, 'branch', '--list').includes('main'), true)
})

test('the index-writing and ref-writing shapes cannot name a real index or a real branch', opts, async () => {
  const { wt } = fixture()
  await assert.rejects(gitIndexed(wt, 'relative-index', ['add', '-A']), GitRefused)
  await assert.rejects(gitIndexed(wt, '/tmp/x', ['add', '.']), GitRefused)
  await assert.rejects(git(wt, ['add', '-A']), GitRefused)
  await assert.rejects(git(wt, ['update-ref', 'refs/heads/main', 'HEAD']), GitRefused)
  await assert.rejects(git(wt, ['update-ref', '-d', 'refs/heads/task']), GitRefused)
})

test('session state changes take the checkpoints: baseline at the first turn, one per turn end, none for the main checkout', opts, async () => {
  const { repo, wt } = fixture()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const off = startCheckpoints(ctx)
  try {
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', path: repo, label: 'R', base: 'main' }] })
    const base: Omit<Rec, "id" | "cwd"> = { agentId: ctx.agents.ensureMain().id, repoId: 'r1', title: 't', prompt: 'p', source: 'user' as const, state: 'queued' as const, live: true, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1 }
    sessions(ctx).put({ ...base, id: 'ev1', cwd: wt }); sessions(ctx).put({ ...base, id: 'main1', cwd: repo })
    const state = (id: string, st: string) => addEvent(ctx, id, { kind: 'status', state: st } as never)
    const settle = () => new Promise((r) => setTimeout(r, 1500))
    for (const id of ['ev1', 'main1']) state(id, 'running')
    await settle()
    w(wt, 'a.txt', 'a2\n')
    state('ev1', 'waiting'); state('ev1', 'running') // an approval wait is not a boundary
    state('ev1', 'idle'); state('main1', 'idle')
    await settle()
    state('ev1', 'running') // a second turn begins: no new baseline
    await settle()
    assert.deepEqual((await list(wt, 'ev1')).map((c) => c.turn), [0, 1])
    assert.deepEqual(await list(repo, 'main1'), [])
    assert.match((await diffTurn(wt, 'ev1', 1))[0]!.patch!, /\+a2/)
  } finally { off(); cleanup() }
})
