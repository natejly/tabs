import assert from 'node:assert/strict'
import { test } from 'node:test'
import { machineOf } from '@tabs/protocol/proof'
import { claimOffers, pairBack, type PairBackDeps } from './pairback'

const LOCAL = 'http://localhost:4000', THERE = 'http://100.64.0.6:4000'
const B = { url: THERE, token: 'their-token', grant: 'owner' as const }
function rig(o: { serving?: boolean; who?: number; id?: string | null; ask?: boolean; joinsAfter?: number; paired?: boolean } = {}) {
  const calls: { m: string; url: string; auth: string; body?: any }[] = []
  let slept = 0, offered = false
  const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const d: PairBackDeps = {
    localUrl: LOCAL, localToken: () => 'my-token', machineId: 'm-here', name: 'desk',
    tailscaleIp: async () => ({ installed: true, ip: '100.64.0.9' }), reachable: async () => true, sleep: async (ms) => { slept += ms },
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ m: init.method ?? 'GET', url, auth: (init.headers as Record<string, string>).authorization!, ...(init.body ? { body: JSON.parse(init.body as string) } : {}) })
      if (url === `${THERE}/api/devices/pair/back`) {
        if ((init.method ?? 'GET') === 'GET') return j({ machineId: o.id === undefined ? 'm-there' : o.id }, o.who ?? 200)
        offered = true
        return j({ ask: o.ask === true })
      }
      if (url === `${LOCAL}/api/bind`) return j(o.serving === false ? { hosts: ['127.0.0.1'] } : { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' })
      if (url === `${LOCAL}/api/devices`) return j(o.paired || (offered && o.joinsAfter !== undefined && slept >= o.joinsAfter) ? [{ id: 'm-there', label: 'mac', kind: 'computer', online: true }] : [])
      return j({ code: '12345678', url: 'x', expiresAt: 9, grant: 'owner', secrets: false })
    }) as unknown as typeof fetch,
  }
  return { d, calls, slept: () => slept }
}

test('pair back: offers a code for this server and says both once that computer joined', async () => {
  const r = rig({ joinsAfter: 3000 })
  assert.deepEqual(await pairBack(r.d, B), { back: 'both', machineId: 'm-there' })
  assert.deepEqual(r.calls.find((c) => c.m === 'POST' && c.url.startsWith(THERE)), { m: 'POST', url: `${THERE}/api/devices/pair/back`, auth: 'Bearer their-token', body: { url: 'http://100.64.0.9:4000', code: '12345678', name: 'desk', machineId: 'm-here' } })
  assert.ok(r.calls.every((c) => c.auth === (c.url.startsWith(THERE) ? 'Bearer their-token' : 'Bearer my-token'))) // neither server ever sees the other's token
})

test('pair back: a long computer name is cut to what a server takes', async () => {
  const r = rig({ joinsAfter: 1000 })
  await pairBack({ ...r.d, name: 'x'.repeat(80) }, B)
  assert.equal((r.calls.find((c) => c.m === 'POST' && c.url.startsWith(THERE))!.body as { name: string }).name, 'x'.repeat(60))
})

test('pair back: every way it stays one way, and no code is made when it cannot work', async () => {
  const back = async (o: Parameters<typeof rig>[0], b: Parameters<typeof pairBack>[1] = B) => { const r = rig(o); return [(await pairBack(r.d, b)).back, r.calls.some((c) => c.url.endsWith('/pair/start'))] }
  assert.deepEqual(await back({ paired: true }), ['both', false])
  assert.deepEqual(await back({ serving: false }), ['off', false])
  assert.deepEqual(await back({ who: 404 }), ['old', false])
  assert.deepEqual(await back({ who: 401 }), ['ended', false])
  assert.deepEqual(await back({}, { ...B, grant: 'device' }), ['limited', false])
  assert.deepEqual(await back({ ask: true }), ['asked', true])
  assert.deepEqual(await back({}), ['waiting', true])
  const r = rig()
  assert.equal((await pairBack({ ...r.d, fetch: (async () => { throw new Error('down') }) as unknown as typeof fetch }, B)).back, 'failed')
})

test('claim: nothing is claimed when nothing waits; a bad offer is dropped; asking is the default', async () => {
  const seen: string[] = []
  const d = (waiting: number, list: unknown[]) => ({ localUrl: LOCAL, localToken: () => 't', fetch: (async (u: string) => { seen.push(u.slice(u.lastIndexOf('/'))); return new Response(JSON.stringify(u.endsWith('waiting') ? { waiting } : list)) }) as unknown as typeof fetch })
  assert.deepEqual(await claimOffers(d(0, [])), [])
  assert.deepEqual(seen, ['/waiting'])
  const ok = { id: 'x', url: THERE, code: '12345678', name: 'mac', machineId: 'm' }
  assert.deepEqual(await claimOffers(d(2, [ok, { ...ok, code: 'abc' }, { url: 4 }])), [{ ...ok, ask: true }])
  assert.deepEqual(await claimOffers({ ...d(1, []), fetch: (async () => { throw new Error('down') }) as unknown as typeof fetch }), [])
})

test('no owner token leaves when the server on this computer\'s port did not prove it is its own', async () => {
  const seen: string[] = []
  const d = { localUrl: LOCAL, localToken: async (): Promise<string> => { throw new Error('Another server answers') }, fetch: (async (u: string) => { seen.push(u); return new Response('{"waiting":1}') }) as unknown as typeof fetch }
  assert.deepEqual(await claimOffers(d), [])
  assert.deepEqual(seen, [])
})

test('machineOf: that computer\'s own id, or nothing', async () => {
  const asked: string[] = [], me = (async (u: string) => { asked.push(new URL(u).pathname); return Response.json({ deviceId: 'm-here', server: 'm-there' }) }) as unknown as typeof fetch
  assert.deepEqual([await machineOf(THERE, 'limited', me), asked], ['m-there', ['/api/devices/me']]) // a limited pairing is told too
  assert.equal(await machineOf(`${THERE}/`, 'their-token', rig().d.fetch), 'm-there')
  assert.equal(await machineOf(THERE, 'their-token', rig({ who: 403 }).d.fetch), undefined)
  assert.equal(await machineOf(THERE, 'their-token', rig({ id: null }).d.fetch), undefined)
  assert.equal(await machineOf(THERE, 't', (async () => { throw new Error('down') }) as unknown as typeof fetch), undefined)
})

test('a server that gives what Tailscale calls a computer as its id has said none: it would stand for that other computer', async () => {
  const says = (id: string) => machineOf('http://100.64.0.2:4000', 't', (async () => Response.json({ server: id })) as unknown as typeof fetch)
  assert.deepEqual([await says('m-1'), await says('100.64.0.3'), await says('studio.tail1.ts.net')], ['m-1', undefined, undefined])
})
