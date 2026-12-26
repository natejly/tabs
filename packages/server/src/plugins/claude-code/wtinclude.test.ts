import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { copiedLine, copyIncluded } from './wtinclude.js'

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wtinc-')))
const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'ignore' })
const put = (root: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text) }

test('copies listed ignored files only: no overwrite, no links, nothing tracked or unlisted', async () => {
  const repo = tmp(), outside = tmp()
  sh(repo, 'init', '-q')
  put(repo, '.gitignore', '.env*\nconf/local.json\nsecrets.txt\nlinked\nlinkdir\n')
  put(repo, 'a.txt', 'tracked')
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'i')
  put(repo, '.worktreeinclude', '.env*\nconf/local.json\nlinked\nlinkdir\nplain.txt\na.txt\n')
  put(repo, '.env', 'FAKE=1'); put(repo, '.env.test', 'FAKE=2'); put(repo, 'conf/local.json', '{}'); put(repo, 'secrets.txt', 'not listed'); put(repo, 'plain.txt', 'not ignored')
  put(outside, 'x', 'outside')
  fs.symlinkSync(path.join(outside, 'x'), path.join(repo, 'linked')); fs.symlinkSync(outside, path.join(repo, 'linkdir'))
  const wt = tmp()
  put(wt, '.env.test', 'keep')
  const r = await copyIncluded(repo, wt)
  assert.deepEqual(r.copied.sort(), ['.env', 'conf/local.json'])
  assert.equal(fs.readFileSync(path.join(wt, '.env.test'), 'utf8'), 'keep')
  for (const no of ['secrets.txt', 'plain.txt', 'linked', 'linkdir', 'a.txt']) assert.equal(fs.existsSync(path.join(wt, no)), false, no)
  assert.ok(!copiedLine(r)!.includes('FAKE'))
})

test('a link in the worktree never redirects a write outside it', async () => {
  const repo = tmp(), wt = tmp(), outside = tmp()
  sh(repo, 'init', '-q')
  put(repo, '.gitignore', 'conf/\n'); put(repo, '.worktreeinclude', 'conf/\n'); put(repo, 'conf/local.json', '{}')
  fs.symlinkSync(outside, path.join(wt, 'conf'))
  const r = await copyIncluded(repo, wt)
  assert.deepEqual([r.copied, r.skipped], [[], 1])
  assert.deepEqual(fs.readdirSync(outside), [])
})

test('no list, nothing copied', async () => {
  const repo = tmp(); sh(repo, 'init', '-q'); put(repo, '.env', 'x')
  assert.deepEqual(await copyIncluded(repo, tmp()), { copied: [], skipped: 0 })
})
