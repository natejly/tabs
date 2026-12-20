import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { cloneUrl, createProject, folderName, initProject } from './addproject.js'
import { config } from './store.js'

test('clone URLs: shorthand and https/ssh pass, local paths and options are refused', () => {
  assert.equal(cloneUrl('natejly/tabs'), 'https://github.com/natejly/tabs.git')
  assert.equal(cloneUrl('git@github.com:o/r.git'), 'git@github.com:o/r.git')
  assert.equal(cloneUrl('https://github.com/o/r.git'), 'https://github.com/o/r.git')
  for (const bad of ['/etc', '--upload-pack=x', 'ext::sh -c id', 'file:///tmp/x', '../x', 'https://a b/c']) assert.throws(() => cloneUrl(bad), /Use an https/)
  assert.equal(folderName('git@github.com:o/My Repo.git'), 'My-Repo')
})

test('create makes a git folder with a README and first commit; init turns a plain folder into git', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p25-')))
  try {
    const { repo } = await createProject(ctx, 'Hello World', root, () => undefined)
    assert.equal(repo.path, path.join(root, 'Hello-World'))
    assert.equal(execFileSync('git', ['log', '--format=%s'], { cwd: repo.path }).toString().trim(), 'Initial commit')
    assert.match(fs.readFileSync(path.join(repo.path, 'README.md'), 'utf8'), /^# Hello-World/)
    const plain = path.join(root, 'plain'); fs.mkdirSync(plain)
    const { addRepo } = await import('./repos.js')
    const p = (await addRepo(ctx, plain)).repo
    assert.equal(p.vcs, 'none')
    await initProject(ctx, p.id)
    const now = config(ctx).repos.find((r) => r.id === p.id)!
    assert.equal(now.vcs, undefined); assert.equal(now.base, 'main')
    await assert.rejects(initProject(ctx, p.id), /already a git/)
  } finally { cleanup(); fs.rmSync(root, { recursive: true, force: true }) }
})
