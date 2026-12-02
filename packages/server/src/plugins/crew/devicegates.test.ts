import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
import { createCrew } from './store.js'

function setup() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const dev = mintTestDevice(ctx, 'd-ph', 'Phone', 'ios')!.deviceToken
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return r.status
  }
  return { ctx, cleanup, dev, call }
}

test('web and telegram devices cannot delete or merge a Bot, or delete a crew with its files; app devices and the owner can', async () => {
  const { ctx, cleanup, call } = setup()
  try {
    const tok = (id: string, platform: 'web' | 'telegram' | 'ios' | 'darwin') => mintTestDevice(ctx, id, id, platform)!.deviceToken
    const web = tok('d-web', 'web'), tg = tok('d-tg', 'telegram'), ios = tok('d-ios', 'ios'), mac = tok('d-mac', 'darwin')
    const a = ctx.agents.create({ name: 'A' }), b = ctx.agents.create({ name: 'B' }), c = ctx.agents.create({ name: 'C' }), d = ctx.agents.create({ name: 'D' })
    const crew = createCrew(ctx, { name: 'Crew', memberIds: [b.id, c.id] })
    for (const t of [web, tg]) {
      assert.equal(await call(t, 'DELETE', `/api/agents/${a.id}`), 403)
      assert.equal(await call(t, 'POST', `/api/agents/${a.id}/merge`, { into: b.id }), 403)
      assert.equal(await call(t, 'DELETE', `/api/crews/${crew.id}?files=delete`), 403)
    }
    assert.ok(ctx.agents.get(a.id))
    assert.equal(ctx.agents.get(a.id)!.archived, undefined)
    assert.equal(await call(web, 'GET', '/api/crews'), 200)
    assert.equal(await call(ios, 'POST', `/api/agents/${a.id}/merge`, { into: b.id }), 200)
    assert.equal(await call(mac, 'DELETE', `/api/agents/${c.id}`), 200)
    assert.equal(await call(ios, 'DELETE', `/api/crews/${crew.id}?files=delete`), 200)
    assert.equal(await call('tok', 'DELETE', `/api/agents/${d.id}`), 200)
    const crew2 = createCrew(ctx, { name: 'Crew2', memberIds: [b.id] })
    assert.equal(await call('tok', 'DELETE', `/api/crews/${crew2.id}?files=delete`), 200)
  } finally { cleanup() }
})
