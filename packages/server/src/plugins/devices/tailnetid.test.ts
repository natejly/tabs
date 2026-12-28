import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import devices, { tailnetSeam } from './index.js'
import { callerAt, type Caller } from './tailnetid.js'

const IP = '100.64.0.9'
const who = (node: object = {}, id = 7) => ({ Node: { User: 7, Tags: null, ...node }, UserProfile: { ID: id } })
const status = (peer: object = {}, self: object = {}) => ({ BackendState: 'Running', Self: { UserID: 7, TailscaleIPs: ['100.64.0.1'], ...self }, Peer: { k: { UserID: 7, OS: 'linux', TailscaleIPs: [IP], ...peer } } })
const ask = (w: object, s: object, ip = IP) => callerAt(ip, async (a) => JSON.stringify(a[0] === 'whois' ? w : s))

test('own computer: same account only', async () => {
  assert.equal(await ask(who(), status()), 'own')
  assert.equal(await ask(who({ User: 8 }), status()), 'other')
  assert.equal(await ask(who({}, 8), status()), 'other')
  assert.equal(await ask(who(), status({ UserID: 8 })), 'other')
  assert.equal(await ask(who({ Tags: ['tag:ci'] }), status()), 'other')
  assert.equal(await ask(who({ Sharer: 9 }), status()), 'other')
  assert.equal(await ask(who(), status({ ShareeNode: true })), 'other')
  assert.equal(await ask(who(), status({ OS: 'iOS' })), 'other')
  assert.equal(await ask(who(), status(), '100.64.0.1'), 'other') // this computer itself
  assert.equal(await ask(who(), status({}, { Tags: ['tag:server'] })), 'other')
  assert.equal(await ask(who(), { ...status(), BackendState: 'Stopped' }), 'unknown')
  assert.equal(await callerAt(IP, async () => { throw new Error('no tailscale') }), 'unknown')
})

test('POST /pair/tailnet: off by default, direct tailnet callers only, owner grant without secrets', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const real = tailnetSeam.callerAt
  try {
    const token = ensureToken(root), app = createApp(ctx, token)
    let caller: Caller = 'own'
    tailnetSeam.callerAt = async () => caller
    const from = (addr: string) => ({ incoming: { socket: { remoteAddress: addr } } })
    const json = { 'content-type': 'application/json', host: '100.64.0.1:4000' }
    const pair = (o: { addr?: string; headers?: Record<string, string>; body?: object } = {}) => app.request('/pair/tailnet', { method: 'POST', headers: { ...json, ...o.headers }, body: JSON.stringify({ label: 'Air', platform: 'darwin', machineId: 'm1', ...o.body }) }, from(o.addr ?? IP))
    const offered = async () => ((await (await app.request('/pair/tailnet', {}, from(IP))).json()) as { on: boolean }).on
    const set = (on: boolean, t = token) => app.request('/api/devices/pair/tailnet', { method: 'PUT', headers: { ...json, host: 'localhost', authorization: `Bearer ${t}` }, body: JSON.stringify({ on }) }, from('127.0.0.1'))

    assert.equal(await offered(), false)
    assert.equal((await pair()).status, 403)
    assert.equal((await set(true, 'nope')).status, 401)
    assert.equal((await set(true)).status, 200)
    assert.equal(await offered(), true)

    for (const addr of ['127.0.0.1', '192.168.1.9', '100.128.0.1']) assert.equal((await pair({ addr, headers: addr === '127.0.0.1' ? { host: 'localhost', 'tailscale-user-login': 'me@x.com' } : {} })).status, 403, addr)
    assert.equal((await pair({ addr: '100.64.0.20', headers: { host: 'evil.example' } })).status, 403) // DNS rebinding
    assert.equal((await pair({ addr: '100.64.0.21', headers: { origin: 'https://evil.example' } })).status, 403)
    assert.equal((await pair({ addr: '100.64.0.22', headers: { 'content-type': 'text/plain' } })).status, 415)
    // through a proxy: the socket is the proxy's, so it does not say who asks
    for (const h of ['x-forwarded-for', 'forwarded', 'x-real-ip', 'via']) {
      assert.equal((await pair({ headers: { [h]: '203.0.113.5' } })).status, 403, h)
      assert.equal((await app.request('/pair/tailnet', { headers: { [h]: '203.0.113.5' } }, from(IP))).status, 403, h)
    }
    for (const addr of ['127.0.0.1', '192.168.1.9']) assert.equal((await app.request('/pair/tailnet', { headers: addr === '127.0.0.1' ? { host: 'localhost' } : {} }, from(addr))).status, 403, addr) // whether it is on is told to tailnet callers only
    assert.equal((await pair({ addr: '100.64.0.23', body: { platform: 'ios' } })).status, 403)
    caller = 'other'
    assert.equal((await pair({ addr: '100.64.0.24' })).status, 403)
    caller = 'unknown' // Tailscale did not answer: refused too, and the reason is said
    const unsure = await pair({ addr: '100.64.0.25' })
    assert.equal(unsure.status, 503)
    assert.match(((await unsure.json()) as { error: string }).error, /could not ask Tailscale/)
    caller = 'own'

    const r = await pair()
    assert.equal(r.status, 200)
    const j = (await r.json()) as { deviceId: string; deviceToken: string; grant: string; secrets: boolean }
    assert.deepEqual([j.deviceId, j.grant, j.secrets], ['m1', 'owner', false])
    assert.equal((await pair()).status, 409) // already paired: never replaced
    assert.equal((await set(false, j.deviceToken)).status, 403) // a paired computer cannot change the switch
    assert.equal((await app.request('/api/devices/m1', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }, from('127.0.0.1'))).status, 200)
    assert.equal((await pair()).status, 409) // removed by the owner: only a code brings it back
    devices.takeOver!(ctx, [{ id: 'm2', at: Date.now() }]) // removed in the data used before this, which never had it
    assert.equal((await pair({ body: { machineId: 'm2' } })).status, 409)
    assert.equal((await set(false)).status, 200)
    assert.equal((await pair({ body: { machineId: 'm2' } })).status, 403)
  } finally { tailnetSeam.callerAt = real; cleanup() }
})
