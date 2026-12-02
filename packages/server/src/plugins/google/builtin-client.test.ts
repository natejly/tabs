import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { BLOB, builtin, builtinClient, decryptClient, encryptClient } from './builtin-client.js'
import { createApp } from '../../http.js'
import { creds, removeClient, storeClient } from './client.js'

const realGet = builtin.get
const ID = 'test-123.apps.googleusercontent.com', SECRET = 'GOCSPX-test-secret-value'

test('blob round-trips; tampering or placeholder yields undefined', () => {
  const b = encryptClient(ID, SECRET)
  assert.ok(!JSON.stringify(b).includes(SECRET))
  assert.deepEqual(decryptClient(b), { id: ID, secret: SECRET })
  assert.equal(decryptClient({ ...b, clientId: 'other.apps.googleusercontent.com' }), undefined)
  assert.equal(decryptClient({ ...b, data: Buffer.from('x').toString('base64') }), undefined)
  assert.equal(decryptClient({ v: 1, clientId: '', iv: '', tag: '', data: '' }), undefined)
  assert.deepEqual(builtinClient(), decryptClient(BLOB)) // same client whether embedded or the placeholder (undefined)
})

test('creds: settings > env > builtin; client info never carries the secret', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = { id: process.env.GOOGLE_CLIENT_ID, s: process.env.GOOGLE_CLIENT_SECRET }
  try {
    delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET
    assert.equal(creds(ctx)?.source, builtinClient() ? 'builtin' : undefined)
    builtin.get = () => ({ id: 'built-1.apps.googleusercontent.com', secret: 'built-secret-1234' })
    assert.equal(creds(ctx)?.source, 'builtin')
    const app = createApp(ctx, 'tok')
    const info = await (await app.request('/api/apps/google/client', { headers: { authorization: 'Bearer tok' } })).text()
    assert.deepEqual(JSON.parse(info), { configured: true, source: 'builtin', clientId: 'built-1.apps.googleusercontent.com' })
    assert.ok(!info.includes('built-secret-1234'))
    process.env.GOOGLE_CLIENT_ID = 'env-1.apps.googleusercontent.com'; process.env.GOOGLE_CLIENT_SECRET = 'env-secret-1234'
    assert.equal(creds(ctx)?.source, 'env')
    storeClient(ctx, 'set-1.apps.googleusercontent.com', 'settings-secret-1234')
    const c = creds(ctx)!
    assert.equal(c.source, 'settings'); assert.equal(c.id, 'set-1.apps.googleusercontent.com')
    removeClient(ctx)
    assert.equal(creds(ctx)?.source, 'env')
  } finally {
    builtin.get = realGet
    if (saved.id === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = saved.id
    if (saved.s === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = saved.s
    cleanup()
  }
})
