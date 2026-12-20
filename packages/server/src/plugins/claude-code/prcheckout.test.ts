import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { env as ghEnv } from './gh.js'
import { env as gitEnv } from './git.js'
import { preparePr } from './prcheckout.js'

const sh = (cwd: string, ...a: string[]): void => { execFileSync('git', a, { cwd, stdio: 'ignore' }) }

test('a same-repo pull request is fetched and tracks origin/<head>; a taken name falls back to pr-<n>-<head>', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prco-'))
  const bare = path.join(dir, 'bare.git'), work = path.join(dir, 'work')
  sh(dir, 'init', '-q', '--bare', '-b', 'main', bare)
  sh(dir, 'clone', '-q', bare, work)
  for (const a of [['config', 'user.email', 'a@b.c'], ['config', 'user.name', 'a'], ['commit', '-q', '--allow-empty', '-m', 'one'], ['push', '-q', 'origin', 'main'], ['switch', '-q', '-c', 'feat'], ['commit', '-q', '--allow-empty', '-m', 'two'], ['push', '-q', 'origin', 'feat'], ['switch', '-q', 'main'], ['branch', '-q', '-D', 'feat']]) sh(work, ...a)
  sh(work, 'config', `url.${bare}.insteadOf`, 'https://github.com/o/r.git')
  const realGit = gitEnv.execFile // `remote get-url` expands insteadOf, so the check is shown the GitHub address
  gitEnv.execFile = ((f: string, a: string[], o: Parameters<typeof realGit>[2]) => (a.join(' ') === 'remote get-url origin' ? Promise.resolve({ stdout: 'https://github.com/o/r.git\n' }) : realGit(f, a, o))) as typeof realGit
  const real = ghEnv.execFile
  ghEnv.execFile = (async () => ({ stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', title: 'T', headRefName: 'feat', headRefOid: 'x', isCrossRepository: false }) })) as typeof real
  try {
    const a = await preparePr(work, '#7')
    assert.deepEqual([a.number, a.branch, a.startRef], [7, 'feat', 'origin/feat'])
    sh(work, 'branch', 'feat', 'origin/feat')
    assert.equal((await preparePr(work, 'gh pr checkout 7')).branch, 'pr-7-feat')
    await assert.rejects(preparePr(work, 'https://github.com/x/y/pull/7'), /origin is o\/r/)
  } finally { ghEnv.execFile = real; gitEnv.execFile = realGit; fs.rmSync(dir, { recursive: true, force: true }) }
})
