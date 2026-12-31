// A linked server's list rows are light: what needs one of its sessions in full (its prompt, its last message) reads that session itself.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeSession } from '@tabs/protocol'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-cfg-')) // never the real one
import { kvGet, kvSet } from '../../db.js'
import { seal } from '../../secrets.js'
import { callOrch, LIMIT } from './delegate.js'
import { remoteTick, startRemote } from './delegatemachine.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { forgetPeerList, peerById, peerSessions, retryPeer, type PeerRow } from './peers.js'
import { ownerSendWith } from './routes.attach.js'
import { create, liveRec, stop, timing } from './runner.js'
import { DEFAULT_CONFIG, listRow, repoOf, saveConfig, sessions, type Rec } from './store.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const TASKS = 'claude_code.remote_tasks'
const MARK = 'the very last words'

/** What the linked server does: `on` fails its single-session route, `down` everything; `wait` holds that route; `full` is what it answers instead of `far`; `asked` counts it. */
interface Lost { on: boolean; down?: boolean; wait?: Promise<void>; full?: Rec; asked: number; /** The server is from before helpers had a route of their own. */ old?: boolean; started: Record<string, any>[]; stopped: string[] }
/** One live, idle session here and a linked server that owns `far`. `o.whole`: that server is an older one, whose list carries whole records. */
async function world(o: { whole?: boolean }, fn: (w: { ctx: ReturnType<typeof makeCtx>['ctx']; here: Rec; far: Rec; sent(): string[]; lost: Lost }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ps-repo-')))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo })
  g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'init')
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }, { id: 'r2', label: 'Repo', path: '/srv/repo', base: 'main', machineId: 'peer:p1' }] })
  const far = newRec('their-bot', '/srv/repo', { id: 'far', title: 'Port the parser', phase: 'ready', state: 'idle', live: false, prompt: `${'p'.repeat(600)} END OF PROMPT`, result: { at: 1, message: `${'m'.repeat(900)} ${MARK}` } })
  const lost: Lost = { on: false, asked: 0, started: [], stopped: [] }
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x'), json = (d: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)) }
    if (lost.down) return json({}, 503)
    if (u.pathname === '/api/claude-code/start-helper' && !lost.old) {
      let raw = ''
      for await (const d of req) raw += d
      lost.started.push(JSON.parse(raw))
      return json({ id: lost.started.length > 1 ? `second${lost.started.length}` : 'second' })
    }
    if (u.pathname === '/api/claude-code/sessions') return json(req.method === 'POST' ? { id: 'unlimited' } : [o.whole ? far : listRow(far)])
    if (u.pathname.endsWith('/stop')) { lost.stopped.push(u.pathname.split('/')[4]!); return json({}) }
    if (u.pathname === '/api/claude-code/sessions/far') { lost.asked++; await lost.wait; return lost.on ? json({}, 503) : json(lost.full ?? far) }
    if (u.pathname === '/api/claude-code/sessions/far/events') return json([])
    json({}, 404)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  ctx.store<PeerRow>('claude_code_peers').put({ id: 'p1', name: 'Box', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, tokenSealed: seal(ctx.cfg.dataRoot, 'link-token'), pairedAt: 1 })
  const fake = installFake([[init(), say('ready'), done(), { wait: new Gate().promise }]])
  const sealMs = timing.sealMs, level = mem.level
  timing.sealMs = -1; mem.level = () => 50
  let id = ''
  try {
    const here = await create(ctx, { agentId: ctx.agents.ensureMain().id, source: 'user', origin: 'user', repoId: 'r1', prompt: 'work', worktree: 'none' } as never) as Rec
    id = here.id
    await waitFor(() => liveRec(ctx, id)?.state === 'idle')
    await fn({ ctx, here: liveRec(ctx, id)!, far, lost, sent: () => fake.fakes[0]!.pushed.map((m) => JSON.stringify(m.message.content)) })
  } finally {
    if (id) await stop(ctx, id)
    timing.sealMs = sealMs; mem.level = level
    fake.restore()
    srv.closeAllConnections(); srv.close()
    cleanup(); fs.rmSync(repo, { recursive: true, force: true })
  }
}

for (const whole of [false, true]) {
  test(`a helper on a linked ${whole ? 'older ' : ''}server hands its parent its whole last message`, { skip: !gitOk }, () => world({ whole }, async ({ ctx, here, sent, lost }) => {
    kvSet(ctx.db, TASKS, JSON.stringify([{ id: 'far', peerId: 'p1', parentId: here.id, title: 'Port the parser' }]))
    lost.on = true
    await remoteTick(ctx)
    assert.ok(!sent().some((m) => m.includes('Delegated task')), 'nothing is handed over without the message')
    assert.equal(JSON.parse(kvGet(ctx.db, TASKS)!).length, 1, 'and it is tried again')
    lost.on = false
    await remoteTick(ctx)
    await waitFor(() => sent().some((m) => m.includes('Delegated task')))
    const m = sent().find((x) => x.includes('Delegated task'))!
    assert.match(m, /Delegated task \(on Box\) far/)
    assert.ok(m.includes(MARK), m)
    assert.deepEqual(JSON.parse(kvGet(ctx.db, TASKS)!), [])
  }))
}

const task = (here: Rec) => ({ id: 'far', peerId: 'p1', parentId: here.id, title: 'Port the parser' })
const left = (ctx: ReturnType<typeof makeCtx>['ctx']): string[] => (JSON.parse(kvGet(ctx.db, TASKS)!) as { id: string }[]).map((t) => t.id)
const handed = (sent: () => string[]): number => sent().filter((m) => m.includes('Delegated task')).length

test('a helper started while a finished one is still being read is not forgotten', { skip: !gitOk }, () => world({}, async ({ ctx, here, sent, lost }) => {
  kvSet(ctx.db, TASKS, JSON.stringify([task(here)]))
  const gate = new Gate()
  lost.wait = gate.promise
  const tick = remoteTick(ctx)
  await waitFor(() => lost.asked === 1)
  await startRemote(ctx, { kind: 'peer', repo: repoOf(ctx, 'r2')!, machine: { id: 'peer:p1' } as never, peer: peerById(ctx, 'p1')! }, here.id, { prompt: 'a second task', engine: 'claude-code' })
  gate.open()
  await tick
  await waitFor(() => handed(sent) === 1)
  assert.deepEqual(left(ctx), ['second'])
}))

test('a helper that got more work after the list was read is waited for, not handed over', { skip: !gitOk }, () => world({}, async ({ ctx, here, far, sent, lost }) => {
  kvSet(ctx.db, TASKS, JSON.stringify([task(here)]))
  lost.full = { ...far, phase: 'running', state: 'running', live: true }
  await remoteTick(ctx)
  assert.equal(lost.asked, 1)
  assert.equal(handed(sent), 0)
  assert.deepEqual(left(ctx), ['far'])
}))

test('a computer known to be silent is not asked for its finished helper until it answers again', { skip: !gitOk }, () => world({}, async ({ ctx, here, sent, lost }) => {
  kvSet(ctx.db, TASKS, JSON.stringify([task(here)]))
  await peerSessions(ctx)
  lost.down = true
  await retryPeer(ctx, 'p1')
  lost.down = false
  await remoteTick(ctx)
  assert.equal(lost.asked, 0)
  assert.deepEqual(left(ctx), ['far'])
  await retryPeer(ctx, 'p1')
  await remoteTick(ctx)
  await waitFor(() => handed(sent) === 1)
  assert.deepEqual(left(ctx), [])
}))

test('a finished helper is read only when its parent can take the result', { skip: !gitOk }, () => world({}, async ({ ctx, here, lost }) => {
  for (const [name, parent, stays] of [['failed', { state: 'failed' }, true], ['archived', { archivedAt: 1 }, true], ['stopped', { state: 'stopped' }, false], ['missing', undefined, false]] as const) {
    if (parent) sessions(ctx).put(newRec(here.agentId, '/tmp/x', { id: name, live: false, state: 'idle', ...(parent as Partial<Rec>) }))
    kvSet(ctx.db, TASKS, JSON.stringify([{ ...task(here), parentId: name }]))
    await remoteTick(ctx)
    assert.deepEqual([lost.asked, left(ctx)], [0, stays ? ['far'] : []], name)
  }
}))

test('a mentioned session of a linked server rides along with more of its prompt than a list row has', { skip: !gitOk }, () => world({}, async ({ ctx, here, sent }) => {
  await ownerSendWith(ctx, here, { text: 'compare with it', sessions: ['far'] })
  await waitFor(() => sent().some((m) => m.includes('compare with it')))
  assert.ok(sent().at(-1)!.includes('END OF PROMPT'))
}))

test('an older linked server\'s whole records become light rows here', { skip: !gitOk }, () => world({ whole: true }, async ({ ctx }) => {
  forgetPeerList(ctx, 'p1')
  const [row] = await peerSessions(ctx) as CodeSession[]
  assert.equal(row!.prompt.length, 200)
  assert.equal(row!.result!.message, undefined)
  assert.equal(row!.peer!.label, 'Box')
}))

const orch = async (ctx: ReturnType<typeof makeCtx>['ctx'], here: Rec, name: string, args: Record<string, unknown>) => {
  const r = await callOrch(ctx, here.id, name, args, new AbortController().signal)
  return { text: r.content.map((x) => ('text' in x ? x.text : '')).join('\n'), bad: !!r.isError }
}
const toBox = { task: 'Port it', machine: 'peer:p1' }

test('a helper on a linked server is started with its parent\'s mode and taint, never that server\'s default', { skip: !gitOk }, () => world({}, async ({ ctx, here, lost }) => {
  await peerSessions(ctx)
  here.startMode = 'ask'; here.tainted = true; here.taintSources = ['web']
  assert.equal((await orch(ctx, here, 'delegate_task', toBox)).bad, false)
  assert.equal(lost.started[0]!.mode, 'ask')
  assert.deepEqual(lost.started[0]!.helper, { parent: here.id, title: here.title, source: 'user', tainted: true, taintSources: ['web'] })
  delete here.startMode
  ctx.agents.update(here.agentId, { skipPermissions: true })
  here.noSkip = true // a workflow step: the Bot's Skip never covers it, so nor its helper
  await orch(ctx, here, 'delegate_task', toBox)
  assert.notEqual(lost.started[1]!.mode, 'skip')
  assert.equal(lost.started[1]!.helper.noSkip, true)
}))

test('a linked server from before helpers had limits starts none', { skip: !gitOk }, () => world({}, async ({ ctx, here, lost }) => {
  await peerSessions(ctx)
  lost.old = true
  const r = await orch(ctx, here, 'delegate_task', toBox)
  assert.ok(r.bad)
  assert.match(r.text, /Box is too old .* update Tabs there/)
  assert.equal(kvGet(ctx.db, TASKS) ?? '[]', '[]')
}))

test('helpers on a linked server hold the parent\'s slots until they end or are stopped, and count for good towards its total', { skip: !gitOk }, () => world({}, async ({ ctx, here, lost }) => {
  await peerSessions(ctx)
  for (let i = 0; i < LIMIT.children; i++) assert.equal((await orch(ctx, here, 'delegate_task', toBox)).bad, false)
  assert.match((await orch(ctx, here, 'delegate_task', toBox)).text, /already live/)
  assert.match((await orch(ctx, here, 'task_cancel', { task: 'second' })).text, /Stopped .* on Box/)
  assert.deepEqual(lost.stopped, ['second'])
  assert.equal((await orch(ctx, here, 'delegate_task', toBox)).bad, false)
  here.remoteHelpers = LIMIT.total
  await orch(ctx, here, 'task_cancel', { task: 'second2' })
  assert.match((await orch(ctx, here, 'delegate_task', toBox)).text, /the most it may/)
}))

test('what a tainted helper on a linked server says taints its parent', { skip: !gitOk }, () => world({}, async ({ ctx, here, far, sent, lost }) => {
  kvSet(ctx.db, TASKS, JSON.stringify([task(here)]))
  lost.full = { ...far, tainted: true, taintSources: ['web'] }
  await remoteTick(ctx)
  await waitFor(() => handed(sent) === 1)
  assert.equal(liveRec(ctx, here.id)!.tainted, true)
  assert.deepEqual(liveRec(ctx, here.id)!.taintSources, ['web'])
}))
