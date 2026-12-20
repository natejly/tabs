import assert from 'node:assert/strict'
import { test } from 'node:test'
import { secretRefText } from '@boathouse/protocol'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { net, storeClient, tokenRequest } from '../google/client.js'
import { codeMcpRefsCold, warmCodeMcpRefs, wireOf, store } from '../code-mcp/model.js'
import { deps } from '../vault/secure.js'
import { addProvider, removeProvider } from './providers.js'

const VALUE = 'GOCSPX-from-the-fake-op-1234'

test('Google client secret reference: stored as the reference, read from the provider only when Google is asked, gone with its provider', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  const orig = deps.op, realFetch = net.fetch
  let reads = 0
  deps.op = async () => { reads++; return VALUE }
  const sent: string[] = []
  net.fetch = async (_u, init) => { sent.push(String(init?.body)); return new Response('{"access_token":"a","expires_in":3600}', { status: 200 }) }
  try {
    addProvider(ctx, { name: 'me', mode: 'desktop' })
    const ref = secretRefText('me', 'op://v/google/secret')
    storeClient(ctx, 'x.apps.googleusercontent.com', ref)
    assert.equal(reads, 0) // saving reads nothing
    await tokenRequest(ctx, { grant_type: 'refresh_token', refresh_token: 'r' })
    assert.equal(reads, 1)
    assert.ok(sent[0]!.includes(`client_secret=${VALUE}`)) // the resolved value goes to Google only
    const row = JSON.stringify(ctx.store('google_client').list()) // what is on disk
    assert.ok(!row.includes(VALUE))
    removeProvider(ctx, [...(ctx.store('secret_providers').list() as { id: string }[])][0]!.id)
    assert.equal(ctx.store('google_client').list().length, 0) // the field went with its provider
  } finally { deps.op = orig; net.fetch = realFetch; cleanup() }
})

test('shared coding MCP variables: a reference is read before the session starts, held in memory only, and an unreadable one leaves the server out', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  const orig = deps.op
  deps.op = async (ref) => { if (ref.includes('missing')) throw new Error('no such item'); return VALUE }
  try {
    addProvider(ctx, { name: 'me', mode: 'desktop' })
    ctx.settings.put({ plugins: { 'code-mcp': { share: true } } } as never, 'owner')
    const rec = { id: 'cm-a', name: 'a', type: 'stdio', command: 'x', args: [], env: { K: { value: secretRefText('me', 'op://v/i/f') }, M: { value: secretRefText('me', 'op://v/missing/f') } }, enabled: true, projects: [] } as never
    store(ctx).put(rec)
    assert.equal(codeMcpRefsCold(ctx), true)
    assert.match(wireOf(ctx, rec, () => undefined).why ?? '', /could not read the secret reference/) // not read yet: left out, never started with a blank
    await warmCodeMcpRefs(ctx)
    assert.equal(codeMcpRefsCold(ctx), false)
    const w = wireOf(ctx, { ...(rec as object), env: { K: { value: secretRefText('me', 'op://v/i/f') } } } as never, () => undefined)
    assert.deepEqual((w.wire as { env: Record<string, string> }).env, { K: VALUE })
    assert.match(wireOf(ctx, rec, () => undefined).why ?? '', /M/) // the unreadable one names its variable
    assert.ok(!JSON.stringify(ctx.store('code_mcp_servers').list()).includes(VALUE))
  } finally { deps.op = orig; cleanup() }
})
