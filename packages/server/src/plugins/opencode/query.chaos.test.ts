import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec, setup } from '../claude-code/fakesdk.js'
import { recoverSessions } from '../claude-code/runner.js'
import { sessions } from '../claude-code/store.js'
import './index.js' // registers the engine
import type { Ctx } from '../../ctx.js'
import type { Rec } from '../claude-code/store.js'
import { deps, openCodeQuery } from './query.js'
import type { Server } from './cli.js'

// A scripted `opencode serve` (HTTP + SSE) behind the `deps` seam: no real OpenCode, no provider, no process.

interface Fake {
  url: string
  version: string
  signedIn: boolean
  sse: http.ServerResponse[]
  pending: unknown[]
  replies: { id: string; decision: string }[]
  prompts: string[]
  sseConnects: number
  emit(type: string, data: Record<string, unknown>): void
  dropStreams(): void
  close(): Promise<void>
}

async function fakeOpenCode(over: Partial<Pick<Fake, 'version' | 'signedIn'>> = {}): Promise<Fake> {
  const f = { version: '2.1.0', signedIn: true, sse: [], pending: [], replies: [], prompts: [], sseConnects: 0, ...over } as unknown as Fake
  const sockets = new Set<import('node:net').Socket>()
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x')
    const json = (v: unknown): void => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: v })) }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const p = url.pathname
      if (p === '/api/event') {
        f.sseConnects++
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        f.sse.push(res)
        res.write(`data: ${JSON.stringify({ type: 'server.connected', data: {} })}\n\n`)
        res.on('close', () => { f.sse = f.sse.filter((r) => r !== res) })
        return
      }
      if (p === '/api/info') return json({ version: f.version })
      if (p === '/api/provider') return json(f.signedIn ? [{ id: 'fake' }] : [])
      if (p === '/api/permission/saved') return json([])
      if (p === '/api/model') return json([{ providerID: 'fake', id: 'm', enabled: true }])
      if (p === '/api/model/default') return json({ providerID: 'fake', id: 'm' })
      if (p === '/api/session' && req.method === 'POST') return json({ id: 'ses_1' })
      if (p === '/api/session/ses_1/permission') return json(f.pending)
      if (p === '/api/session/ses_1/prompt') { f.prompts.push(JSON.parse(body).text); return json({}) }
      const m = /\/permission\/([^/]+)\/reply$/.exec(p)
      if (m) { f.replies.push({ id: m[1]!, decision: JSON.parse(body).decision }); f.pending = f.pending.filter((x) => (x as { id: string }).id !== m[1]); return json({}) }
      if (p.endsWith('/interrupt')) return json({})
      res.statusCode = 404; res.end('{}')
    })
  })
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  f.url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  f.emit = (type, data) => { for (const r of f.sse) r.write(`data: ${JSON.stringify({ type, data })}\n\n`) }
  f.dropStreams = () => { for (const r of f.sse.splice(0)) r.destroy() }
  f.close = () => new Promise((r) => { for (const s of sockets) s.destroy(); srv.close(() => r()) })
  return f
}

interface Fk { server: Server; killed: number; crash(code?: number): void }
const fakeServer = (f: Fake): Fk => {
  let exit!: (c: number | null) => void
  const exited = new Promise<number | null>((r) => (exit = r))
  const k: Fk = { killed: 0, crash: (c = 1) => exit(c), server: { url: f.url, password: 'pw', pid: 999999, proc: {} as never, exited, kill: () => { k.killed++; exit(null) } } }
  return k
}

const rec = { id: 'r1', agentId: 'a', cwd: '/w', title: 't', model: 'fake/m' } as unknown as Rec
const ctx = { agents: { get: () => undefined } } as unknown as Ctx
const userMsg = (text: string) => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' }) as never

/** A prompt stream like the runner's: one message, then it stays open. */
function prompts(...texts: string[]): AsyncIterable<never> {
  return (async function* () { for (const t of texts) yield userMsg(t); await new Promise(() => undefined) })()
}

const until = async (fn: () => boolean, ms = 4000): Promise<void> => { for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 20))) if (fn()) return; assert.ok(fn(), 'timed out') }

function harness(f: Fake, o: { canUseTool?: (name: string, input: Record<string, unknown>, opt: { signal: AbortSignal }) => Promise<unknown> } = {}) {
  const k = fakeServer(f)
  const asked: string[] = []
  const stderr: string[] = []
  const saved = { resolve: deps.resolve, start: deps.start }
  deps.resolve = () => '/fake/opencode'
  deps.start = (async () => k.server) as never
  const ac = new AbortController()
  const q = openCodeQuery(ctx, { ...rec } as Rec, {
    prompt: prompts('hi'),
    options: { cwd: '/w', model: 'fake/m', abortController: ac, stderr: (s: string) => void stderr.push(s), canUseTool: async (name: string, input: Record<string, unknown>, opt: { signal: AbortSignal }) => { asked.push(name); return o.canUseTool ? o.canUseTool(name, input, opt) : { behavior: 'allow' } } } as never,
  })
  const msgs: { type: string; subtype?: string }[] = []
  let ended: unknown = 'running'
  void (async () => { try { for await (const m of q as AsyncIterable<{ type: string; subtype?: string }>) msgs.push(m); ended = 'done' } catch (e) { ended = e } })()
  return { k, q, ac, asked, stderr, msgs, ended: () => ended, restore: () => { deps.resolve = saved.resolve; deps.start = saved.start } }
}
const ask = (id: string) => ({ id, sessionID: 'ses_1', action: 'shell', resources: ['ls'], source: { type: 'tool', id: `call_${id}` } })

test('a session that works: init message, prompt delivered, permission goes to the gate once', async () => {
  const f = await fakeOpenCode()
  const h = harness(f)
  try {
    await until(() => f.prompts.length === 1)
    f.emit('permission.asked', ask('per_1'))
    await until(() => f.replies.length === 1)
    assert.deepEqual(h.asked, ['Bash'])
    assert.equal(f.replies[0]!.decision, 'once')
    assert.equal(h.msgs[0]?.subtype, 'init')
  } finally { h.q.return!(); h.restore(); await f.close() }
})

test('Stop while the server is still starting does not leave the server running', async () => {
  const f = await fakeOpenCode()
  const k = fakeServer(f)
  const saved = { resolve: deps.resolve, start: deps.start }
  deps.resolve = () => '/fake/opencode'
  deps.start = (async () => { await new Promise((r) => setTimeout(r, 150)); return k.server }) as never
  try {
    const ac = new AbortController()
    const q = openCodeQuery(ctx, { ...rec } as Rec, { prompt: prompts('hi'), options: { cwd: '/w', model: 'fake/m', abortController: ac } as never })
    await new Promise((r) => setTimeout(r, 30))
    ac.abort() // the owner pressed Stop during startup
    await until(() => k.killed > 0, 1500)
    q.close!()
  } finally { deps.resolve = saved.resolve; deps.start = saved.start; await f.close() }
})

test('the server crashing mid-session fails the query, kills the process group, and no card appears afterwards', async () => {
  const f = await fakeOpenCode()
  const h = harness(f)
  try {
    await until(() => f.prompts.length === 1)
    h.k.crash(137)
    await until(() => h.ended() !== 'running')
    assert.match(String((h.ended() as Error).message), /exited unexpectedly/)
    assert.ok(h.k.killed >= 1)
    // a permission the dead server had already put on the wire must not open a card for a dead session
    const before = h.asked.length
    f.emit('permission.asked', ask('per_late'))
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(h.asked.length, before)
    // and the event pump stops retrying: no reconnect storm after the failure
    const c = f.sseConnects
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(f.sseConnects, c)
  } finally { h.restore(); await f.close() }
})

test('an event stream that drops resumes, and a permission asked during the gap is answered once', async () => {
  const f = await fakeOpenCode()
  const h = harness(f)
  try {
    await until(() => f.prompts.length === 1)
    f.dropStreams()
    f.pending = [ask('per_gap')] // asked while the stream was down: only the re-list can see it
    await until(() => f.replies.length === 1 && f.sseConnects >= 2, 4000)
    assert.equal(f.replies[0]!.id, 'per_gap')
    // the same ask re-delivered on the stream is not a second card
    f.emit('permission.asked', ask('per_gap'))
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(h.asked.length, 1)
  } finally { h.q.return!(); h.restore(); await f.close() }
})

test('a stream that never comes back ends the query with a clear error and frees the server', async () => {
  const f = await fakeOpenCode()
  const h = harness(f)
  try {
    await until(() => f.prompts.length === 1)
    await f.close() // the whole API is gone
    await until(() => h.ended() !== 'running', 15_000)
    assert.match(String((h.ended() as Error).message), /Lost the connection|exited/)
    assert.ok(h.k.killed >= 1)
  } finally { h.restore() }
})

test('OpenCode 1.x is refused with the upgrade hint and the server is killed', async () => {
  const f = await fakeOpenCode({ version: '1.9.0' })
  const h = harness(f)
  try {
    await until(() => h.ended() !== 'running')
    assert.match(String((h.ended() as Error).message), /needs OpenCode 2\.x.*opencode upgrade/)
    assert.equal(h.k.killed, 1)
  } finally { h.restore(); await f.close() }
})

test('not signed in: the sign-in hint, the server is killed', async () => {
  const f = await fakeOpenCode({ signedIn: false })
  const h = harness(f)
  try {
    await until(() => h.ended() !== 'running', 30_000)
    assert.match(String((h.ended() as Error).message), /auth login/)
    assert.equal(h.k.killed, 1)
  } finally { h.restore(); await f.close() }
})

test('binary missing: the install hint, nothing started', async () => {
  const saved = { resolve: deps.resolve, start: deps.start }
  let started = 0
  deps.resolve = () => undefined
  deps.start = (async () => { started++; throw new Error('no') }) as never
  try {
    const q = openCodeQuery(ctx, { ...rec } as Rec, { prompt: prompts('hi'), options: { cwd: '/w' } as never })
    await assert.rejects(async () => { for await (const _ of q as AsyncIterable<unknown>) void _ }, /not installed/)
    assert.equal(started, 0)
  } finally { deps.resolve = saved.resolve; deps.start = saved.start }
})

test('Stop during a pending approval aborts the card, rejects the ask, and kills the server', async () => {
  const f = await fakeOpenCode()
  let signal!: AbortSignal
  const h = harness(f, { canUseTool: (_n, _i, o) => { signal = o.signal; return new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted')))) } })
  try {
    await until(() => f.prompts.length === 1)
    f.emit('permission.asked', ask('per_1'))
    await until(() => !!signal)
    h.ac.abort()
    await until(() => h.k.killed > 0, 2000)
    assert.equal(signal.aborted, true)
  } finally { h.restore(); await f.close() }
})

test('two sessions at once keep their own servers, cards and teardown', async () => {
  const fa = await fakeOpenCode(), fb = await fakeOpenCode()
  const a = harness(fa), b = harness(fb)
  try {
    await until(() => fa.prompts.length === 1 && fb.prompts.length === 1)
    fa.emit('permission.asked', ask('per_a'))
    await until(() => fa.replies.length === 1)
    assert.equal(fb.replies.length, 0)
    a.q.return!()
    assert.equal(a.k.killed, 1)
    assert.equal(b.k.killed, 0)
    fb.emit('permission.asked', ask('per_b'))
    await until(() => fb.replies.length === 1)
  } finally { a.q.return!(); b.q.return!(); a.restore(); b.restore(); await fa.close(); await fb.close() }
})

test('boot recovery SIGKILLs an orphaned OpenCode server even when it ignores SIGTERM, and leaves a process that is not OpenCode alone', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root, {}, false)
  // "opencode" in the command line is what isProcess looks for; the trap makes SIGTERM useless
  const hung = spawn('sh', ['-c', 'trap "" TERM; while :; do sleep 1; done', 'opencode-serve'], { detached: true, stdio: 'ignore' })
  const other = spawn('sh', ['-c', 'while :; do sleep 1; done', 'unrelated'], { detached: true, stdio: 'ignore' })
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  try {
    await new Promise((r) => setTimeout(r, 200))
    const agentId = ctx.agents.ensureMain().id
    const a = newRec(agentId, root, { state: 'running', live: true, engine: 'opencode', pid: hung.pid })
    const b = newRec(agentId, root, { state: 'running', live: true, engine: 'opencode', pid: other.pid })
    for (const r of [a, b]) sessions(ctx).put(r)
    recoverSessions(ctx)
    await until(() => !alive(hung.pid!), 3000)
    assert.equal(alive(other.pid!), true)
  } finally {
    for (const c of [hung, other]) { try { process.kill(-c.pid!, 'SIGKILL') } catch { /* gone */ } }
    cleanup()
  }
})
