import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { addWorktree, branchOf, diffFiles, env, git, GitRefused, isClean, worktrees } from './git.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })

const REFUSED: string[][] = [
  ['reset', '--hard'], ['reset'], ['clean', '-fd'], ['rebase', 'main'], ['checkout', 'main'], ['rm', 'a'], ['filter-branch'],
  ['push', '--force'], ['push', '-f'], ['push', '--force-with-lease'], ['push', 'origin', '+main'], ['push', '--delete', 'origin', 'x'], ['push', 'origin', ':x'], ['push', '--mirror'],
  ['fetch', '--prune'], ['branch', '-d', 'x'], ['branch', '-D', 'x'], ['branch', '-m', 'x'], ['branch', '-M', 'x'], ['branch', '--delete', 'x'], ['branch', 'newbranch'],
  ['worktree', 'remove', 'x'], ['worktree', 'prune'], ['merge', '--hard'], ['commit', '-m', 'x'], ['config', 'user.name', 'x'], [],
]
test('git refuses unsafe forms before spawning anything', opts, async () => {
  const orig = env.execFile
  let spawned = 0
  env.execFile = async () => (spawned++, { stdout: '' })
  try {
    for (const a of REFUSED) await assert.rejects(git('/tmp', a), GitRefused, a.join(' '))
    assert.equal(spawned, 0)
    for (const a of [['status'], ['diff', '--no-index', '--', '/dev/null', 'x'], ['log', '-1'], ['rev-parse', 'HEAD'], ['merge-base', 'a', 'b'], ['show', 'HEAD'], ['branch', '--list'], ['branch', '--list', 'x*'], ['worktree', 'list'], ['worktree', 'add', 'x'], ['fetch', 'origin'], ['merge', '--abort'], ['merge', '--no-ff', 'x'], ['push'], ['ls-files'], ['check-ref-format', 'a']]) await git('/tmp', a)
    assert.equal(spawned, 16)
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
    assert.equal(by['bin.dat']!.patch, undefined)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})
