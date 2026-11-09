import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import type { CodeMergeJob, Task } from '@boathouse/protocol'
import { clearErrors, countEvent, errorStats, eventCount, initErrors, recentErrors, recordError } from '../../errors.js'
import { createApp } from '../../http.js'
import { runHeartbeat } from '../../heartbeat.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { clock, configs, net, push, resetPushLimits } from '../notify/push.js'
import { seal } from '../../secrets.js'
import { accounts, net as gnet, sealRefresh } from '../google/client.js'
import { holdSend, outbox as gOutbox } from '../google/outbox.js'
import { outbox as iOutbox, sweep as iSweep } from '../imessage/outbox.js'
import { digestItem } from './digest.js'
import { findStuck, healthSummary, STUCK_MERGE_MS, STUCK_TASK_MS } from './summary.js'

const H = { authorization: 'Bearer tok' }
const FAKE_KEY = 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE1234'
const FAKE_OPENAI = 'sk-proj-FAKEFAKEFAKEFAKEFAKEFAKE5678'
const BEARER = 'Bearer abcdefghijklmnopqrstuvwxyz1234567890'
beforeEach(() => clearErrors())

describe('levels and surfaces', { concurrency: 1 }, () => {
  test('defaults derive from source/scope; explicit values win', () => {
    recordError('a', { source: 'uncaughtException', scope: 'process' })
    recordError('b', { source: 'notify', scope: 'push' })
    recordError('c', { source: 'loop', scope: 'turn' })
    recordError('d', { source: 'whatever' })
    recordError('e', { source: 'renderer', scope: 'client' })
    recordError('f', { source: 'x', scope: 'wake', level: 'silent', surface: 'job' })
    const by = (m: string) => recentErrors().find((r) => r.msg === m)!
    assert.deepEqual([by('a').level, by('a').surface], ['loud', 'process'])
    assert.deepEqual([by('b').level, by('b').surface], ['soft', 'push'])
    assert.deepEqual([by('c').level, by('c').surface], ['loud', 'loop'])
    assert.deepEqual([by('d').level, by('d').surface], ['soft', 'server'])
    assert.deepEqual([by('e').level, by('e').surface], ['loud', 'renderer'])
    assert.deepEqual([by('f').level, by('f').surface], ['silent', 'job'])
  })

  test('level and surface persist to errors.jsonl and come back at seeding; old lines get defaults', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errs-'))
    try {
      initErrors(dir)
      recordError('new', { source: 'x', scope: 'y', level: 'loud', surface: 'send' })
      const f = path.join(dir, 'logs', 'errors.jsonl')
      assert.match(fs.readFileSync(f, 'utf8'), /"level":"loud","surface":"send"/)
      fs.appendFileSync(f, `${JSON.stringify({ ts: new Date().toISOString(), source: 'notify', scope: 'push', msg: 'old line' })}\n`)
      clearErrors()
      initErrors(dir)
      const r = recentErrors()
      assert.deepEqual([r[0]!.msg, r[0]!.level, r[0]!.surface], ['old line', 'soft', 'push'])
      assert.deepEqual([r[1]!.msg, r[1]!.level, r[1]!.surface], ['new', 'loud', 'send'])
      assert.equal(errorStats().total, 2)
    } finally { initErrors(''); clearErrors(); fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('secrets, bearer tokens and home paths never reach memory, jsonl or the summary response', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      recordError(new Error(`bad ${FAKE_KEY} ${FAKE_OPENAI} ${BEARER} at /Users/alice/proj/x.ts`), { source: 'x', scope: 'y', fields: { stack: `at /Users/alice/proj ${FAKE_KEY}` } })
      const res = await createApp(ctx, 'tok').request('/api/health/summary', { headers: H })
      const all = [JSON.stringify(recentErrors()), fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8'), await res.text()].join('\n')
      for (const bad of ['FAKEFAKEFAKE', 'abcdefghijklmnopqrstuvwxyz1234567890', '/Users/alice']) assert.ok(!all.includes(bad), bad)
      assert.match(all, /~/)
    } finally { cleanup() }
  })
})

describe('summary', { concurrency: 1 }, () => {
  test('24h window, by surface and level, crash/wake/send/push counts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errs-'))
    try {
      const old = new Date(Date.now() - 30 * 3_600_000).toISOString()
      fs.mkdirSync(path.join(dir, 'logs'))
      fs.writeFileSync(path.join(dir, 'logs', 'errors.jsonl'), `${JSON.stringify({ ts: old, source: 'uncaughtException', scope: 'process', msg: 'ancient crash' })}\n`)
      initErrors(dir)
      recordError('a', { source: 'uncaughtException', scope: 'process' })
      recordError('b', { source: 'renderer', scope: 'client' })
      recordError('c', { source: 'server-exit', scope: 'client' })
      recordError('d', { source: 'wake', scope: 'wake' })
      recordError('e', { source: 'google', scope: 'send' })
      recordError('f', { source: 'notify', scope: 'push' })
      const s = errorStats()
      assert.equal(s.total, 6) // the 30 h old crash is outside the window
      assert.equal(s.crashes, 3)
      assert.deepEqual([s.bySurface.wake, s.bySurface.send, s.bySurface.push, s.bySurface.process], [1, 1, 1, 2])
      assert.deepEqual([s.byLevel.loud, s.byLevel.soft], [5, 1])
    } finally { initErrors(''); clearErrors(); fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('findStuck flags old running tasks and merge jobs only', () => {
    const now = 100 * 3_600_000
    const task = (id: string, status: string, age: number) => ({ id, status, title: id, startedAt: now - age }) as Task
    const job = (id: string, state: string, age: number) => ({ id, state, mode: 'merge', branch: 'b', createdAt: now - age }) as CodeMergeJob
    const out = findStuck(now, [task('old', 'running', STUCK_TASK_MS + 1), task('fresh', 'running', 1000), task('done', 'completed', STUCK_TASK_MS * 2)], [job('j1', 'running', STUCK_MERGE_MS + 1), job('j2', 'queued', STUCK_MERGE_MS * 3), job('j3', 'running', 5)])
    assert.deepEqual(out.map((x) => x.id), ['old', 'j1'])
  })

  test('GET /api/health/summary needs auth, lists errors newest first; POST /api/health/events counts reconnects', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const app = createApp(ctx, 'tok')
      assert.equal((await app.request('/api/health/summary')).status, 401)
      recordError('first', { source: 'a' })
      recordError('second', { source: 'a', level: 'loud', surface: 'wake' })
      const post = (type: string) => app.request('/api/health/events', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ type }) })
      assert.equal((await post('reconnect')).status, 200)
      assert.ok((await post('nope')).status >= 400)
      const s = await (await app.request('/api/health/summary', { headers: H })).json() as { recent: { msg: string }[]; reconnects: number; failedWakes: number; stuckJobs: unknown[] }
      assert.deepEqual(s.recent.map((r) => r.msg), ['second', 'first'])
      assert.equal(s.reconnects, 1)
      assert.equal(s.failedWakes, 1)
      assert.deepEqual(s.stuckJobs, [])
    } finally { cleanup() }
  })

  test('countEvent counts', () => {
    const before = eventCount('reconnect')
    countEvent('reconnect')
    assert.equal(eventCount('reconnect'), before + 1)
  })
})

describe('google reconnect', { concurrency: 1 }, () => {
  test('the summary lists accounts that need signing in again', () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const mk = (id: string, o = {}) => ({ id, email: `${id}@x.co`, color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, ...o })
      accounts(ctx).put(mk('ok'))
      accounts(ctx).put(mk('bad', { invalid: true }))
      assert.deepEqual(healthSummary(ctx).googleInvalid, ['bad@x.co'])
    } finally { cleanup() }
  })
})

describe('digest', { concurrency: 1 }, () => {
  const stats = { bySurface: { send: 3, push: 2 }, byLevel: { loud: 3, soft: 2, silent: 9 } }
  const on = { enabled: true, threshold: 5 }
  test('off by default, below threshold nothing, at threshold one item with a stable per-day id', () => {
    assert.equal(digestItem(stats, { enabled: false, threshold: 1 }, 'a'), null)
    assert.equal(digestItem(stats, { enabled: true, threshold: 6 }, 'a'), null) // silent does not count
    const a = digestItem(stats, on, 'a', new Date('2026-10-30T08:00:00Z'))!
    assert.match(a.summary, /3 sends, 2 phone pushes/)
    assert.equal(a.href, 'settings:advanced/logs')
    assert.equal(digestItem(stats, on, 'a', new Date('2026-10-30T20:00:00Z'))!.id, a.id)
    assert.notEqual(digestItem(stats, on, 'a', new Date('2026-10-31T08:00:00Z'))!.id, a.id)
  })
  test('settings default is off and the threshold validates', () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      assert.deepEqual(ctx.settings.get().healthDigest, { enabled: false, threshold: 5 })
      assert.deepEqual(ctx.settings.put({ healthDigest: { enabled: true } }).healthDigest, { enabled: true, threshold: 5 })
      assert.throws(() => ctx.settings.put({ healthDigest: { threshold: 0 } }))
    } finally { cleanup() }
  })
})

describe('wired failure paths', { concurrency: 1 }, () => {
  test('a failed push is recorded as soft/push', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    const real = net.fetch
    try {
      resetPushLimits()
      configs(ctx).put({ id: 'main', provider: 'ntfy', topicSealed: seal(ctx.cfg.dataRoot, 'topic_12345'), server: 'https://ntfy.example' })
      net.fetch = async () => new Response('no', { status: 500 })
      assert.equal(await push(ctx, 'bot', { message: 'x' }), 'failed')
      const r = recentErrors()[0]!
      assert.deepEqual([r.level, r.surface], ['soft', 'push'])
    } finally { net.fetch = real; clock.now = () => Date.now(); cleanup() }
  })

  test('an iMessage send found mid-send at boot is recorded as a failed send', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      iOutbox(ctx).put({ id: 'i1', agentId: 'bot', tAgentId: 'bot', entryId: 'none', to: '+15550001', text: 'hi', createdAt: Date.now(), dueAt: Date.now(), status: 'sending' })
      await iSweep(ctx)
      const r = recentErrors().find((x) => x.surface === 'send')
      assert.ok(r && r.level === 'loud' && /Interrupted/.test(r.msg))
    } finally { cleanup() }
  })

  test('a failed immediate Gmail send is recorded as a failed send', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    const real = gnet.fetch
    try {
      process.env.GOOGLE_CLIENT_ID = 'cid'
      process.env.GOOGLE_CLIENT_SECRET = 'cs'
      accounts(ctx).put({ id: 'main', email: 'me@x.com', color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, holdSeconds: 0 })
      gnet.fetch = async (input) => new URL(String(input)).host === 'oauth2.googleapis.com' ? new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 }), { headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 500 })
      const agent = ctx.agents.ensureMain()
      await assert.rejects(() => holdSend({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId } } as never, accounts(ctx).get('main')!, { to: ['a@x.com'], subject: 'Hi', body: 'x' }))
      assert.equal(gOutbox(ctx).list()[0]!.status, 'failed')
      assert.ok(recentErrors().some((x) => x.surface === 'send' && x.level === 'loud' && x.source === 'google'))
    } finally { gnet.fetch = real; cleanup() }
  })

  test('a long-overdue iMessage (stale, "Not sent") is recorded as a failed send', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const t = Date.now() - 3_600_000
      iOutbox(ctx).put({ id: 'i2', agentId: 'bot', tAgentId: 'bot', entryId: 'none', to: '+15550001', text: 'hi', createdAt: t, dueAt: t, status: 'held' })
      await iSweep(ctx)
      assert.equal(iOutbox(ctx).get('i2')!.status, 'stale')
      assert.ok(recentErrors().some((x) => x.surface === 'send' && x.level === 'loud' && /Not sent/.test(x.msg)))
    } finally { cleanup() }
  })

  test('a failed heartbeat is recorded as a soft wake failure; the spend-limit stop is not', async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const agent = ctx.agents.ensureMain()
      const loop = (msg: string) => ({ runConversation: async () => { throw new Error(msg) } }) as never
      await runHeartbeat(ctx, loop('Daily spend limit reached'), agent, new AbortController().signal, 'test')
      assert.equal(recentErrors().length, 0)
      await runHeartbeat(ctx, loop('provider down'), agent, new AbortController().signal, 'test')
      const r = recentErrors()[0]!
      assert.deepEqual([r.level, r.surface, r.botId, r.msg], ['soft', 'wake', agent.id, 'provider down'])
    } finally { cleanup() }
  })
})
