// A new worktree gets the listed ignored files, and setup the agent waits for runs before the start returns (t3.json).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { done, init, installFake, say, setup } from './fakesdk.js'
import { fixture } from './gitfix.js'
import { setupPlan } from './projectactions.js'
import { actionsOf, commandHash, parseProjectFile, readProjectFile, runCommand } from './projectfile.js'
import { mem } from './memory.js'
import { create, stop } from './runner.js'
import { config, saveConfig, sessions, type Rec } from './store.js'
import { readRootProjectFile, rootSparseFolders } from './rootfile.js'

const put = (root: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text) }

test('a new worktree has the listed files, and an async:false script has finished when the start returns', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const fix = fixture()
  const fake = installFake([[init(), say('ok'), done()], [init(), say('ok'), done()]])
  const level = mem.level
  mem.level = () => 50
  try {
    const cmd = 'sleep 0.5; test -f .env && echo ready $TABS_PORT > setup.done'
    put(fix.repo, '.gitignore', '.env\nsetup.done\n'); put(fix.repo, '.env', 'FAKE=1'); put(fix.repo, '.worktreeinclude', '.env\n')
    put(fix.repo, 't3.json', JSON.stringify({ scripts: [{ name: 'Setup', command: cmd, runOnWorktreeCreate: true, async: false }] }))
    setup(ctx, fix.repo)
    saveConfig(ctx, { ...config(ctx), repos: [{ ...config(ctx).repos[0]!, projectScripts: true, projectScriptHashes: [commandHash(cmd)] }] })
    const agentId = ctx.agents.ensureMain().id
    const start = async (origin: 'user' | 'agent') => (await create(ctx, { agentId, source: 'user', origin, repoId: 'r1', prompt: 'p', title: origin, worktree: 'new' })) as Rec
    const s = await start('user')
    assert.equal(fs.readFileSync(path.join(s.cwd, 'setup.done'), 'utf8'), 'ready 42000\n')
    assert.equal(sessions(ctx).get(s.id)!.portBase, 42_000)
    const bot = await start('agent')
    assert.equal(fs.existsSync(path.join(bot.cwd, '.env')), false, 'a Bot-started task gets no copies')
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = level
    await new Promise((r) => setTimeout(r, 100))
    cleanup(); fix.cleanup()
  }
})

test('t3.json is read only without .tabs/project.json, and cannot open a remote page or move work into the checkout', () => {
  const f = fixture({ remote: false })
  try {
    put(f.repo, 't3.json', JSON.stringify({ defaultThreadEnvMode: 'local', worktreeSubmodules: 'none', scripts: [{ name: 'Dev server', command: 'a', previewUrl: 'http://evil.example/' }, { name: 'Dev server', command: 'b', previewUrl: 'http://localhost:3000/x', stopOnSettle: true }] }))
    assert.deepEqual(readProjectFile(f.repo).map((a) => [a.id, a.previewUrl]), [['dev-server', undefined], ['dev-server-2', 'http://localhost:3000/x']])
    assert.equal(readRootProjectFile(f.repo).workspace, undefined)
    assert.equal(readRootProjectFile(f.repo).submodules, 'skip')
    put(f.repo, '.tabs/project.json', '{"actions":[]}')
    assert.deepEqual(readProjectFile(f.repo), [])
    assert.equal(parseProjectFile('{"actions":[{"id":"a","name":"A","command":"x","async":false}]}')[0]!.async, false)
  } finally { f.cleanup() }
})

test('a sparse pattern file of plain folders maps to cone folders; anything else is refused', () => {
  const f = fixture({ remote: false })
  try {
    put(f.repo, 't3.json', '{"worktreeSparsePatternsPath":"sparse"}'); put(f.repo, 'app/a', 'x')
    put(f.repo, 'sparse', '# c\n/app/\n')
    assert.deepEqual(rootSparseFolders(f.repo), { folders: ['app'] })
    put(f.repo, 'sparse', '/*\n!/app/\n')
    assert.deepEqual(rootSparseFolders(f.repo), { unusable: 'sparse' })
  } finally { f.cleanup() }
})

test('a named preview page is reported without waiting for printed output', async () => {
  let url = '', stop = () => {}
  const done = runCommand({ id: 'd', name: 'D', command: 'sleep 30 & wait', autoOpenPreview: true, previewUrl: 'http://localhost:4111/' }, process.cwd(), {}, 5000, { onSpawn: (f) => { stop = f }, onPreview: (u) => { url = u } })
  assert.equal(url, 'http://localhost:4111/')
  const at = Date.now()
  stop()
  await done
  assert.ok(Date.now() - at < 3000, 'the child of the shell was stopped too')
})

test('Stop reaches a child that missed the first signal, once its shell is gone', { skip: process.platform === 'win32' }, async () => {
  let stop = () => {}, ready = () => {}
  const up = new Promise<void>((r) => { ready = r })
  // deaf to the first signal, as a child that was not there yet would be; ends by itself after about 6 s
  const child = `trap '' TERM; echo http://localhost:4111/; sleep 0.5; trap - TERM; for i in 1 2 3 4 5 6; do sleep 1; done`
  const done = runCommand({ id: 'd', name: 'D', command: `sh -c "${child}" & wait`, autoOpenPreview: true }, process.cwd(), {}, 8000, { onSpawn: (f) => { stop = f }, onPreview: () => ready() })
  await up
  const at = Date.now()
  stop()
  const r = await done
  assert.ok(Date.now() - at < 4000, 'ended by the second signal')
  assert.equal(r.timedOut, undefined)
})

test("the owner's own actions replace the file's and need no approval; the file's still do", () => {
  const f = fixture({ remote: false })
  try {
    put(f.repo, '.tabs/project.json', JSON.stringify({ actions: [{ id: 'a', name: 'File A', command: 'fa', runOnWorktreeCreate: true }, { id: 'b', name: 'File B', command: 'fb', runOnWorktreeCreate: true }] }))
    const repo = { path: f.repo, actions: [{ id: 'a', name: 'Mine', command: 'mine', runOnWorktreeCreate: true }] }
    assert.deepEqual(actionsOf(repo).map((a) => a.name), ['Mine', 'File B'])
    assert.deepEqual(setupPlan({ ...repo, projectScripts: false }), { run: ['Mine'], waiting: [] })
    assert.deepEqual(setupPlan({ ...repo, projectScripts: true }), { run: ['Mine'], waiting: ['File B'] })
  } finally { f.cleanup() }
})
