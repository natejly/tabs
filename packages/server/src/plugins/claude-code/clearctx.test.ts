import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLEARED_TITLE, clearRec } from './clearctx.js'
import { newRec } from './fakesdk.js'
import { claudeArgs, continuesFolder } from './interactive.js'
import type { Rec } from './store.js'

const rec = (): Rec => newRec('a1', '/tmp/x', { id: 's1', title: 'Fix login redirect', sdkSessionId: 'abcdef12-3456', resumeAt: 'u1', rewindPts: [{ turn: 1, seq: 2 }], contractSent: true, prompt: 'Fix login', startedAt: 5, branch: 'b', madeWt: '/tmp/x', machineId: 'm1' })

test('clear drops the resume state, keeps identity, and renames to the default title', () => {
  const s = rec()
  clearRec(s, '')
  assert.equal(s.sdkSessionId, undefined); assert.equal(s.resumeAt, undefined); assert.equal(s.rewindPts, undefined); assert.equal(s.contractSent, undefined)
  assert.equal(s.title, CLEARED_TITLE); assert.equal(s.prompt, '')
  assert.deepEqual([s.id, s.cwd, s.branch, s.madeWt, s.machineId, s.startedAt], ['s1', '/tmp/x', 'b', '/tmp/x', 'm1', 5])
})

test('clear with words titles from them and makes them the brief', () => {
  const s = rec()
  clearRec(s, 'add a CSV export\nplease')
  assert.equal(s.title, 'add a CSV export'); assert.equal(s.prompt, 'add a CSV export\nplease')
})

test('a cleared interactive session spawns without --resume or --continue', () => {
  const s = rec()
  const argv = (x: Rec) => claudeArgs({ prompt: 'hi', mode: 'ask' as never, cont: continuesFolder(x), resume: x.sdkSessionId })
  assert.ok(argv(s).includes('--resume'))
  assert.ok(argv({ ...s, sdkSessionId: undefined }).includes('--continue'), 'an ordinary restart without an id continues the folder')
  clearRec(s, '')
  const a = argv(s)
  assert.ok(!a.includes('--resume') && !a.includes('--continue'))
})

test('POST /clear keeps the session, renames it, notes it, and refuses non-owners', async () => {
  const { Hono } = await import('hono')
  const { FakeClaude, makeCtx } = await import('../../testutil.js')
  const { clearRoutes } = await import('./clearctx.js')
  const { save } = await import('./runner.js')
  const { events, sessions } = await import('./store.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = newRec(ctx.agents.ensureMain().id, '/tmp/x', { id: 's1', state: 'idle', sdkSessionId: 'abcdef12-3456', title: 'Fix login' })
    save(ctx, s, true)
    const app = new Hono()
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: c.req.header('x-kind') ?? 'owner' }); await next() })
    clearRoutes(app, ctx)
    const post = (kind: string) => app.request('/api/claude-code/sessions/s1/clear', { method: 'POST', headers: { 'content-type': 'application/json', 'x-kind': kind }, body: '{}' })
    assert.equal((await post('phone')).status, 403)
    assert.equal(sessions(ctx).get('s1')!.sdkSessionId, 'abcdef12-3456')
    const r = await post('owner')
    assert.equal(r.status, 200)
    const now = sessions(ctx).get('s1')!
    assert.deepEqual([now.id, now.sdkSessionId, now.title, now.cleared], ['s1', undefined, CLEARED_TITLE, true])
    assert.ok(events(ctx, 's1').some((e) => e.kind === 'note' && /Context cleared/.test(e.text)))
  } finally { cleanup() }
})
