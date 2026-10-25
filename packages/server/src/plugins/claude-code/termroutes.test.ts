import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { termRegister } from './term.js'
import { termRoutes } from './termroutes.js'

function appAs(kind: string | undefined) {
  const ctx = {} as Ctx
  const sent: string[] = []
  const sizes: string[] = []
  termRegister(ctx, { id: 't1', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true, write: (d) => sent.push(d), resize: (c, r) => sizes.push(`${c}x${r}`) })
  const app = new Hono()
  app.use('*', async (c, next) => { if (kind) (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
  termRoutes(app, ctx)
  return { app, sent, sizes }
}
const post = (app: Hono, path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('a paired phone can type into and resize a live coding terminal, like the desktop owner', async () => {
  for (const kind of ['owner', 'device']) {
    const { app, sent, sizes } = appAs(kind)
    assert.equal((await post(app, '/api/coding/terminals/t1/input', { data: '\x1b[Z' })).status, 200)
    assert.equal((await post(app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 200)
    assert.deepEqual(sent, ['\x1b[Z'])
    assert.deepEqual(sizes, ['44x30'])
  }
})

test('anyone else is refused keystrokes and resize', async () => {
  for (const kind of [undefined, 'webhook', 'guest']) {
    const { app, sent, sizes } = appAs(kind)
    assert.equal((await post(app, '/api/coding/terminals/t1/input', { data: 'hi' })).status, 403)
    assert.equal((await post(app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 403)
    assert.deepEqual(sent, [])
    assert.deepEqual(sizes, [])
  }
})

test('the list says which terminals take input', async () => {
  const { app } = appAs('device')
  const list = await (await app.request('/api/coding/terminals?agentId=a1')).json() as { id: string; interactive: boolean; live: boolean }[]
  assert.deepEqual(list.map((t) => [t.id, t.interactive, t.live]), [['t1', true, true]])
})
