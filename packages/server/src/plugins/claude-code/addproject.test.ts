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

test('clone progress stages, protocol fallback and host-folder layout', async () => {
  const { parseCloneProgress, fallbackUrl, urlParts, cloneDest } = await import('./clonejobs.js')
  assert.deepEqual(parseCloneProgress('Receiving objects:  42% (5/12)')?.stage, 'receiving')
  assert.equal(parseCloneProgress('remote: Counting objects: 90% (9/10)')?.percent, 90)
  assert.equal(parseCloneProgress('Resolving deltas: 5% (1/20)')?.stage, 'resolving')
  assert.equal(parseCloneProgress('Updating files: 100% (3/3)')?.stage, 'checkout')
  assert.equal(parseCloneProgress('warning: something'), undefined)
  assert.equal(fallbackUrl('git@gitlab.com:o/r.git'), 'https://gitlab.com/o/r.git')
  assert.equal(fallbackUrl('https://github.com/o/r.git'), 'git@github.com:o/r.git')
  assert.equal(fallbackUrl('https://gitlab.com/o/r.git'), undefined)
  assert.deepEqual(urlParts('https://github.com/o/r.git'), { host: 'github.com', owner: 'o', repo: 'r' })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p25c-'))
  try {
    assert.equal(cloneDest(root, 'https://github.com/o/r.git', true, 'r'), path.join(root, 'github.com/o/r'))
    assert.equal(cloneDest(root, 'https://github.com/o/r.git', false, 'r'), path.join(root, 'r'))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a clone job streams stages, cancels and cleans up', async () => {
  const { EventEmitter } = await import('node:events')
  const { startClone, cancelClone, getClone, env } = await import('./clonejobs.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p25j-')))
  const real = env.spawn
  try {
    env.spawn = ((_c: string, args: string[]) => {
      const p = new EventEmitter() as any; p.stderr = new EventEmitter(); p.kill = () => { p.emit('close', 143) }
      fs.mkdirSync(args[args.length - 1]!); setTimeout(() => p.stderr.emit('data', Buffer.from('Receiving objects:  50% (1/2)\r')), 5)
      return p
    }) as typeof env.spawn
    const j = startClone(ctx, 'https://example.com/o/r.git', undefined, root, 'r')
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(getClone(j.id)?.stage, 'receiving'); assert.equal(getClone(j.id)?.percent, 50)
    cancelClone(j.id)
    assert.equal((await j.done).phase, 'cancelled')
    assert.equal(fs.existsSync(path.join(root, 'r')), false)
  } finally { env.spawn = real; cleanup(); fs.rmSync(root, { recursive: true, force: true }) }
})

test('github picker lists valid owner/repo names only, empty when gh fails', async () => {
  const { githubRepos } = await import('./addproject.js')
  const { env: ghE } = await import('./gh.js')
  const real = ghE.execFile
  try {
    ghE.execFile = (async (_f: string, a: string[]) => ({ stdout: a[0] === 'repo' ? JSON.stringify([{ nameWithOwner: 'o/r', description: 'd', isPrivate: true }, { nameWithOwner: '--bad', description: null }]) : '' })) as typeof ghE.execFile
    assert.deepEqual(await githubRepos(), [{ name: 'o/r', description: 'd', private: true }])
    ghE.execFile = (async () => { throw new Error('no') }) as typeof ghE.execFile
    assert.deepEqual(await githubRepos(), [])
  } finally { ghE.execFile = real }
})
