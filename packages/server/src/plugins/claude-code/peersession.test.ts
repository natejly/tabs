// A linked server's list rows are light: what needs one of its sessions in full (its prompt, its last message) reads that session itself.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-cfg-')) // never the real one
import { kvGet, kvSet } from '../../db.js'
import { seal } from '../../secrets.js'
import { remoteTick } from './delegatemachine.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { forgetPeerList, peerSessions, type PeerRow } from './peers.js'
import { ownerSendWith } from './routes.attach.js'
import { create, liveRec, stop, timing } from './runner.js'
import { DEFAULT_CONFIG, listRow, saveConfig, type Rec } from './store.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const TASKS = 'claude_code.remote_tasks'
const MARK = 'the very last words'

/** One live, idle session here and a linked server that owns `far`. `o.whole`: that server is an older one, whose list carries whole records. `lost` makes its single-session route fail. */
async function world(o: { whole?: boolean }, fn: (w: { ctx: ReturnType<typeof makeCtx>['ctx']; here: Rec; far: Rec; sent(): string[]; lost: { on: boolean } }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ps-repo-')))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo })
  g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'init')
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
  const far = newRec('their-bot', '/srv/repo', { id: 'far', title: 'Port the parser', phase: 'ready', state: 'idle', live: false, prompt: `${'p'.repeat(600)} END OF PROMPT`, result: { at: 1, message: `${'m'.repeat(900)} ${MARK}` } })
  const lost = { on: false }
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url!, 'http://x'), json = (d: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)) }
    if (u.pathname === '/api/claude-code/sessions') return json([o.whole ? far : listRow(far)])
    if (u.pathname === '/api/claude-code/sessions/far') return lost.on ? json({}, 503) : json(far)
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
