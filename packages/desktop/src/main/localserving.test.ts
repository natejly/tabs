import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enableServing, keepAddress, localComputers, mintComputerCode, servingStatus, type ServingDeps } from './localserving'
import { parseJoin } from '@tabs/protocol/joinlink'

function rig(o: { ts?: { installed: boolean; ip?: string }; bind?: { hosts: string[]; tailnetIp?: string; restartRequired?: boolean; taken?: boolean } | 'down'; reachable?: boolean } = {}) {
  const calls: { m: string; url: string; auth: string; body?: any }[] = []
  let bind = o.bind ?? { hosts: ['127.0.0.1'] }
  const d: ServingDeps = {
    localUrl: 'http://localhost:4000', localToken: () => 'owner',
    tailscaleIp: async () => o.ts ?? { installed: true, ip: '100.64.0.9' },
    reachable: async () => o.reachable ?? true,
    fetch: (async (url: string, init: RequestInit) => {
      const path = url.replace('http://localhost:4000', '')
      calls.push({ m: init.method!, url: path, auth: (init.headers as Record<string, string>).authorization, ...(init.body ? { body: JSON.parse(init.body as string) } : {}) })
      if (bind === 'down') throw new Error('ECONNREFUSED')
      if (path === '/api/bind' && init.method === 'PUT') bind = { hosts: ['127.0.0.1', JSON.parse(init.body as string).host], tailnetIp: JSON.parse(init.body as string).host }
      if (path === '/api/bind') return new Response(JSON.stringify(bind))
      if (path === '/api/devices') return new Response(JSON.stringify([{ id: 'home', label: 'Mac', kind: 'home', online: true }, { id: 'p', label: 'Phone', kind: 'phone', online: true }, { id: 'm-box', label: 'sliger', kind: 'computer', online: false, platform: 'linux' }]))
      return new Response(JSON.stringify({ code: '12345678', url: 'x', expiresAt: 99, grant: 'owner', secrets: false }))
    }) as unknown as typeof fetch,
  }
  return { d, calls }
}

test('servingStatus: every state', async () => {
  assert.equal((await servingStatus(rig({ ts: { installed: false } }).d)).state, 'no-tailscale')
  assert.equal((await servingStatus(rig({ ts: { installed: true } }).d)).state, 'no-address')
  assert.equal((await servingStatus(rig({ bind: 'down' }).d)).state, 'server-down')
  assert.equal((await servingStatus(rig().d)).state, 'off')
  assert.equal((await servingStatus(rig({ bind: { hosts: ['127.0.0.1'], tailnetIp: '100.64.0.9', restartRequired: true } }).d)).state, 'restart')
  assert.equal((await servingStatus(rig({ bind: { hosts: ['127.0.0.1'], tailnetIp: '100.64.0.9', restartRequired: true, taken: true } }).d)).state, 'taken')
  assert.deepEqual(await servingStatus(rig({ bind: { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' } }).d), { state: 'on', ip: '100.64.0.9', address: 'http://100.64.0.9:4000', reachable: true })
})

test('enableServing sets the tailnet bind with the LOCAL owner token and reports on', async () => {
  const r = rig()
  const s = await enableServing(r.d)
  assert.equal(s.state, 'on')
  assert.deepEqual(r.calls.find((c) => c.m === 'PUT'), { m: 'PUT', url: '/api/bind', auth: 'Bearer owner', body: { host: '100.64.0.9', told: true } }) // the page with the button says what else it does
})

test('a server that is open is opened again at the address of now; one that is closed, or there already, is left alone', async () => {
  const L = '127.0.0.1', OLD = '100.64.0.8', NOW = '100.64.0.9', puts = async (o: Parameters<typeof rig>[0]) => { const r = rig(o); await keepAddress(r.d); return r.calls.filter((c) => c.m === 'PUT').map((c) => c.body) }
  assert.deepEqual(await puts({ bind: { hosts: [L, OLD], tailnetIp: OLD } }), [{ host: NOW }]) // no `told`: nobody read anything
  assert.deepEqual(await puts({ bind: { hosts: [L], tailnetIp: OLD, restartRequired: true, taken: true } }), [{ host: NOW }]) // taken at the old address says nothing about the new one
  assert.deepEqual(await puts({ bind: { hosts: [L], tailnetIp: NOW, restartRequired: true } }), [{ host: NOW }]) // it did not work: again
  assert.deepEqual(await puts({ bind: { hosts: [L, NOW], tailnetIp: NOW } }), [])
  assert.deepEqual(await puts({ bind: { hosts: [L] } }), [])
  assert.deepEqual(await puts({ bind: { hosts: [L], tailnetIp: NOW, restartRequired: true, taken: true } }), [])
  assert.deepEqual(await puts({ ts: { installed: true }, bind: { hosts: [L, OLD], tailnetIp: OLD } }), []) // Tailscale is off
  assert.deepEqual(await puts({ ts: { installed: true, ip: '192.168.1.5' }, bind: { hosts: [L, OLD], tailnetIp: OLD } }), [])
})

test('servingStatus: a server still at an address this computer no longer has is not on', async () => {
  assert.deepEqual(await servingStatus(rig({ bind: { hosts: ['127.0.0.1', '100.64.0.8'], tailnetIp: '100.64.0.8' } }).d), { state: 'restart', ip: '100.64.0.9', address: 'http://100.64.0.8:4000' })
})

test('mintComputerCode: owner grant, no secrets, a ready command; refuses while the server is not listening', async () => {
  await assert.rejects(mintComputerCode(rig().d), /Turn on/)
  const r = rig({ bind: { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' } })
  const c = await mintComputerCode(r.d)
  assert.equal(c.command, 'tabs-daemon join http://100.64.0.9:4000 12345678')
  assert.deepEqual(parseJoin(c.link)?.map((n) => [n.url, n.code]), [['http://100.64.0.9:4000', '12345678']]) // the same code, for the Tabs app over there
  assert.deepEqual(r.calls.find((x) => x.url.includes('pair/start'))!.body, { url: 'http://100.64.0.9:4000', grant: 'owner', secrets: false })
})

test('localComputers: only paired computers (no phones, not home), with the LOCAL owner token', async () => {
  const r = rig()
  assert.deepEqual(await localComputers(r.d), [{ id: 'm-box', label: 'sliger', online: false }])
  assert.deepEqual(r.calls.at(-1), { m: 'GET', url: '/api/devices', auth: 'Bearer owner' })
})
