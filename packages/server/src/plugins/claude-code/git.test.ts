import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { addWorktree, branchOf, countLines, cutAtLine, diffFiles, env, git, GitRefused, isClean, lockWorktree, REF_OK, refsOf, removeWorktree, worktrees } from './git.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })

const REFUSED: string[][] = [
  ['reset', '--hard'], ['clean', '-fd'], ['rebase', 'x'], ['checkout', 'x'], ['rm', 'a'], ['filter-branch'], ['commit', '-m', 'x'], ['config', 'user.name', 'x'], [],
  ['push', '-fu', 'origin', 'x'], ['push', '--force'], ['push', '--force-with-lease=main'], ['push', '--force-if-includes'], ['push', '-d', 'origin', 'x'], ['push', '--delete', 'origin', 'x'],
  ['push', 'origin', '+main'], ['push', 'origin', ':x'], ['push', 'origin', 'main'], ['push', '--mirror'],
  ['branch', '-dl', 'foo', '--list'], ['branch', '-D', 'x'], ['branch', 'newbranch'], ['branch', '--list', '-D'],
  ['worktree', 'add', '-B', 'x', '/y', 'base'], ['worktree', 'add', '-b', 'x', '/y', '-base'], ['worktree', 'add', '-b', '../x', '/y', 'base'], ['worktree', 'remove', '--force', 'x'], ['worktree', 'remove', '-f', '/x'], ['worktree', 'remove', '/x', '--force'], ['branch', '-d', '-x'], ['branch', '-d', 'a', 'b'],
  ['worktree', 'lock', '/x'], ['worktree', 'lock', '--reason', 'x', '/x'], ['worktree', 'lock', '--reason', 'Tabs session abc', '--force', '/x'], ['worktree', 'lock', '--reason', 'Tabs session abc; rm', '/x'], ['worktree', 'lock', '--reason', 'Tabs session abc', '-x'], ['worktree', 'lock', '--reason', 'Tabs session ', '/x'],
  ['worktree', 'unlock', '--force', '/x'], ['worktree', 'unlock', '-f', '/x'], ['worktree', 'unlock', '/x', '/y'], ['worktree', 'unlock'], ['worktree', 'unlock', '-x'],
  ['worktree', 'add', '--force', '/x', 'feat'], ['worktree', 'add', '-f', '-f', '/x'], ['worktree', 'add', '/x', '--force'], ['worktree', 'add', '-f', '/x'], ['worktree', 'add', '/x', '-b'], ['worktree', 'add', '/x', 'feat', 'extra'], ['worktree', 'add', '/x'], ['worktree', 'add', '--detach', '/x', 'feat'],
  ['worktree', 'prune', '--expire=now'], ['worktree', 'prune', '-n'], ['worktree', 'prune', '--force'], ['worktree', 'remove', '-f', '-f', '/x'],
  ['fetch', '-p'], ['fetch', '--prune'], ['fetch', '--prune', 'origin'], ['fetch', '-x'],
  ['diff', '--output=/tmp/x'], ['diff', '--output=/tmp/x', '--', 'a'], ['diff', '-x', '--', 'a'], ['diff', 'abc', '--', '-a'], ['diff', '--no-index', '--', '/dev/null', '-a'],
  ['merge', '--no-ff', '--no-edit', 'x'], ['merge', '--abort'], ['push'], ['diff', '--name-only', '--diff-filter=U'], ['reset', '--hard', 'ORIG_HEAD'], ['merge-base', '-x', 'HEAD'], ['rev-parse', '-x'], ['log', '-1'], ['show', 'HEAD'], ['status'],
]
test('#7: a branch switch reads no .gitattributes, so a checkout filter in .git/config cannot run; a plain status keeps them', opts, async () => {
  const orig = env.execFile
  const seen: Record<string, string | undefined>[] = []
  env.execFile = (async (_f: string, _a: string[], o: { env?: Record<string, string | undefined> }) => (seen.push({ ...o.env }), { stdout: '' })) as never
  try {
    await git('/tmp', ['switch', 'feat'])
    await git('/tmp', ['status', '--porcelain'])
  } finally { env.execFile = orig }
  assert.ok(seen[0]!.GIT_ATTR_SOURCE)
  assert.equal(seen[1]!.GIT_ATTR_SOURCE, undefined)
})

test('git refuses everything outside the allowed shapes before spawning', opts, async () => {
  const orig = env.execFile
  let spawned = 0
  env.execFile = async () => (spawned++, { stdout: '' })
  try {
    for (const a of REFUSED) await assert.rejects(git('/tmp', a), GitRefused, a.join(' '))
    assert.equal(spawned, 0)
    const OK: string[][] = [
      ['status', '--porcelain'], ['rev-parse', '--abbrev-ref', 'HEAD'], ['rev-parse', '--git-common-dir'], ['rev-parse', 'HEAD'],
      ['merge-base', 'origin/main', 'HEAD', '--'], ['worktree', 'list', '--porcelain'], ['worktree', 'add', '-b', 'feat', '/a b/c', 'origin/main'],
      ['branch', '--list', '-r', 'origin/*'], ['fetch', 'origin'], 
      ['diff', '--name-status', '--no-renames', '-z', 'abc123', '--'], ['diff', 'abc123', '--', 'a b.txt'], ['diff', '--no-index', '--', '/dev/null', 'a b.txt'],
      ['ls-files', '--others', '--exclude-standard', '-z'], ['worktree', 'remove', '/a b/c'], ['branch', '-d', 'feat'],
      ['worktree', 'lock', '--reason', 'Tabs session abc-123', '/a b/c'], ['worktree', 'unlock', '/a b/c'], ['worktree', 'add', '/a b/c', 'boathouse/feat'], ['worktree', 'prune'],
    ]
    for (const a of OK) await git('/tmp', a)
    assert.equal(spawned, OK.length)
  } finally {
    env.execFile = orig
  }
})

test('a per-file diff failure marks that file instead of failing the endpoint', opts, async () => {
  const orig = env.execFile
  env.execFile = async (_f, a) => {
    if (a[0] === 'merge-base') return { stdout: 'abc\n' }
    if (a.includes('--name-status')) return { stdout: 'M\0a.txt\0M\0b.txt\0' }
    if (a[0] === 'ls-files') return { stdout: '' }
    if (a.at(-1) === 'a.txt') throw new Error('stdout maxBuffer length exceeded')
    return { stdout: 'diff --git\n+ok\n' }
  }
  try {
    const f = await diffFiles('/tmp', 'main')
    assert.match(f[0]!.error!, /maxBuffer/)
    assert.equal(f[0]!.patch, undefined)
    assert.match(f[1]!.patch!, /\+ok/)
  } finally {
    env.execFile = orig
  }
})

test('worktrees, addWorktree, isClean, branchOf and diffFiles on a temp repo', opts, async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-git-')))
  try {
    g(repo, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n')
    fs.writeFileSync(path.join(repo, 'gone.txt'), 'bye\n')
    g(repo, 'add', '.')
    g(repo, 'commit', '-q', '-m', 'init')
    assert.equal(await branchOf(repo), 'main')
    assert.equal(await isClean(repo), true)

    const wt = await addWorktree(repo, 'feat', 'main')
    assert.equal(wt.path, path.join(repo, '.claude', 'worktrees', 'feat'))
    assert.equal(await branchOf(wt.path), 'feat')
    assert.deepEqual((await worktrees(repo)).map((w) => w.branch), ['main', 'feat'])
    await assert.rejects(addWorktree(repo, '../evil', 'main'), /Branch name/)

    fs.writeFileSync(path.join(wt.path, 'a.txt'), 'one\ntwo\n')
    g(wt.path, 'commit', '-q', '-am', 'change a')
    fs.rmSync(path.join(wt.path, 'gone.txt'))
    fs.writeFileSync(path.join(wt.path, 'new.txt'), 'fresh\n')
    fs.writeFileSync(path.join(wt.path, 'bin.dat'), Buffer.from([0, 1, 2, 0, 255]))
    assert.equal(await isClean(wt.path), false)
    const files = await diffFiles(wt.path, 'main')
    const by = Object.fromEntries(files.map((f) => [f.path, f]))
    assert.equal(by['a.txt']!.status, 'M')
    assert.match(by['a.txt']!.patch!, /\+two/)
    assert.equal(by['gone.txt']!.status, 'D')
    assert.equal(by['new.txt']!.status, '?')
    assert.match(by['new.txt']!.patch!, /\+fresh/)
    assert.equal(by['bin.dat']!.binary, true)
    // Uncommitted scope: only the working tree against HEAD, so the committed a.txt change is not in it.
    const wtree = await diffFiles(wt.path, 'main', { scope: 'worktree' })
    assert.deepEqual(wtree.map((f) => f.path).sort(), ['bin.dat', 'gone.txt', 'new.txt'])
    // One file read in full: a patch over the 200 KB cut comes back whole when asked by path.
    fs.writeFileSync(path.join(wt.path, 'big.txt'), 'x'.repeat(100) + '\n'.repeat(1) + Array.from({ length: 4000 }, (_, i) => `line ${i} ${'y'.repeat(60)}`).join('\n') + '\n')
    const cut = (await diffFiles(wt.path, 'main')).find((f) => f.path === 'big.txt')!
    assert.equal(cut.cut, true)
    const whole = await diffFiles(wt.path, 'main', { only: 'big.txt' })
    assert.deepEqual(whole.map((f) => f.path), ['big.txt'])
    assert.equal(whole[0]!.cut, undefined)
    assert.ok(whole[0]!.patch!.length > cut.patch!.length)
    assert.ok((await refsOf(wt.path)).includes('main'))
    assert.ok(REF_OK.test('origin/feat-1') && !REF_OK.test('--output=x') && !REF_OK.test('a b'))
    assert.equal(by['bin.dat']!.patch, undefined)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('B: a new worktree ignores per-tool state folders (.serena/) without touching .gitignore', opts, async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-git-ex-')))
  try {
    g(repo, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n')
    g(repo, 'add', '.'); g(repo, 'commit', '-q', '-m', 'init')
    const wt = await addWorktree(repo, 'feat', 'main')
    await addWorktree(repo, 'feat2', 'main') // twice: no duplicate line
    fs.mkdirSync(path.join(wt.path, '.serena'))
    fs.writeFileSync(path.join(wt.path, '.serena', 'project.yml'), 'x\n')
    assert.equal(await isClean(wt.path), true)
    assert.equal(fs.existsSync(path.join(repo, '.gitignore')), false)
    assert.equal(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8').split('\n').filter((l) => l === '.serena/').length, 1)
  } finally { fs.rmSync(repo, { recursive: true, force: true }) }
})

test('a session worktree is locked at creation; the app unlocks it only to remove it, and a refused remove leaves it locked', opts, async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-lock-')))
  const locked = async (p: string): Promise<boolean> => !!(await worktrees(repo)).find((w) => w.path === p)?.locked
  try {
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    const wt = await addWorktree(repo, 'sess', 'main', {}, true, 'abc-123')
    assert.equal(await locked(wt.path), true)
    assert.match(g(repo, 'worktree', 'list', '--porcelain'), /locked Tabs session abc-123/)
    await lockWorktree(repo, wt.path, 'abc-123') // already locked: not an error
    assert.throws(() => g(repo, 'worktree', 'remove', wt.path), /locked/, 'a plain remove from outside is refused')
    fs.writeFileSync(path.join(wt.path, 'dirty.txt'), 'x')
    await assert.rejects(removeWorktree(repo, wt.path, 'abc-123'))
    assert.equal(await locked(wt.path), true, 'git refused the dirty remove: locked again')
    fs.rmSync(path.join(wt.path, 'dirty.txt'))
    await removeWorktree(repo, wt.path, 'abc-123')
    assert.equal(fs.existsSync(wt.path), false)
    assert.deepEqual((await worktrees(repo)).map((w) => w.branch), ['main'])
    const plain = await addWorktree(repo, 'plain', 'main') // no session: not locked
    assert.equal(await locked(plain.path), false)
  } finally { fs.rmSync(repo, { recursive: true, force: true }) }
})

test('a patch over the cap is cut on a whole line and its +/- totals still count the whole patch', () => {
  const patch = '--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n+one\n+two\n-old\n context\n+three\n'
  const cut = cutAtLine(patch, 30)
  assert.ok(cut.endsWith('\n') && patch.startsWith(cut), JSON.stringify(cut))
  assert.deepEqual(countLines(patch), { add: 3, del: 1 }) // the +++ and --- headers are not changes
  assert.equal(cutAtLine('one-line-no-newline', 5), 'one-l')
})
