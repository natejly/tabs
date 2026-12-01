import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttachmentRef } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { png } from '../../uploads/fixtures/make-fixtures.js'
import { claim } from './attach.js'

// The iPhone builds this body by hand (ios/BoathouseKit AttachmentUpload.swift; its AttachmentUploadTests pin the same bytes).
// If the route's fields or reply change, this fails here rather than on a phone.
const iosBody = (boundary: string, agentId: string, name: string, mime: string, bytes: Buffer) => Buffer.concat([
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="agentId"\r\n\r\n${agentId}\r\n`),
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`),
  bytes,
  Buffer.from(`\r\n--${boundary}--\r\n`),
])
const post = (app: ReturnType<typeof createApp>, body: Buffer, boundary: string) => app.request('/api/attachments', {
  method: 'POST',
  headers: { authorization: 'Bearer tok', 'x-boathouse-client': 'ios', 'content-type': `multipart/form-data; boundary=${boundary}` },
  body: new Uint8Array(body),
})

test('iOS multipart upload: text and image become attachments the send path accepts', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const a = ctx.agents.ensureMain().id
    const b = 'boathouse-6F1C2A'
    const r1 = await post(app, iosBody(b, a, 'Résumé _draft_.txt', 'text/plain', Buffer.from('hello world')), b)
    assert.equal(r1.status, 200)
    const t = (await r1.json()) as AttachmentRef
    assert.equal(t.name, 'Résumé _draft_.txt'); assert.equal(t.kind, 'text'); assert.equal(t.size, 11); assert.ok(t.id)
    const r2 = await post(app, iosBody(b, a, 'photo.png', 'image/png', png()), b)
    assert.equal(r2.status, 200)
    assert.equal(((await r2.json()) as AttachmentRef).kind, 'image')
    // What sendPrompt's `attachments: [id]` runs (without starting a turn that would outlive the test).
    assert.deepEqual(claim(ctx, a, [t.id], 's').map((x) => x.id), [t.id])
  } finally { cleanup() }
})

test('iOS multipart upload: a refusal is JSON {error} the app can show', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const b = 'boathouse-X'
    const r = await post(app, iosBody(b, 'no-such-bot', 'x.txt', 'text/plain', Buffer.from('x')), b)
    assert.equal(r.status, 404)
    assert.equal(typeof ((await r.json()) as { error?: unknown }).error, 'string')
  } finally { cleanup() }
})
