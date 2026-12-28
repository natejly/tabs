import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureCliToken, ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { tailnetSeam } from './index.js'
import type { Caller } from './tailnetid.js'

// The other direction of a pairing: a computer paired with full control offers its own server, and only the app here may take the code.
test('pair back: who may offer, what address, when the owner is asked, and one hand-over', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const real = tailnetSeam.callerAt
  const own: Caller = { name: 'studio', names: ['nS', '100.64.0.7', 'studio.t1.ts.net'] }
  let caller: Caller = own
  tailnetSeam.callerAt = async (ip) => (typeof caller === 'object' && !caller.names.includes(ip) ? 'other' : caller)
  try {
    const owner = ensureToken(root), app = createApp(ctx, owner)
    const from = (addr: string) => ({ incoming: { socket: { remoteAddress: addr } } })
    const call = (method: string, path: string, token: string, body?: object, addr = '127.0.0.1') =>
      app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', host: addr === '127.0.0.1' ? 'localhost' : '100.64.0.1:4000' }, ...(body ? { body: JSON.stringify(body) } : {}) }, from(addr))
    const pair = async (grant: 'owner' | 'device', machineId: string, scope?: string) => {
      const { code } = (await (await call('POST', '/api/devices/pair/start', owner, { url: 'http://100.64.0.1:4000', grant, ...(scope ? { scope } : {}) })).json()) as { code: string }
      return ((await (await call('POST', '/pair/complete', '', { code, label: machineId, platform: 'linux', machineId })).json()) as { deviceToken: string }).deviceToken
    }
    const [full, limited, code] = [await pair('owner', 'm-full'), await pair('device', 'm-limited'), await pair('owner', 'm-code', 'code')]
    const offer = { url: 'http://100.64.0.7:4000', code: '12345678', name: 'Studio', machineId: 'm-full' }
    const waiting = async () => ((await (await call('GET', '/api/devices/pair/back/waiting', owner)).json()) as { waiting: number }).waiting

    // From another computer: a limited sign-in used at the address of `m-full` would be the owner's last word on that one.
    for (const t of [limited, code, owner, ensureCliToken(root)]) assert.equal((await call('POST', '/api/devices/pair/back', t, { ...offer, url: 'http://100.64.0.8:4000' }, '100.64.0.8')).status, 403)
    assert.equal(await waiting(), 0)
    assert.deepEqual(await (await call('GET', '/api/devices/pair/back', full, undefined, '100.64.0.7')).json(), { machineId: null }) // no app here yet

    // Only its own server: the address it calls from.
    for (const url of ['http://100.64.0.8:4000', 'http://127.0.0.1:4000', 'http://192.168.1.4:4000']) assert.equal((await call('POST', '/api/devices/pair/back', full, { ...offer, url }, '100.64.0.7')).status, 400, url)

    const ask = async (o: object = {}) => ((await (await call('POST', '/api/devices/pair/back', full, { ...offer, ...o }, '100.64.0.7')).json()) as { ask: boolean }).ask
    assert.equal(await ask(), false) // the switch is on until the owner turns it off
    assert.equal((await call('PUT', '/api/devices/pair/tailnet', owner, { on: false })).status, 200)
    assert.equal(await ask(), true) // then the owner is asked
    assert.equal((await call('PUT', '/api/devices/pair/tailnet', owner, { on: true })).status, 200)
    assert.equal(await ask({ url: 'https://studio.example.ts.net' }), true) // a name cannot be checked here
    for (const c of ['other', 'unknown'] as const) { caller = c; assert.equal(await ask(), true, c) }
    caller = own
    for (const refused of [['studio.t1.ts.net'], ['m-other']]) { // one the owner said no to is asked about, whatever name it is known by
      assert.equal((await call('PUT', '/api/devices/pair/tailnet', owner, { lists: { removed: [], refused: [refused], unsure: false } })).status, 200)
      assert.equal(await ask(), refused[0] !== 'm-other')
    }

    // The code goes to the app alone, once.
    for (const t of [full, limited, ensureCliToken(root)]) for (const [m, p] of [['GET', 'waiting'], ['POST', 'claim']] as const) assert.equal((await call(m, `/api/devices/pair/back/${p}`, t)).status, 403)
    assert.equal(await waiting(), 1) // one per computer, the newest
    assert.deepEqual(await (await call('POST', '/api/devices/pair/back/claim', owner)).json(), [{ id: 'm-full', ...offer, name: 'studio', ask: false }]) // with no question, by Tailscale's name for it
    assert.deepEqual(await (await call('POST', '/api/devices/pair/back/claim', owner)).json(), [])
    const log = JSON.stringify(ctx.audit.list?.({ limit: 200 }) ?? '')
    assert.ok(!log.includes(offer.code))
  } finally { tailnetSeam.callerAt = real; cleanup() }
})
