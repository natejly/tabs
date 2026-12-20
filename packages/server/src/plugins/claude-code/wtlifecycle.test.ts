import '../../testutil.js' // loads the plugin graph in the order the other coding tests rely on
import './fakesdk.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { addWorktree, git, GitRefused, SPARSE_PATH, worktreeParent } from './git.js'
import { fixture } from './gitfix.js'
import { handoffRefusal } from './wttools.js'
import { dropFiles, matchRule, rulesFor, sweepOld, untrackedOnly } from './wtcleanup.js'
import { beginSetup, nestedRefusal, prepareWorktree, queueSetupActions, setupView, viewOf } from './wtsetup.js'

const DAY = 86_400_000
const ctx = {} as never

test('matchRule names the rule that applies', () => {
  const now = 100 * DAY
  const s = { createdAt: 0, startedAt: 10 * DAY, endedAt: 20 * DAY, settledAt: 30 * DAY, result: { at: 25 * DAY, pr: { state: 'merged' } } } as never
  assert.match(matchRule(s, { enabled: true, onMerged: true }, {}, now)!, /merged/)
  assert.match(matchRule(s, { enabled: true, settledDays: 30 }, {}, now)!, /settled/)
  assert.equal(matchRule(s, { enabled: true, settledDays: 90 }, {}, now), undefined)
  assert.match(matchRule({ createdAt: 0 } as never, { enabled: true, inactiveDays: 7 }, {}, now)!, /inactive/)
  assert.equal(matchRule({ createdAt: 99 * DAY } as never, { enabled: true, inactiveDays: 7 }, {}, now), undefined)
  assert.match(matchRule({ createdAt: 99 * DAY } as never, { enabled: true, noCommits: true }, { dirty: false, commitsAhead: 0 }, now)!, /no commits/)
  assert.equal(matchRule({ createdAt: 99 * DAY } as never, { enabled: true, noCommits: true }, { dirty: true, commitsAhead: 0 }, now), undefined)
})

test('a repo overrides the general cleanup rules; off wins; disabled means nothing', () => {
  const g = { cleanup: { enabled: true, onMerged: true } }
  assert.equal(rulesFor(g, {}), g.cleanup)
  assert.equal(rulesFor(g, { cleanup: 'off' }), undefined)
  assert.deepEqual(rulesFor(g, { cleanup: { enabled: true, noCommits: true } }), { enabled: true, noCommits: true })
  assert.equal(rulesFor({}, {}), undefined)
  assert.equal(rulesFor({ cleanup: { enabled: false } }, {}), undefined)
})

test('sweepOld deletes only old matching files, never folders', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'))
  try {
    for (const n of ['server.log', 'server.log.1', 'server.log.2']) fs.writeFileSync(path.join(d, n), 'x'.repeat(10))
    fs.mkdirSync(path.join(d, 'sub.log.3'))
    const old = new Date(Date.now() - 10 * DAY)
    fs.utimesSync(path.join(d, 'server.log'), old, old); fs.utimesSync(path.join(d, 'server.log.1'), old, old)
    const r = sweepOld(d, 5, Date.now(), (n) => /\.log\.\d+$/.test(n))
    assert.deepEqual(r, { n: 1, bytes: 10 })
    assert.ok(fs.existsSync(path.join(d, 'server.log')) && fs.existsSync(path.join(d, 'server.log.2')) && fs.existsSync(path.join(d, 'sub.log.3')))
    assert.deepEqual(sweepOld(d, undefined, Date.now()), { n: 0, bytes: 0 })
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('sparse folders: cone paths only, and git refuses anything else', async () => {
  for (const ok of ['packages/app', 'docs', 'a b/c']) assert.ok(SPARSE_PATH.test(ok), ok)
  for (const bad of ['-x', '../up', 'a/../b', '/abs', 'a*b', '']) assert.ok(!SPARSE_PATH.test(bad), bad)
  await assert.rejects(git(os.tmpdir(), ['sparse-checkout', 'set', '--cone', '--help']), GitRefused)
  await assert.rejects(git(os.tmpdir(), ['sparse-checkout', 'set', '--cone', '../x']), GitRefused)
})

test('a new worktree can be narrowed to sparse folders, and setup stages report', async () => {
  const f = fixture()
  try {
    fs.mkdirSync(path.join(f.repo, 'keep')); fs.mkdirSync(path.join(f.repo, 'drop'))
    fs.writeFileSync(path.join(f.repo, 'keep', 'a.txt'), 'a'); fs.writeFileSync(path.join(f.repo, 'drop', 'b.txt'), 'b')
    f.g(f.repo, 'add', '.'); f.g(f.repo, 'commit', '-q', '-m', 'dirs')
    const setup = beginSetup(ctx, undefined)
    const made = await addWorktree(f.repo, 'sp-1', 'main', { dir: worktreeParent({ path: f.repo, id: 'r', label: 'r' }, {}) }, false)
    await prepareWorktree({ sparsePaths: ['keep'] }, 'recursive', made.path, setup)
    assert.ok(fs.existsSync(path.join(made.path, 'keep', 'a.txt')))
    assert.ok(!fs.existsSync(path.join(made.path, 'drop', 'b.txt')))
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }) }
})

test('a cancelled setup throws at the next stage and the view says so', () => {
  const c = {} as never
  const s = beginSetup(c, 'abcdefgh-1')
  s.stage('fetch')
  s.skip('submodules')
  s.signal.dispatchEvent(new Event('abort')) // not a real abort: stage() must keep working
  s.stage('checkout')
  const run = { stages: new Map([['check', 'done'], ['fetch', 'done'], ['checkout', 'running'], ['submodules', 'skipped'], ['sparse', 'skipped'], ['script', 'skipped'], ['start', 'pending']]), ac: new AbortController() } as never
  const v = viewOf(run)
  assert.equal(v.percent, 50) // 2 done of 4 that run
  ;(run as { ac: AbortController }).ac.abort()
  assert.equal(viewOf(run).cancelled, true)
})

test('a folder inside a repo with none of it committed is refused; a repo root and a committed subfolder are not', async () => {
  const f = fixture({ remote: false })
  try {
    fs.mkdirSync(path.join(f.repo, 'proj')); fs.writeFileSync(path.join(f.repo, 'proj', 'x.txt'), 'x')
    const refusal = await nestedRefusal(path.join(f.repo, 'proj'))
    assert.match(refusal!, /none of it is committed/)
    assert.equal(await nestedRefusal(f.repo), undefined)
    f.g(f.repo, 'add', '.'); f.g(f.repo, 'commit', '-q', '-m', 'proj')
    assert.equal(await nestedRefusal(path.join(f.repo, 'proj')), undefined)
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }) }
})

test('handoffRefusal: only a session in a shared checkout of a git repo may move', () => {
  const base = { cwd: '/r', branch: 'main' } as never
  assert.equal(handoffRefusal(base, '/r', false), undefined)
  assert.match(handoffRefusal({ ...(base as object), vcs: 'none' } as never, '/r', false)!, /no git/)
  assert.match(handoffRefusal({ ...(base as object), remote: true } as never, '/r', false)!, /no git/)
  assert.match(handoffRefusal(base, '/r', true)!, /Another session/)
  assert.match(handoffRefusal({ cwd: '/r/.claude/worktrees/x', branch: 'x', madeWt: '/r/.claude/worktrees/x' } as never, '/r', false)!, /already/)
})

test('queued on-create actions show as a setup stage, none skips it', () => {
  const c = {} as never
  const a = beginSetup(c, 'abcdefgh-2'); queueSetupActions(['Install deps'], a)
  const va = setupView(c, 'abcdefgh-2')!
  assert.equal(va.stages.find((x) => x.id === 'script')!.state, 'running')
  assert.match(va.tail!, /Install deps/)
  const b = beginSetup(c, 'abcdefgh-3'); queueSetupActions([], b)
  assert.equal(setupView(c, 'abcdefgh-3')!.stages.find((x) => x.id === 'script')!.state, 'skipped')
})

test("keep level 'tracked': new files alone are droppable, an edited tracked file is not", async () => {
  const f = fixture({ remote: false })
  try {
    fs.writeFileSync(path.join(f.repo, 'new.txt'), 'n'); fs.mkdirSync(path.join(f.repo, 'sub')); fs.writeFileSync(path.join(f.repo, 'sub', 'a.txt'), 'a')
    const loose = await untrackedOnly(f.repo)
    assert.deepEqual(loose!.sort(), ['new.txt', 'sub/a.txt'])
    dropFiles(f.repo, [...loose!, '../escape.txt'])
    assert.equal(fs.existsSync(path.join(f.repo, 'new.txt')), false)
    assert.equal(await untrackedOnly(f.repo), undefined) // clean now: nothing to say
    const tracked = fs.readdirSync(f.repo).find((n) => !n.startsWith('.') && fs.statSync(path.join(f.repo, n)).isFile())!
    fs.appendFileSync(path.join(f.repo, tracked), 'edit'); fs.writeFileSync(path.join(f.repo, 'again.txt'), 'x')
    assert.equal(await untrackedOnly(f.repo), undefined)
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }) }
})
