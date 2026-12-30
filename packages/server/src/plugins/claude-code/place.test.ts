// Which computer a coding session starts on: the owner's ranked list, its limits, and the starts that must not be moved.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { CodePlacement, PlacementComputer } from '@tabs/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-cfg-')) // never the real one
import { kvSet } from '../../db.js'
import { setMachineLoad } from '../../machineload.js'
import { seal } from '../../secrets.js'
import { callOrch } from './delegate.js'
import { done, Gate, init, installFake, say, type Step } from './fakesdk.js'
import { listCodeMachines } from './machines.js'
import { mem } from './memory.js'
import { ownerEnv, ownerStartRoutes } from './ownerstart.js'
import { forgetPeerList, peerSessions, type PeerRow } from './peers.js'
import { ALL_FULL, place, placement, placementRoutes } from './place.js'
import { create, stop } from './runner.js'
import { DEFAULT_CONFIG, repoOf, saveConfig, sessions, type Rec } from './store.js'
import { codeTools } from './tools.js'

ownerEnv.fake = true
const caps = { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } as const
type Any = any
interface World {
  ctx: ReturnType<typeof makeCtx>['ctx']; dir: string; server: string
  rank(computers: PlacementComputer[], o?: Partial<CodePlacement> & { pick?: 'order' | 'spread' }): void
  /** A start as a workflow or a Bot's own code makes it. */ start(o?: object): Promise<Rec>
  api(method: string, p: string, b?: unknown): Promise<{ status: number; body: Any }>
  bot(i: object): Promise<{ text: string; rec?: Rec }>
  /** What the linked server was asked to start, and what it says of itself. */ peer: { started: { route: string; body: Any }[]; ready: boolean; down: boolean; rows: Any[] }
}
/** The project "Web" on three computers: this server, "Box" (tools only) and "Far" (a linked server). */
async function world(fn: (w: World) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pl-repo-')))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir })
  g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'i')
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [
    { id: 'here', label: 'Web', path: dir, base: 'main' }, { id: 'box', label: 'Web', path: '/srv/web', base: 'main', machineId: 'box' }, { id: 'far', label: 'Web', path: '/far/web', base: 'main', machineId: 'peer:p1' },
  ] } as never)
  ctx.bridge.hello('box', { label: 'Box', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform: 'linux' } as never, false)
  ctx.bridge.request = (async (f: Any) => ({ type: 'control', requestId: f.requestId, event: 'exit', exitCode: 0 })) as never
  setMachineLoad('box', { memFreePct: 90, diskFreeGb: 100, cpuLoad: 0, cores: 16 })
  const peer: World['peer'] = { started: [], ready: true, down: false, rows: [] }
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x'), json = (d: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)) }
    if (peer.down) return json({}, 503)
    if (u.pathname === '/api/claude-code/machines') return json({ machines: [{ id: 'their-id', label: 'Far', platform: 'linux', server: true, online: true, canRun: true, load: { cpu: 0.1, memFreePct: 80 } }], defaultId: 'their-id' })
    if (u.pathname === '/api/claude-code/start-engines') return json({ engines: [{ id: 'claude-code', ready: peer.ready }], at: 1, stale: false })
    if (req.method === 'POST') {
      let raw = ''
      for await (const d of req) raw += d
      peer.started.push({ route: u.pathname, body: JSON.parse(raw || '{}') })
      return json({ id: `far-${peer.started.length}`, title: 'T' })
    }
    if (u.pathname === '/api/claude-code/sessions') return json(peer.rows)
    json({}, 404)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  ctx.store<PeerRow>('claude_code_peers').put({ id: 'p1', name: 'Far', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, tokenSealed: seal(ctx.cfg.dataRoot, 'link-token'), pairedAt: 1 })
  const level = mem.level; mem.level = () => 60
  const fake = installFake(Array.from({ length: 16 }, (): Step[] => [init(), say('ok'), { wait: new Gate().promise }, done()]))
  const main = ctx.agents.ensureMain()
  const app = new Hono(); app.use('*', async (c, n) => { c.set('principal' as never, { kind: 'owner' } as never); await n() }); app.onError((e: Any, c) => c.json({ error: e.message }, e.status ?? 500)); ownerStartRoutes(app, ctx); placementRoutes(app, ctx)
  for (let i = 0; i < 100 && !listCodeMachines(ctx).machines.some((m) => m.id === 'their-id'); i++) { await peerSessions(ctx); await new Promise((r) => setTimeout(r, 20)) }
  const w: World = {
    ctx, dir, peer, server: listCodeMachines(ctx).machines.find((m) => m.server)!.id,
    rank: (computers, { pick = 'order', ...o } = {}) => kvSet(ctx.db, 'claude_code.placement', JSON.stringify({ on: true, active: 'auto', profiles: [{ id: 'default', name: 'Everyday', pick, computers }], ...o })),
    start: async (o = {}) => await create(ctx, { agentId: main.id, source: 'user', origin: 'agent', prompt: 'p', repoId: 'here', ...o } as never) as Rec,
    api: async (method, p, b) => { const r = await app.request(p, { method, headers: { 'content-type': 'application/json' }, ...(b === undefined ? {} : { body: JSON.stringify(b) }) }); return { status: r.status, body: await r.json() } },
    bot: async (i) => {
      const had = new Set(sessions(ctx).list().map((s) => s.id))
      const c = { ctx, t: { agent: main, mSessionId: main.currentSessionId }, source: 'user', turn: { tainted: false, sources: new Set() }, widget: () => true, authorizedBy: 'approval', signal: new AbortController().signal, emit() {}, progress() {} }
      const r = await (codeTools.find((x) => x.name === 'code') as Any).run({ action: 'start', prompt: 'do it', ...i }, c)
      const rec = sessions(ctx).list().find((s) => !had.has(s.id))
      return { text: typeof r === 'string' ? r : JSON.stringify(r), ...(rec ? { rec } : {}) }
    },
  }
  try { await fn(w) } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => undefined)
    fake.restore(); mem.level = level; srv.closeAllConnections(); srv.close(); cleanup(); fs.rmSync(dir, { recursive: true, force: true })
  }
}
const web = (w: World) => repoOf(w.ctx, 'here')!

test('switched off, nothing is moved; asked for by name ("auto"), it still picks', () => world(async (w) => {
  assert.equal(placement(w.ctx).on, false)
  assert.equal((await w.start()).remote, undefined)
  assert.equal(await place(w.ctx, web(w), { worktree: false, peers: true }), undefined)
  assert.ok(await place(w.ctx, web(w), { worktree: false, peers: true, force: true }))
}))

test('in order: fills the first computer to its limit, then the next, and says when all are full', () => world(async (w) => {
  w.rank([{ id: 'box', max: 2 }, { id: w.server, max: 1 }, { id: 'peer:p1', never: true }])
  const at = []
  for (let i = 0; i < 3; i++) at.push((await w.start({ worktree: 'none' })).machineId)
  assert.deepEqual(at, ['box', 'box', 'local'])
  await assert.rejects(w.start({ worktree: 'none' }), (e: Error) => e.message === ALL_FULL)
}))

test('starts made together each see the one before', () => world(async (w) => {
  w.rank([{ id: 'box', max: 1 }, { id: w.server, max: 1 }, { id: 'peer:p1', never: true }])
  const got = await Promise.all([1, 2, 3].map(() => place(w.ctx, web(w), { worktree: false, peers: true }).then((x) => x!.machine.id, (e: Error) => e.message)))
  assert.deepEqual(got.sort(), ['box', w.server, ALL_FULL].sort())
}))

test('a start that needs a new worktree is never sent to a computer that cannot make one', () => world(async (w) => {
  w.rank([{ id: 'box' }])
  const s = await w.start({ worktree: 'new' })
  assert.equal(s.remote, undefined)
  assert.notEqual(s.cwd, w.dir)
}))

test('a computer somebody names is used, whatever the list says', () => world(async (w) => {
  w.rank([{ id: 'box' }, { id: w.server, never: true }])
  const label = listCodeMachines(w.ctx).machines.find((m) => m.server)!.label
  assert.equal((await w.bot({ repo: 'Web', machine: label })).rec?.remote, undefined)
  w.rank([{ id: w.server }, { id: 'box', never: true }])
  assert.equal((await w.bot({ repo: 'Web', machine: 'Box' })).rec?.machineId, 'box')
  const own = await w.api('POST', '/api/claude-code/sessions', { repoId: 'here', machineId: w.server, engine: 'claude-code', prompt: 'x', workspace: 'current' })
  assert.equal(own.status, 200, JSON.stringify(own.body))
  assert.equal(sessions(w.ctx).get(own.body.id)!.remote, undefined)
}))

test('a Bot that names no computer can land on a linked server, through the route that keeps its limits', () => world(async (w) => {
  w.rank([{ id: 'peer:p1' }])
  const r = await w.bot({ repo: 'Web' })
  assert.equal(r.rec, undefined, 'nothing started here')
  assert.equal(w.peer.started.length, 1, r.text)
  const { route, body } = w.peer.started[0]!
  assert.equal(route, '/api/claude-code/start-helper')
  assert.equal(body.path, '/far/web')
  assert.ok(['ask', 'edits', 'review', 'act'].includes(body.mode), body.mode)
  assert.ok(body.helper, 'it is not started as the owner')
}))

test('the start box\'s Auto picks, also with the switch off', () => world(async (w) => {
  w.rank([{ id: 'peer:p1' }], { on: false })
  const r = await w.api('POST', '/api/claude-code/sessions', { repoId: 'here', machineId: 'auto', engine: 'claude-code', prompt: 'x', workspace: 'new' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(w.peer.started.map((x) => [x.route, x.body.path, x.body.workspace]), [['/api/claude-code/sessions', '/far/web', 'new']])
}))

test('delegate_task to "auto" follows the list', () => world(async (w) => {
  const p = await w.start({ origin: 'user', worktree: 'new', machineId: w.server })
  w.rank([{ id: 'peer:p1' }])
  const r = await callOrch(w.ctx, p.id, 'delegate_task', { task: 'X', title: 'T', machine: 'auto' }, new AbortController().signal)
  assert.equal(w.peer.started.length, 1, JSON.stringify(r))
}))

test('a rule about a linked server holds under both of its ids', () => world(async (w) => {
  assert.equal(listCodeMachines(w.ctx).machines.find((m) => m.peerId === 'p1')!.id, 'their-id')
  w.rank([{ id: 'peer:p1', never: true }, { id: 'their-id' }])
  assert.deepEqual(placement(w.ctx).profiles[0]!.computers, [{ id: 'their-id', never: true }])
}))

test('a linked server that is down, or where the engine is not ready, is passed over; its own sessions count', () => world(async (w) => {
  const pick = async () => { const x = (await place(w.ctx, web(w), { worktree: true, peers: true, engine: 'claude-code' }))!; x.release(); return x.machine.id }
  w.rank([{ id: 'peer:p1', max: 1 }])
  assert.equal(await pick(), 'their-id')
  w.peer.ready = false
  assert.equal(await pick(), w.server)
  w.peer.ready = true
  w.peer.rows = [{ id: 'x', agentId: 'b', repoId: 'r', cwd: '/far/web', title: 'T', prompt: 'p', state: 'running', live: true, files: [], createdAt: 1 }]
  forgetPeerList(w.ctx, 'p1')
  assert.equal(await pick(), w.server, 'its one place is taken')
  w.peer.rows = []; forgetPeerList(w.ctx, 'p1'); w.peer.down = true
  assert.equal(await pick(), w.server)
}))

test('the settings route keeps what it is given, refuses a list that cannot work, and reads the old switches', () => world(async (w) => {
  w.ctx.settings.put({ loadBalancing: true, loadWeights: { box: 'manual', [w.server]: 'prefer' } } as never, 'owner')
  const old = (await w.api('GET', '/api/claude-code/placement')).body.placement as CodePlacement
  assert.equal(old.on, true)
  assert.deepEqual(old.profiles[0]!.computers, [{ id: w.server }, { id: 'box', never: true }])
  const night = { id: 'n', name: 'Overnight', pick: 'spread', computers: [{ id: 'box' }], hours: { days: [1], from: '22:00', to: '07:00' } }
  const next = { ...old, profiles: [...old.profiles, night] }
  assert.deepEqual((await w.api('PUT', '/api/claude-code/placement', next)).body.placement, next)
  assert.equal((await w.api('PUT', '/api/claude-code/placement', { ...next, profiles: [night] })).status, 400)
  assert.equal((await w.api('PUT', '/api/claude-code/placement', { ...next, active: 'gone' })).status, 400)
  assert.deepEqual(placement(w.ctx), next)
}))
