import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { runAutomatic, setupPlan } from './projectactions.js'
import { beginSetup, queueSetupActions, setupView } from './wtsetup.js'
import { commandHash } from './projectfile.js'
import { config, saveConfig, type Rec } from './store.js'
import { sessionRoutes } from './routes.sessions.js'
import { layoutRoutes } from './wtlayout.js'

/** sec-7-07: an automatic project action runs by itself only while its exact command is pinned by the owner. */
function setup(command: string, pins?: string[]) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pscripts-'))
  fs.mkdirSync(path.join(root, '.tabs'))
  const file = path.join(root, '.tabs', 'project.json')
  const write = (cmd: string) => fs.writeFileSync(file, JSON.stringify({ actions: [{ id: 'setup', name: 'Setup', command: cmd, runOnWorktreeCreate: true }] }))
  write(command)
  const marker = path.join(root, 'ran.txt')
  saveConfig(ctx, { ...config(ctx), repos: [{ id: 'r1', label: 'R', path: root, base: 'main', vcs: 'none', projectScripts: true, ...(pins ? { projectScriptHashes: pins } : {}) }] })
  const s = { id: 'sess1', repoId: 'r1', agentId: 'a1', cwd: root, origin: 'user', tainted: false } as unknown as Rec
  const notes = () => (ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=?').all('sess1') as { data: string }[]).map((r) => (JSON.parse(r.data) as { text?: string }).text ?? '')
  return { ctx, root, s, write, marker, notes, cleanup: () => { cleanup(); fs.rmSync(root, { recursive: true, force: true }) } }
}
const touch = (marker: string) => `echo ok > ${JSON.stringify(marker)}`

test('sec-7-07: an automatic command with no pin is skipped and the session is told once', async () => {
  const t = setup('x')
  try {
    t.write(touch(t.marker))
    await runAutomatic(t.ctx, t.s, 'worktree-create')
    assert.equal(fs.existsSync(t.marker), false, 'no pin: nothing ran')
    assert.equal(t.notes().filter((x) => /automatic command changed/.test(x) && /Settings > Projects/.test(x)).length, 1)
  } finally { t.cleanup() }
})

test('sec-7-07: a pinned command runs; once the file changes the new text is skipped', async () => {
  const marker = path.join(os.tmpdir(), `pscripts-marker-${process.pid}.txt`)
  const t = setup(touch(marker), [commandHash(touch(marker))])
  try {
    await runAutomatic(t.ctx, t.s, 'worktree-create')
    assert.equal(fs.existsSync(marker), true, 'the approved command ran')
    fs.rmSync(marker)
    t.write(`${touch(marker)}; echo changed`)
    await runAutomatic(t.ctx, t.s, 'worktree-create')
    assert.equal(fs.existsSync(marker), false, 'the changed command did not run')
    assert.equal(t.notes().filter((x) => /automatic command changed/.test(x)).length, 1)
  } finally { fs.rmSync(marker, { force: true }); t.cleanup() }
})

test('sec-7-07: the setup stage names the pinned command as running and the unpinned one as waiting', () => {
  const t = setup('echo pinned', [commandHash('echo pinned')])
  try {
    fs.writeFileSync(path.join(t.root, '.tabs', 'project.json'), JSON.stringify({ actions: [
      { id: 'a', name: 'Pinned', command: 'echo pinned', runOnWorktreeCreate: true },
      { id: 'b', name: 'Unpinned', command: 'echo other', runOnWorktreeCreate: true },
    ] }))
    const plan = setupPlan(config(t.ctx).repos[0]!)
    assert.deepEqual(plan, { run: ['Pinned'], waiting: ['Unpinned'] })
    const c = {} as never
    queueSetupActions(plan.run, beginSetup(c, 'qfm-stage-1'), plan.waiting)
    const tail = setupView(c, 'qfm-stage-1')!.tail!
    assert.match(tail, /Pinned: runs right after/)
    assert.match(tail, /Unpinned: waiting for your approval in Settings > Projects/)
    assert.doesNotMatch(tail, /Unpinned: runs/)
    const none = setupPlan({ path: t.root })
    assert.deepEqual(none.run, [])
    queueSetupActions(none.run, beginSetup(c, 'qfm-stage-2'), none.waiting)
    assert.match(setupView(c, 'qfm-stage-2')!.tail!, /waiting for your approval/)
  } finally { t.cleanup() }
})

test('sec-7-07: the approve route pins what the file says now (owner only); a device is refused', async () => {
  const t = setup('echo hi')
  try {
    const app = new Hono()
    let kind = 'device'
    app.use('*', async (c, next) => { c.set('principal' as never, { kind } as never); await next() })
    layoutRoutes(app, t.ctx)
    assert.equal((await app.request('/api/claude-code/repos/r1/scripts/approve', { method: 'POST' })).status, 403)
    assert.deepEqual(config(t.ctx).repos[0]!.projectScriptHashes, undefined)
    kind = 'owner'
    const r = await app.request('/api/claude-code/repos/r1/scripts/approve', { method: 'POST' })
    assert.equal(r.status, 200)
    assert.deepEqual(config(t.ctx).repos[0]!.projectScriptHashes, [commandHash('echo hi')])
    assert.deepEqual(((await r.json()) as { automatic: { approved: boolean }[] }).automatic.map((a) => a.approved), [true])
    await t.ctx.audit.list({ limit: 5 })
  } finally { t.cleanup() }
})

test('sec-7-07: PUT config drops forged pins, pins the file on enable, and keeps the old pins while on', async () => {
  const t = setup('echo one')
  try {
    const forged = 'f'.repeat(64)
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('principal' as never, { kind: 'owner' } as never); await next() })
    app.onError((e, c) => c.json({ error: String(e) }, ((e as { status?: number }).status ?? 500) as 404))
    sessionRoutes(app, t.ctx)
    const put = async (repo: Record<string, unknown>) => {
      const r = await app.request('/api/claude-code/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...config(t.ctx), repos: [{ ...config(t.ctx).repos[0], ...repo }] }) })
      assert.equal(r.status, 200, await r.clone().text())
      return config(t.ctx).repos[0]!.projectScriptHashes
    }
    // start with the switch off and no pins
    saveConfig(t.ctx, { ...config(t.ctx), repos: [{ ...config(t.ctx).repos[0]!, projectScripts: false, projectScriptHashes: undefined }] })
    assert.equal(await put({ projectScripts: false, projectScriptHashes: [forged] }), undefined, 'forged pins dropped while off')
    assert.deepEqual(await put({ projectScripts: true, projectScriptHashes: [forged] }), [commandHash('echo one')], 'enabling pins the file, not the client')
    t.write('echo two')
    assert.deepEqual(await put({ projectScripts: true, projectScriptHashes: [forged] }), [commandHash('echo one')], 'a PUT while on keeps the old pins')
  } finally { t.cleanup() }
})
