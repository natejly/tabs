import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureCliToken, ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { rows, sha } from './index.js'
import { vouched } from './vouch.js'

const HERE = '100.64.0.1', THERE = '100.64.0.9', OTHER = '100.64.0.8'
const from = (addr: string) => ({ incoming: { socket: { remoteAddress: addr } } })

test('a nonce is for the app here alone, and good once, for the address it was made for', async (t) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const owner = ensureToken(root), app = createApp(ctx, owner), now = Date.now()
    rows(ctx).put({ id: 'm9', label: 'Air', platform: 'darwin', tokenHash: sha('paired'), createdAt: now, lastSeenAt: now, grant: 'owner' })
    rows(ctx).put({ id: 'm8', label: 'Mini', platform: 'darwin', tokenHash: sha('limited'), createdAt: now, lastSeenAt: now })
    const ask = (token: string, body: object = {}) => app.request('/api/devices/pair/vouch', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', host: 'localhost' }, body: JSON.stringify({ url: `http://${THERE}:4000`, machineId: 'home', ...body }) }, from('127.0.0.1'))
    const check = async (nonce: string, addr = THERE, headers: Record<string, string> = {}) => app.request('/pair/vouch', { method: 'POST', headers: { 'content-type': 'application/json', host: `${HERE}:4000`, ...headers }, body: JSON.stringify({ nonce }) }, from(addr))
    const nonce = async () => ((await (await ask(owner)).json()) as { nonce: string }).nonce

    assert.equal((await ask(owner)).status, 409) // the server does not know its own computer yet
    ctx.bridge.mintCredential('home', 'Desk', true)
    for (const token of [ensureCliToken(root), 'paired', 'limited', 'junk']) assert.notEqual((await ask(token)).status, 200, token) // the `tabs` command (a Bot's shell has it) and paired computers
    assert.equal((await ask(owner, { machineId: 'm9' })).status, 409) // never for another computer
    for (const url of ['http://192.168.1.4:4000', 'https://box.ts.net', 'http://localhost:4000']) assert.equal((await ask(owner, { url })).status, 400, url)

    const n = await nonce(), ok = await check(n)
    assert.deepEqual([ok.status, await ok.json()], [200, { machineId: 'home' }])
    assert.equal((await check(n)).status, 403) // once
    const m = await nonce()
    assert.equal((await check(m, OTHER)).status, 403) // another computer cannot use it to pass for this one
    assert.equal((await check(m)).status, 403) // and it is gone then
    assert.equal((await check('guess')).status, 403)
    for (const [addr, headers] of [['127.0.0.1', { host: 'localhost' }], ['192.168.1.9', {}], [THERE, { origin: 'https://evil.example' }], [THERE, { host: 'evil.example' }]] as const) assert.equal((await check(await nonce(), addr, headers as Record<string, string>)).status, 403)
    assert.equal((await check(await nonce(), THERE, { 'content-type': 'text/plain' })).status, 415)

    const late = await nonce()
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31_000 })
    assert.equal((await check(late, THERE)).status, 403)
  } finally { cleanup() }
})

test('asking back: only at the caller\'s address on the Tabs port, no redirects, a small answer, and the same computer', async () => {
  const seen: { url: string; init: RequestInit }[] = []
  const ask = (answer: () => Response | Promise<Response>) => vouched(THERE, 'n', 'm9', (async (url: string, init: RequestInit) => { seen.push({ url, init }); return answer() }) as unknown as typeof fetch)
  assert.equal(await ask(() => Response.json({ machineId: 'm9' })), 'yes')
  assert.deepEqual([seen[0]!.url, seen[0]!.init.redirect, seen[0]!.init.body], [`http://${THERE}:4000/pair/vouch`, 'error', '{"nonce":"n"}'])
  assert.equal(await ask(() => Response.json({ machineId: 'm8' })), 'no')
  assert.equal(await ask(() => Response.json({ machineId: 'm9' }, { status: 403 })), 'no')
  assert.equal(await ask(() => Response.json({ machineId: 'm9', pad: 'x'.repeat(2000) })), 'silent')
  assert.equal(await ask(() => new Response('<html>')), 'silent')
  assert.equal(await ask(() => { throw new TypeError('fetch failed') }), 'silent')
})
