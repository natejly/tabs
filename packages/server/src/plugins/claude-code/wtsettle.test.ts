// Settling ends the servers marked for it and runs the settle script once, in the session's own worktree; a server can be stopped only while it is still the session's.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { setFlag } from './flags.js'
import { sessionPorts, stopServer } from './ports.js'
import { liveActions, runProjectAction, settling, stopActions } from './projectactions.js'
import { commandHash, readProjectFile } from './projectfile.js'
import { config, saveConfig, sessions, type Rec } from './store.js'

test('settle stops stopOnSettle actions and runs runOnSettle in the worktree, never in the project folder', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'settle-')))
  const wt = path.join(repo, 'wt'); fs.mkdirSync(wt)
  try {
    const clean = 'echo swept >> swept.txt'
    fs.mkdirSync(path.join(repo, '.tabs'))
    fs.writeFileSync(path.join(repo, '.tabs', 'project.json'), JSON.stringify({ actions: [
      { id: 'dev', name: 'Dev', command: 'echo localhost:4777; sleep 30', autoOpenPreview: true, stopOnSettle: true },
      { id: 'keep', name: 'Keep', command: 'echo localhost:4778; sleep 30', autoOpenPreview: true },
      { id: 'sweep', name: 'Sweep', command: clean, runOnSettle: true },
    ] }))
    saveConfig(ctx, { ...config(ctx), repos: [{ id: 'r1', label: 'R', path: repo, base: 'main', vcs: 'none', projectScripts: true, projectScriptHashes: [commandHash(clean)] }] })
    const rec = (id: string, cwd: string) => { const s = { id, repoId: 'r1', agentId: 'a1', cwd, madeWt: cwd, origin: 'user', state: 'idle', live: false, createdAt: 1, files: [] } as unknown as Rec; sessions(ctx).put(s); return s }
    const s = rec('s1', wt)
    const [dev, keep] = readProjectFile(repo)
    await runProjectAction(ctx, s, dev!, 'manual'); await runProjectAction(ctx, s, keep!, 'manual')
    setFlag(ctx, 's1', 'settled', true)
    await settling('s1')
    await waitFor(() => liveActions('s1').length === 1, 5000)
    assert.deepEqual(liveActions('s1').map((a) => a.id), ['keep'])
    assert.equal(fs.readFileSync(path.join(wt, 'swept.txt'), 'utf8'), 'swept\n')
    rec('s2', repo); setFlag(ctx, 's2', 'settled', true); await settling('s2')
    assert.equal(fs.existsSync(path.join(repo, 'swept.txt')), false)
  } finally { stopActions('s1'); cleanup(); fs.rmSync(repo, { recursive: true, force: true }) }
})

test('Stop ends a server of this session only', { skip: process.platform !== 'linux' }, async () => {
  const serve = `require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })`
  const child = spawn(process.execPath, ['-e', serve], { env: { PATH: process.env.PATH, BOATHOUSE_CC_SESSION: 'mine' }, stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    const port = Number(await new Promise<string>((res) => child.stdout.once('data', (d) => res(String(d)))))
    assert.ok((await sessionPorts('mine')).some((p) => p.port === port && p.pid === child.pid))
    assert.equal(await stopServer('other', child.pid!, port), false)
    assert.equal(await stopServer('mine', child.pid!, port + 1), false)
    assert.equal(await stopServer('mine', process.pid, port), false)
    assert.equal(await stopServer('mine', child.pid!, port), true)
    await waitFor(() => child.signalCode === 'SIGTERM', 5000)
  } finally { child.kill('SIGKILL') }
})
