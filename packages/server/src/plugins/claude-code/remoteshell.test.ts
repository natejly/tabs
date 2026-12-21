import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { WebSocket } from 'ws'
import type { UcHelloRequest } from '@boathouse/protocol'
import { createExecutor, type DaemonSettings } from '../../../../daemon/src/executor.js'
import { ptyModule, type PtyLike } from '../../../../daemon/src/pty.js'
import { Bridge } from '../../bridge.js'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { shellGet, shellKill } from './shell.js'
import { shellUpgrades, viewRoutes } from './viewroutes.js'

// A session on sliger: the owner's Terminal is a shell ON sliger (the daemon there holds the pty), reached over the bridge, never a local one.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rshell-')))
const hello: UcHelloRequest = { label: 'sliger-ubuntu', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'linux' }

function fakePty() {
  const log: string[] = []
  let data: (d: string) => void = () => {}
  let exit: (e: { exitCode: number }) => void = () => {}
  const p: PtyLike = { pid: 7, onData: (cb) => { data = cb }, onExit: (cb) => { exit = cb }, write: (d) => { log.push(`w:${d}`); data(d.replace('\r', '\r\n') + '$ ') }, resize: (c, r) => log.push(`r:${c}x${r}`), kill: () => exit({ exitCode: 0 }), pause() {}, resume() {} }
  let spawned: { cmd: string; args: string[]; cwd: string } | undefined
  ptyModule.set({ spawn: (cmd, args, o) => { spawned = { cmd, args, cwd: o.cwd }; return p } })
  return { log, say: (d: string) => data(d), exit: (n: number) => exit({ exitCode: n }), spawned: () => spawned }
}

async function rig() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.bridge.hello('sliger', hello, false)
  const settings: DaemonSettings = { localToolPermission: 'always', localRoot: root }
  const ex = createExecutor({ getSettings: () => settings, send: (f) => ctx.bridge.submit('sliger', [f]), undoRoot: path.join(root, 'undo'), deny: { home: root, dataRoot: path.join(root, '.bh') } })
  let acks: string[] = []
  const pump = setInterval(() => { for (const r of ctx.bridge.poll('sliger', acks, 10)) { acks.push(r.id); void ex.handle(r.frame) } }, 5)
  const rec = { id: 's1', agentId: 'a1', cwd: root, repoId: 'r', remote: true, machineId: 'sliger' }
  ;(ctx as { store: unknown }).store = (n: string) => n === 'claude_code_sessions' ? { get: (id: string) => (id === 's1' ? rec : undefined), list: () => [rec] } : { get: () => undefined, list: () => [] }
  return { ctx, ex, done: () => { clearInterval(pump); ex.cancelAll(); cleanup() } }
}
const until = async (fn: () => unknown, ms = 5000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout: ' + fn.toString()); await new Promise((r) => setTimeout(r, 10)) } }

test('a remote session\'s terminal is a pty shell on that computer: header, cwd, input, resize, output and exit over the websocket', async () => {
  const f = fakePty()
  const r = await rig()
  const owned = r.ctx as unknown as { cfg: { dataRoot: string } }
  const srv = http.createServer()
  try {
    const a = new Hono()
    a.use('*', async (cx, next) => { (cx as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: 'owner' }); await next() })
    a.onError((e, cx) => cx.json({ error: e.message }, (e as { status?: 400 }).status ?? 500))
    viewRoutes(a, r.ctx)
    const res = await a.request('/api/claude-code/sessions/s1/shells', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cols: 100, rows: 30 }) })
    assert.equal(res.status, 201)
    const made = (await res.json()) as { id: string; machineLabel: string; cwd: string; machineId: string }
    assert.deepEqual([made.machineId, made.machineLabel, made.cwd], ['sliger', 'sliger-ubuntu', root]) // the header reads "sliger-ubuntu: <cwd>"
    await until(() => f.spawned())
    assert.deepEqual([f.spawned()!.cwd, f.spawned()!.args], [root, ['-l']]) // spawned by the daemon there, in the session's folder, as a login shell
    assert.match(f.spawned()!.cmd, /sh$/)
    // the session's files are on that computer: listing reads them there (remotefiles.test.ts), but a save never writes to this server's disk
    assert.equal((await a.request('/api/claude-code/sessions/s1/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: 'a.txt', text: 'x', version: 'a'.repeat(64) }) })).status, 409)

    const [route] = shellUpgrades(r.ctx)
    srv.on('upgrade', (req, sock, head) => { const m = req.url!.match(route!.pattern); if (m) route!.handle(req, sock, head, m); else sock.destroy() })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const tok = ensureToken(owned.cfg.dataRoot)
    const msgs: { t: string; d?: string; code?: number | null; machine?: string; cwd?: string }[] = []
    const ws = await new Promise<WebSocket>((ok, no) => { const w = new WebSocket(`ws://127.0.0.1:${(srv.address() as { port: number }).port}/api/claude-code/sessions/s1/shells/${made.id}/ws`, [`bearer.${tok}`]); w.on('message', (m) => msgs.push(JSON.parse(String(m)))); w.on('open', () => ok(w)); w.on('error', no) }) // listener first: `hello` rides the upgrade
    const text = () => msgs.filter((m) => m.t === 'out').map((m) => m.d).join('')
    await until(() => msgs.some((m) => m.t === 'hello'))
    assert.deepEqual([msgs[0]!.machine, msgs[0]!.cwd], ['sliger-ubuntu', root])
    f.say('nate@sliger:~$ ')
    ws.send(JSON.stringify({ t: 'in', d: 'ls\r' }))
    ws.send(JSON.stringify({ t: 'resize', cols: 140, rows: 50 }))
    await until(() => text().includes('ls\r\n$ '))
    await until(() => f.log.includes('r:140x50'))
    assert.deepEqual(f.log.filter((l) => l.startsWith('w:')), ['w:ls\r'])
    f.exit(3)
    await until(() => msgs.some((m) => m.t === 'exit'))
    assert.equal(msgs.find((m) => m.t === 'exit')!.code, 3)
    ws.close()
    shellKill(r.ctx, shellGet(r.ctx, 's1', made.id)!)
  } finally { srv.close(); ptyModule.set(undefined); r.done() }
})

test('the daemon\'s permission check gates the remote shell: Never refuses, and the owner reads why in the terminal', async () => {
  fakePty()
  const r = await rig()
  try {
    const refusing = createExecutor({ getSettings: () => ({ localToolPermission: 'never', localRoot: root }), send: (fr) => r.ctx.bridge.submit('sliger', [fr]), undoRoot: path.join(root, 'undo'), deny: { home: root, dataRoot: path.join(root, '.bh') } })
    const orig = r.ex.handle
    r.ex.handle = refusing.handle.bind(refusing) // same pump, stricter daemon
    const { shellStart } = await import('./shell.js')
    const sh = shellStart(r.ctx, { sessionId: 's1', cwd: root, remote: { machineId: 'sliger', label: 'sliger-ubuntu', bridge: r.ctx.bridge }, exists: () => true })
    await until(() => /Never/.test(sh.text))
    await until(() => sh.endedAt)
    r.ex.handle = orig
  } finally { ptyModule.set(undefined); r.done() }
})

test('a remote session cannot run a project script on this server', async () => {
  const r = await rig()
  try {
    const { shellStart } = await import('./shell.js')
    assert.throws(() => shellStart(r.ctx, { sessionId: 's1', cwd: root, remote: { machineId: 'sliger', label: 'x', bridge: r.ctx.bridge }, script: { pm: 'npm', name: 'x', pmPath: '/usr/bin/npm' }, exists: () => true }), /run on the server/)
  } finally { r.done() }
})
