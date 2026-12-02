import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Backend } from '@boathouse/protocol'
import { buildServers, sameServers } from './mesh'

const B = (id: string, kind: 'local' | 'remote', url: string, token = ''): Backend => ({ id, name: id, url, token, kind, pairedAt: 0, lastUsedAt: 0 })
const backends = [B('local', 'local', 'http://localhost:4000'), B('sliger', 'remote', 'http://100.99.2.50:4000', 'dev-tok')]

function rig(refuse: string[] = []) {
  const calls: { url: string; auth: string; body: any }[] = []
  let n = 0
  const fetch = (async (url: string, init: RequestInit) => {
    const auth = (init.headers as Record<string, string>).authorization
    calls.push({ url, auth, body: JSON.parse(init.body as string) })
    if (refuse.some((r) => url.includes(r))) return new Response('{}', { status: 401 })
    return new Response(JSON.stringify({ credential: `cred${++n}` }))
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

test('buildServers: one credential per backend, each minted with its own token and this machine id', async () => {
  const r = rig(), cache = new Map<string, string>()
  const s = await buildServers({ backends, localToken: () => 'owner-tok', machineId: 'm1', label: 'Mac', fetch: r.fetch, cache })
  assert.equal(s.length, 2)
  const local = r.calls.find((c) => c.url.startsWith('http://localhost'))!, remote = r.calls.find((c) => c.url.startsWith('http://100.'))!
  assert.equal(local.auth, 'Bearer owner-tok'); assert.equal(remote.auth, 'Bearer dev-tok')
  assert.deepEqual(remote.body, { machineId: 'm1', label: 'Mac' })
  assert.equal(remote.url, 'http://100.99.2.50:4000/api/uc/credential')
  assert.ok(!JSON.stringify(s).includes('dev-tok') && !JSON.stringify(s).includes('owner-tok'), 'tokens never go to the daemon')
})

test('buildServers: cached credentials are reused (a mint replaces the server\'s copy); stale ones are re-minted for that server only', async () => {
  const r = rig(), cache = new Map<string, string>()
  const d = { backends, localToken: () => 'o', machineId: 'm1', label: 'Mac', fetch: r.fetch, cache }
  await buildServers(d)
  assert.equal(r.calls.length, 2)
  await buildServers(d)
  assert.equal(r.calls.length, 2, 'nothing minted again')
  const s = await buildServers({ ...d, stale: new Set(['http://100.99.2.50:4000']) })
  assert.equal(r.calls.length, 3)
  assert.equal(r.calls[2]!.url, 'http://100.99.2.50:4000/api/uc/credential')
  assert.equal(s.find((x) => x.url.includes('100.99'))!.credential, 'cred3')
})

test('buildServers: an unreachable or refusing server is left out and retried next time; the others still work', async () => {
  const r = rig(['100.99']), cache = new Map<string, string>()
  const d = { backends, localToken: () => 'o', machineId: 'm1', label: 'Mac', fetch: r.fetch, cache }
  assert.deepEqual((await buildServers(d)).map((s) => s.url), ['http://localhost:4000'])
  const boom = (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch
  assert.deepEqual((await buildServers({ ...d, fetch: boom })).map((s) => s.url), ['http://localhost:4000']) // local from cache
  assert.equal(r.calls.filter((c) => c.url.includes('100.99')).length, 1)
  assert.deepEqual((await buildServers({ ...d, fetch: boom, localToken: () => { throw new Error('no server.json') } })).length, 1)
})

test('sameServers ignores order', () => {
  assert.ok(sameServers([{ url: 'a', credential: '1' }, { url: 'b', credential: '2' }], [{ url: 'b', credential: '2' }, { url: 'a', credential: '1' }]))
  assert.ok(!sameServers([{ url: 'a', credential: '1' }], [{ url: 'a', credential: '2' }]))
})
