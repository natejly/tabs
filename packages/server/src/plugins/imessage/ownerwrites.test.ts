// M7 (audit 1115): a paired device never raises autonomy: no "send without asking" for an iMessage recipient, no Google account perms or hold-time writes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { accounts, sealRefresh } from '../google/client.js'
import { recipients } from './recipients.js'
import type { PluginManifest } from '../types.js'

test('a device token cannot set withoutAsking, Google perms or holdSeconds; the owner can', async () => {
  const phone: PluginManifest = { id: 'fakephone', name: 'P', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_c, t) => (t === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined) }
  const m = makeCtx(new FakeClaude([]), undefined, [phone])
  try {
    const app = createApp(m.ctx, 'tok')
    const send = (tok: string, method: string, path: string, body: unknown) => app.request(path, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    recipients(m.ctx).put({ id: 'r1', handle: '+15550001111', label: 'Mom', withoutAsking: false } as never)
    accounts(m.ctx).put({ id: 'main', email: 'me@x.com', color: '#000', refresh: sealRefresh(m.ctx, 'r'), connectedAt: 1, holdSeconds: 30 } as never)

    assert.equal((await send('dev-token', 'PUT', '/api/apps/imessage/recipients/r1', { withoutAsking: true })).status, 403)
    assert.equal(recipients(m.ctx).get('r1')?.withoutAsking, false)
    assert.equal((await send('dev-token', 'PATCH', '/api/apps/google/accounts/main', { holdSeconds: 0 })).status, 403)
    assert.equal((await send('dev-token', 'PATCH', '/api/apps/google/accounts/main', { perms: { gmail: 'write' } })).status, 403)
    assert.equal(accounts(m.ctx).get('main')?.holdSeconds, 30)

    assert.equal((await send('dev-token', 'PUT', '/api/apps/imessage/recipients/r1', { label: 'Mother' })).status, 200) // a rename is not autonomy
    assert.equal((await send('tok', 'PUT', '/api/apps/imessage/recipients/r1', { withoutAsking: true })).status, 200)
    assert.equal(recipients(m.ctx).get('r1')?.withoutAsking, true)
    assert.equal((await send('tok', 'PATCH', '/api/apps/google/accounts/main', { holdSeconds: 0 })).status, 200)

    const bot = m.ctx.agents.create({ name: 'Bot' })
    const client = { clientId: 'x-1.apps.googleusercontent.com', clientSecret: 'secret-12345' }
    for (const [method, path, body] of [['PUT', '/api/apps/google/client', client], ['DELETE', '/api/apps/google/client', undefined], ['PUT', '/api/apps/google/accounts/main/bots', { bots: [bot.id] }], ['PUT', `/api/apps/google/bots/${bot.id}`, { allowed: ['main'], default: 'main' }]] as const) {
      assert.equal((await send('dev-token', method, path, body)).status, 403, `device ${method} ${path}`)
      assert.equal((await send('tok', method, path, body)).status, 200, `owner ${method} ${path}`)
    }
    assert.equal((await send('dev-token', 'GET', '/api/apps/google/bots/' + bot.id, undefined)).status, 200)
  } finally { m.cleanup() }
})
