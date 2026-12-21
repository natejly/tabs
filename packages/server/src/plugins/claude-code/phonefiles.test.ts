import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { fixture } from './gitfix.js'
import { newRec, setup } from './fakesdk.js'
import { codeRoutes } from './routes.js'
import { save } from './runner.js'

// sec-5-06 / sec-9-04: file/range and file/raw follow "Let a paired phone review code" like GET file, diff and files.
test('a paired phone reads file text, slices and raw bytes only while "Let a paired phone review code" is on', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const fix = fixture()
  try {
    setup(ctx, fix.repo, { repos: [{ id: 'r1', label: 'Repo', path: fix.repo, base: 'origin/main' }] })
    const wt = path.join(fix.repo, '.claude', 'worktrees', 'ph')
    fix.g(fix.repo, 'worktree', 'add', '-q', '-b', 'ph', wt, 'origin/main')
    fs.writeFileSync(path.join(wt, 'a.ts'), 'export const a = 1\n')
    const rec = newRec(ctx.agents.ensureMain().id, wt, { id: 's-ph', state: 'idle', branch: 'ph', madeWt: wt, title: 'T' })
    save(ctx, rec, true)
    ctx.store<{ id: string; platform: string }>('devices').put({ id: 'ph1', platform: 'ios' })
    ctx.store<{ id: string; platform: string }>('devices').put({ id: 'mac2', platform: 'darwin' })
    const app = new Hono()
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: c.req.header('x-kind') ?? 'owner', deviceId: c.req.header('x-device') }); await next() })
    app.onError((e, c) => c.json({ error: String(e) }, ((e as { status?: number }).status ?? 500) as 404))
    codeRoutes(app, ctx)
    const get = async (who: string, route: string) => { const [k, d] = who.split(':'); return (await app.request(`/api/claude-code/sessions/${rec.id}/${route}?path=a.ts&offset=0`, { headers: { 'x-kind': k!, ...(d ? { 'x-device': d } : {}) } })).status }
    for (const route of ['file', 'file/range', 'file/raw']) {
      assert.notEqual(await get('owner', route), 403, `owner ${route}`) // raw answers 400 for a text file: only media is served
      assert.equal(await get('device:ph1', route), 403, `phone, switch off: ${route}`)
    }
    ctx.settings.put({ plugins: { 'claude-code': { phoneReview: true } } }, 'owner')
    for (const route of ['file', 'file/range', 'file/raw']) {
      assert.notEqual(await get('device:ph1', route), 403, `phone, switch on: ${route}`)
      assert.equal(await get('device:mac2', route), 403, `not a phone: ${route}`)
    }
  } finally { cleanup(); fix.cleanup() }
})
