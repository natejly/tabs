import '../../testutil.js' // loads the plugin graph in the order the other coding tests rely on
import './fakesdk.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeRepo } from '@boathouse/protocol'
import os from 'node:os'
import { fastAdd, fastEligible, fastIo, seedCache } from './fastcheckout.js'
import { addWorktree, git, removeWorktree } from './git.js'
import { fixture } from './gitfix.js'
import { parseLayout } from './projectfile.js'
import { hashOf, installLayoutHooks, layoutRefusal, layoutView, makeLayoutWorktree } from './wtlayout.js'

const CREATE = 'git worktree add -b "$TABS_WORKTREE_BRANCH" "$TABS_WORKTREE_PROJECT_PATH" HEAD'
function withLayout(f: ReturnType<typeof fixture>, layout: object): CodeRepo {
  fs.mkdirSync(path.join(f.repo, '.tabs'), { recursive: true })
  fs.writeFileSync(path.join(f.repo, '.tabs', 'project.json'), JSON.stringify({ worktreeLayout: layout }))
  return { id: 'r1', path: f.repo, label: 'r', base: 'origin/main' }
}

test('parseLayout reads the two commands and drops anything else', () => {
  assert.deepEqual(parseLayout('{"worktreeLayout":{"create":" a ","remove":"b","x":1}}'), { create: 'a', remove: 'b' })
  assert.deepEqual(parseLayout('{"worktreeLayout":{"create":5}}'), {})
  assert.deepEqual(parseLayout('not json'), {})
})

test('a layout command runs only once its exact string is approved, and a changed string asks again', async () => {
  const f = fixture()
  const repo = withLayout(f, { create: CREATE })
  assert.equal(layoutView(repo).create?.approved, false)
  await assert.rejects(makeLayoutWorktree(repo, { branch: 'feat-a', base: 'HEAD', parent: path.join(f.dir, 'wts') }), /Approve that exact command/)
  assert.ok(!fs.existsSync(path.join(f.dir, 'wts')), 'nothing was made')
  const ok = { ...repo, layoutApproved: { create: hashOf(CREATE) } }
  assert.equal(layoutView(ok).create?.approved, true)
  assert.equal(layoutView({ ...ok, ...withLayout(f, { create: `${CREATE} # edited` }) , layoutApproved: ok.layoutApproved }).create?.approved, false)
  assert.match(layoutRefusal(repo)!, /own layout command/)
})

test('create builds the workspace in a root folder, a failed create rolls back, remove runs before the worktree goes', async () => {
  const f = fixture()
  const parent = path.join(f.dir, 'wts')
  const removed = path.join(f.dir, 'removed.txt')
  const REMOVE = `echo "$TABS_WORKTREE_BRANCH" > ${removed}`
  const repo = { ...withLayout(f, { create: CREATE, remove: REMOVE }), layoutApproved: { create: hashOf(CREATE), remove: hashOf(REMOVE) } }
  const made = (await makeLayoutWorktree(repo, { branch: 'feat-a', base: 'HEAD', parent, lockFor: 'sess1' }))!
  assert.equal(made.path, path.join(parent, 'feat-a', path.basename(f.repo)))
  assert.ok(fs.existsSync(path.join(made.path, 'README.md')))
  installLayoutHooks((p) => (p === f.repo ? repo : undefined))
  await removeWorktree(f.repo, made.path, 'sess1')
  assert.equal(fs.readFileSync(removed, 'utf8').trim(), 'feat-a')
  assert.ok(!fs.existsSync(path.join(parent, 'feat-a')), 'the empty root is gone')
  // a create that leaves no worktree is refused and leaves nothing behind
  const bad = { ...withLayout(f, { create: 'true' }), layoutApproved: { create: hashOf('true') } }
  await assert.rejects(makeLayoutWorktree(bad, { branch: 'feat-b', base: 'HEAD', parent }), /did not leave a git worktree/)
  assert.ok(!fs.existsSync(path.join(parent, 'feat-b')))
})

test('fast checkout copies the cached files, adopts them, and ends clean; an ineligible repo is left to the ordinary checkout', async (t) => {
  if (process.platform !== 'darwin' && !fastIo.reflinks(os.tmpdir())) { t.skip('this disk cannot clone files'); return }
  const f = fixture({ remote: false })
  fs.writeFileSync(path.join(f.repo, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
  f.g(f.repo, 'add', '.'); f.g(f.repo, 'commit', '-q', '-m', 'exe')
  const cache = path.join(f.dir, 'cache')
  const parent = path.join(f.dir, 'wts')
  assert.equal(await fastAdd(f.repo, 'one', path.join(parent, 'one'), 'HEAD', cache), false, 'no cache yet')
  const first = await addWorktree(f.repo, 'first', 'HEAD', { dir: parent, fast: cache }, false) // ordinary checkout, seeds the cache
  assert.ok(fs.readdirSync(cache).length === 1)
  const second = await addWorktree(f.repo, 'second', 'HEAD', { dir: parent, fast: cache }, false)
  assert.equal((await git(second.path, ['status', '--porcelain'])).trim(), '')
  assert.ok(fs.statSync(path.join(second.path, 'run.sh')).mode & 0o100, 'the executable bit survived')
  assert.equal(fs.readFileSync(path.join(second.path, 'README.md'), 'utf8'), 'hi\n')
  assert.ok(first.path !== second.path)
  fs.writeFileSync(path.join(f.repo, '.gitattributes'), '*.bin filter=lfs\n')
  assert.equal(fastEligible(f.repo), false)
  await seedCache(f.repo, first.path, path.join(f.dir, 'cache2'))
  assert.ok(!fs.existsSync(path.join(f.dir, 'cache2')))
})
