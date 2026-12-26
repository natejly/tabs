import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createDockerBox, type DockerFn } from './plugins/computer/docker.js'
import type { PluginManifest } from './plugins/types.js'
import { createApp } from './http.js'
import { HttpError } from './util.js'
import { FakeClaude, makeCtx } from './testutil.js'
import os from 'node:os'
import { clearErrors, initErrors, installProcessHandlers, onUncaughtException, onUnhandledRejection, recentErrors, recordError, repeatedErrors, setErrorReporter, postInstead, wakeRuns, watchRepeats } from './errors.js'

test('repeated soft errors: 3 of the same (scope, message) count, 50 still one per scope, another scope is a second, silent and loud never', () => {
  clearErrors()
  let fired = 0
  const off = watchRepeats(() => fired++)
  try {
    const soft = (scope: string, msg: string) => recordError(new Error(msg), { source: 'test', scope, level: 'soft' })
    soft('memory', 'capture lost'); soft('memory', 'capture lost')
    assert.deepEqual(repeatedErrors(), [])
    soft('memory', 'capture lost')
    assert.deepEqual(repeatedErrors().map((r) => [r.scope, r.msg, r.count]), [['memory', 'capture lost', 3]])
    for (let i = 0; i < 47; i++) soft('memory', 'capture lost')
    assert.equal(repeatedErrors().length, 1)
    assert.equal(repeatedErrors()[0]!.count, 50)
    assert.equal(fired, 1) // the listener runs when the threshold is crossed, not on every repeat
    for (let i = 0; i < 3; i++) soft('retrieval', 'llama too old')
    assert.deepEqual(repeatedErrors().map((r) => r.scope).sort(), ['memory', 'retrieval'])
    for (let i = 0; i < 5; i++) { recordError(new Error('x'), { source: 'test', scope: 'q', level: 'silent' }); recordError(new Error('y'), { source: 'test', scope: 'q', level: 'loud' }) }
    assert.equal(repeatedErrors().length, 2)
    assert.deepEqual(repeatedErrors(Date.now() + 25 * 3_600_000), []) // stopped for 24 h: gone
  } finally { off(); clearErrors() }
})

describe('errors', { concurrency: 1 }, () => {
const httpErr: PluginManifest = {
  id: 'httperr', name: 'H', icon: 'x', version: '1.0.0', description: 'h', hot: [], outbound: [], defaultEnabled: false, tools: [],
  routes: (app) => { app.get('/api/httperr', () => { throw new HttpError(400, 'bad key sk-abcdefghijklmnopqrstuvwxyz12 at /Users/alice/f') }) },
}
const boom: PluginManifest = {
  id: 'boom', name: 'Boom', icon: 'x', version: '1.0.0', description: 'boom', hot: [], outbound: [], defaultEnabled: false, tools: [],
  routes: (app) => { app.get('/api/boom', () => { throw new Error('route blew sk-abcdefghijklmnopqrstuvwxyz12') }) },
}

test('recordError hides home paths and secrets', () => {
  clearErrors()
  recordError(new Error('boom /Users/alice/proj sk-abcdefghijklmnopqrstuvwxyz12'), { source: 'x', scope: 'y' })
  const j = JSON.stringify(recentErrors())
  assert.ok(!j.includes('/Users/alice') && !j.includes('sk-abcdefgh'), j)
})

test('HttpError messages are redacted in the response', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [httpErr])
  try {
    const r = await createApp(ctx, 'tok').request('/api/httperr', { headers: { authorization: 'Bearer tok' } })
    const t = await r.text()
    assert.equal(r.status, 400)
    assert.ok(!t.includes('sk-abcdefgh') && !t.includes('/Users/alice'), t)
  } finally { cleanup() }
})

test('route errors are redacted into errors.jsonl and GET /api/errors; client errors are not', async () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [boom])
  try {
    const app = createApp(ctx, 'tok')
    assert.equal((await app.request('/api/errors')).status, 401)
    const blown = await app.request('/api/boom', { headers: { authorization: 'Bearer tok' } })
    assert.equal(blown.status, 500)
    const client = await app.request('/api/agents/nope', { method: 'DELETE', headers: { authorization: 'Bearer tok' } })
    assert.equal(client.status, 404)
    const res = await app.request('/api/errors', { headers: { authorization: 'Bearer tok' } })
    assert.equal(res.status, 200)
    const body = await res.json() as { errors: { msg: string; source: string; scope: string }[] }
    assert.equal(body.errors.some((e) => e.source === 'http' && e.msg.includes('route blew')), true)
    assert.equal(JSON.stringify(body).includes('sk-abcdefghijklmnopqrstuvwxyz12'), false)
    assert.match(JSON.stringify(body), /\[secret hidden\]/)
    assert.equal(body.errors.some((e) => e.msg.includes('No such agent')), false)
    const file = fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8')
    assert.match(file, /route blew/)
    assert.equal(file.includes('sk-abcdefghijklmnopqrstuvwxyz12'), false)
  } finally { cleanup() }
})

test('process handlers record uncaughtException and unhandledRejection', () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const off = installProcessHandlers()
    try {
      assert.ok(process.listeners('uncaughtException').includes(onUncaughtException))
      assert.ok(process.listeners('unhandledRejection').includes(onUnhandledRejection))
      onUnhandledRejection(new Error('rejection-boom'))
      const hit = recentErrors().find((e) => e.msg === 'rejection-boom')
      assert.equal(hit?.source, 'unhandledRejection')
      assert.equal(hit?.scope, 'process')
      assert.match(fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8'), /rejection-boom/)
    } finally { off() }
  } finally { cleanup() }
})

test('ErrorReporter is a no-op until one is set', () => {
  clearErrors()
  const seen: string[] = []
  recordError(new Error('before'), { source: 'test', scope: 'test' })
  setErrorReporter({ report(err) { seen.push(err instanceof Error ? err.message : String(err)) } })
  try {
    recordError(new Error('piped'), { source: 'test', scope: 'test' })
    assert.deepEqual(seen, ['piped'])
  } finally { setErrorReporter(null) }
  recordError(new Error('after'), { source: 'test', scope: 'test' })
  assert.deepEqual(seen, ['piped'])
})

test('a failed container exec is recorded with the bot id', async () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const docker: DockerFn = async (args) => {
    if (args[0] === 'exec') throw new Error('docker exploded')
    if (args[0] === 'inspect') return { stdout: '', stderr: 'No such object', combined: '', code: 1 }
    return { stdout: '', stderr: '', combined: '', code: 0 }
  }
  try {
    const box = createDockerBox('img', { lazyStart: true, docker })
    await assert.rejects(() => box.exec('bot-9', 'echo hi'), /docker exploded/)
    const hit = recentErrors().find((e) => e.botId === 'bot-9')
    assert.equal(hit?.source, 'exec')
    assert.match(fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8'), /bot-9/)
  } finally { cleanup() }
})

test('initErrors seeds recent from the tail of errors.jsonl, newest first, skipping bad lines', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errs-'))
  try {
    fs.mkdirSync(path.join(dir, 'logs'))
    const rec = (n: number) => JSON.stringify({ ts: `t${n}`, source: 'main', scope: 'client', msg: `m${n}`, fields: { stack: `s${n}` } })
    const lines = Array.from({ length: 120 }, (_, i) => rec(i))
    lines.splice(50, 0, '{not json', '{"x":1}')
    lines.push(JSON.stringify({ ts: 'tk', source: 'main', scope: 'client', msg: 'boom sk-abcdefghijklmnopqrstuvwxyz12', fields: { stack: 'at x Bearer abcdefghijklmnopqrstuvwxyz1234' } }))
    fs.writeFileSync(path.join(dir, 'logs', 'errors.jsonl'), `${lines.join('\n')}\n`)
    clearErrors()
    initErrors(dir)
    const got = recentErrors()
    assert.equal(got.length, 100)
    assert.equal(got[0].msg, 'boom [secret hidden]')
    assert.equal(got[0].stack, 'at x Bearer [secret hidden]')
    assert.equal(got[1].msg, 'm119')
    assert.equal(got[1].stack, 's119')
    assert.equal(got[99].msg, 'm21')
    initErrors(':memory:')
  } finally { clearErrors(); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('POST /api/errors records allowed sources, truncates, redacts, rejects others', async () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const post = (b: unknown, auth = true) => app.request('/api/errors', { method: 'POST', headers: { ...(auth ? { authorization: 'Bearer tok' } : {}), 'content-type': 'application/json' }, body: JSON.stringify(b) })
    assert.equal((await post({ source: 'renderer', msg: 'x' }, false)).status, 401)
    assert.equal((await post({ source: 'evil', msg: 'x' })).status, 400)
    const ok = await post({ source: 'renderer', msg: `${'a'.repeat(3000)} sk-abcdefghijklmnopqrstuvwxyz12`, stack: 'b'.repeat(9000) })
    assert.equal(ok.status, 200)
    const hit = recentErrors()[0]
    assert.equal(hit.source, 'renderer')
    assert.equal(hit.scope, 'client')
    assert.equal(hit.msg.length <= 2000, true)
    assert.equal(hit.stack?.length, 8000)
    assert.match(fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8'), /"source":"renderer"/)
  } finally { cleanup() }
})

test('wakeRuns: true unless the Bot is a bot whose client says it would refuse; tolerates partial ctx', () => {
  const claude = Object.assign(new FakeClaude([]), { runsUnattended: (m: string, s: string) => !(m.startsWith('claude-cli:') && s !== 'user') })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const id = ctx.agents.ensureMain().id
    ctx.agents.update(id, { model: 'openai:gpt-6.1-sol' }) // the default model is a plan model now, which this client refuses
    assert.equal(wakeRuns(ctx, id), true)
    ctx.agents.update(id, { model: 'claude-cli:claude-sonnet-5-5' })
    assert.equal(wakeRuns(ctx, id), false)
    assert.equal(wakeRuns(ctx, id, 'user'), true)
    assert.equal(wakeRuns(ctx, 'nobody'), true)
    assert.equal(wakeRuns({} as never, id), true)
    assert.equal(wakeRuns({ agents: { get: () => ({ kind: 'bot' }) }, settings: { modelFor: () => 'x' } } as never, id), true, 'no client')
  } finally { cleanup() }
})

test('postInstead: a notice in the current session, unread dot, audit, and an optional note for the Bot', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    postInstead(ctx, a.id, 'Report here', 'see chat')
    const e = ctx.tx.page(a.id, undefined, 10, a.currentSessionId).find((x) => x.body.kind === 'notice')
    assert.equal((e!.body as { text: string }).text, 'Report here')
    assert.equal(ctx.agents.get(a.id)!.markedUnread, true)
    assert.deepEqual(ctx.suggestions.pendingNotices(a.id), ['see chat'])
    postInstead(ctx, a.id, 'again')
    assert.equal(ctx.suggestions.pendingNotices(a.id).length, 1)
  } finally { cleanup() }
})
})
