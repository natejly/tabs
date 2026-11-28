import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { files } from '../files/tools.js'

test('capture: auth, text and file captures, validation, rotate and revoke', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const owner = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, owner).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const oh = { authorization: `Bearer ${owner}`, 'content-type': 'application/json' }
  const j = (b: unknown) => JSON.stringify(b)
  const post = (token: string | undefined, body: unknown) => fetch(base + '/capture', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: typeof body === 'string' ? body : j(body) })
  try {
    // no token minted yet: nothing gets in, not even the owner token
    assert.deepEqual([(await post(undefined, {})).status, (await post('x', {})).status, (await post(owner, {})).status], [401, 401, 401])
    assert.equal((await (await fetch(base + '/api/capture/status', { headers: oh })).json() as any).paired, false)

    const mint = async () => ((await (await fetch(base + '/api/capture/token', { method: 'POST', headers: oh })).json()) as { token: string }).token
    const t1 = await mint()
    assert.equal((await post('wrong', { kind: 'link', url: 'https://a.io' })).status, 401)
    assert.equal((await post(owner, { kind: 'link', url: 'https://a.io' })).status, 401) // owner token is not a capture token

    // page capture
    const r = await post(t1, { kind: 'page', url: 'https://example.com/a', title: 'Hello World', text: 'body text here', note: 'read later', source: 'chrome' })
    assert.equal(r.status, 201)
    const { fileId, path } = (await r.json()) as { fileId: string; path: string }
    assert.match(path, /^Captures\/hello-world-\d{4}-\d\d-\d\d\.md$/)
    const f = files(ctx).get(fileId)!
    assert.equal(f.source, 'capture:chrome') // untrusted marker
    assert.ok(f.text.includes('body text here') && f.text.includes('https://example.com/a') && f.text.includes('read later'))
    const item = ctx.inbox.list().find((i) => i.title === 'Captured: Hello World')!
    assert.ok(item.href!.startsWith(`chat/${f.agentId}`))
    assert.match(((await (await post(t1, { kind: 'page', title: 'Ünïcode page — test', text: 'x' })).json()) as any).path, /^Captures\/unicode-page-test-\d{4}-\d\d-\d\d\.md$/)
    // same title again gets a free path
    assert.notEqual(((await (await post(t1, { kind: 'page', title: 'Hello World', text: 'x' })).json()) as any).path, path)

    // link with only a url
    assert.equal((await post(t1, { kind: 'link', url: 'https://example.com/b' })).status, 201)

    // bad input
    for (const bad of [{ kind: 'nope', text: 'x' }, { kind: 'link', url: 'javascript:alert(1)' }, { kind: 'link', url: 'ftp://x.io' }, { kind: 'page' }, { kind: 'text', text: '   ' }, { kind: 'text', text: 'x', source: 'a b' }, { kind: 'file', text: 'x' }]) {
      assert.equal((await post(t1, bad)).status, 400, j(bad))
    }
    assert.equal((await post(t1, '{not json')).status, 400)
    assert.equal((await post(t1, { kind: 'text', text: 'x'.repeat(1024 * 1024 + 1) })).status, 400)
    assert.equal((await post(t1, { kind: 'text', text: 'x'.repeat(2 * 1024 * 1024 + 1) })).status, 413)

    // multipart file
    const fd = new FormData()
    fd.set('source', 'macos')
    fd.set('file', new Blob(['# doc\nhi'], { type: 'text/markdown' }), 'doc.md')
    const up = await fetch(base + '/capture', { method: 'POST', headers: { authorization: `Bearer ${t1}` }, body: fd })
    assert.equal(up.status, 201)
    const upj = (await up.json()) as { fileId: string; path: string }
    assert.equal(upj.path, 'Captures/doc.md')
    assert.equal(files(ctx).get(upj.fileId)!.source, 'capture:macos')
    assert.equal((await fetch(base + '/capture', { method: 'POST', headers: { authorization: `Bearer ${t1}` }, body: (() => { const e = new FormData(); e.set('kind', 'page'); return e })() })).status, 400) // no file

    // target Bot setting
    const other = ctx.agents.create({ name: 'Other', emoji: '🙂' })
    const put = (id: string) => fetch(base + '/api/capture/settings', { method: 'PUT', headers: oh, body: j({ targetAgentId: id }) })
    assert.equal((await put('nope')).status, 404)
    assert.equal((await put(other.id)).status, 200)
    const t = await (await post(t1, { kind: 'text', text: 'to other' })).json() as any
    assert.equal(files(ctx).get(t.fileId)!.agentId, other.id)

    // agentId: the panel's selected Bot wins; unknown ids fall back to the target, silently
    const third = ctx.agents.create({ name: 'Third', emoji: '🙂' })
    const pick = await (await post(t1, { kind: 'page', title: 'Picked', text: 'x', agentId: third.id })).json() as any
    assert.equal(files(ctx).get(pick.fileId)!.agentId, third.id)
    const miss = await post(t1, { kind: 'text', text: 'x', agentId: 'nope' })
    assert.equal(miss.status, 201)
    assert.equal(files(ctx).get(((await miss.json()) as any).fileId)!.agentId, other.id)

    // rotate revokes the old token
    const t2 = await mint()
    assert.equal((await post(t1, { kind: 'text', text: 'x' })).status, 401)
    assert.equal((await post(t2, { kind: 'text', text: 'x' })).status, 201)
    // revoke
    assert.equal((await fetch(base + '/api/capture/token', { method: 'DELETE', headers: oh })).status, 200)
    assert.equal((await post(t2, { kind: 'text', text: 'x' })).status, 401)
    const st = (await (await fetch(base + '/api/capture/status', { headers: oh })).json()) as any
    assert.deepEqual([st.paired, st.targetAgentId], [false, other.id])

    // token routes are owner-only: a capture token or no token cannot manage them
    const t3 = await mint()
    for (const [m, p] of [['GET', '/api/capture/status'], ['POST', '/api/capture/token'], ['DELETE', '/api/capture/token'], ['PUT', '/api/capture/settings']]) {
      assert.equal((await fetch(base + p, { method: m, headers: { authorization: `Bearer ${t3}`, 'content-type': 'application/json' }, body: m === 'PUT' ? j({ targetAgentId: other.id }) : undefined })).status, 401, `${m} ${p}`)
      assert.equal((await fetch(base + p, { method: m })).status, 401)
    }
    // the token never reaches the audit log
    assert.ok(!JSON.stringify(ctx.db.prepare('SELECT data FROM audit').all()).includes(t3))
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})
