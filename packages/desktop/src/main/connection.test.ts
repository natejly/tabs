import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, createHmac } from 'node:crypto'
import { shownError } from '../renderer/src/lib/visibility'
import { checkAddresses, diagnose, raceRoutes, verifyDevice, type DiagDeps } from './connection'
import { cleanRoutes, setRoutes, toViews } from './backends'
import type { Backend } from '@boathouse/protocol'

const ok = (rttMs: number) => ({ ok: true, rttMs })
const down = { ok: false, rttMs: 5, reason: 'refused' as const }

test('raceRoutes: fastest wins, but a preferred route within the slack stays', async () => {
  const rtt: Record<string, number> = { 'http://a': 120, 'http://b': 90, 'http://c': 20 }
  const probe = async (u: string) => ok(rtt[u]!)
  assert.equal((await raceRoutes(['http://a', 'http://b', 'http://c'], probe)).best, 'http://c')
  assert.equal((await raceRoutes(['http://b', 'http://c'], async (u) => ok(u === 'http://b' ? 60 : 20), 1)).best, 'http://b')
  const r = await raceRoutes(['http://a', 'http://b'], async (u) => (u === 'http://a' ? down : ok(30)))
  assert.equal(r.best, 'http://b')
  assert.equal(r.probes[0]!.ok, false)
  assert.equal((await raceRoutes(['http://a'], async () => down)).best, undefined)
})

const deps = (over: Partial<DiagDeps> = {}): DiagDeps => ({ probe: async () => ok(12), tailscale: async () => ({ installed: true, connected: true, funnel: false }), devices: async () => ({ list: [{ kind: 'computer', online: true }, { kind: 'computer', online: false }, { kind: 'phone', online: true }] }), now: () => 0, traceId: () => 'abcd1234', ...over })

test('diagnose: all stages pass on a tailnet address and the report has no token', async () => {
  const r = await diagnose({ name: 'Mac', url: 'http://100.64.1.2:4000', token: 'SECRET' }, deps())
  assert.deepEqual(r.stages.map((s) => s.status), ['ok', 'ok', 'ok', 'ok'])
  assert.match(r.text, /Trace: abcd1234/)
  assert.match(r.text, /1 of 2 linked computers online/)
  assert.ok(!r.text.includes('SECRET'))
})

test('diagnose: a failed step skips the rest; a rejected token is named', async () => {
  const noTs = await diagnose({ name: 'Mac', url: 'http://100.64.1.2:4000', token: 't' }, deps({ tailscale: async () => ({ installed: true, connected: false, funnel: false }) }))
  assert.deepEqual(noTs.stages.map((s) => s.status), ['fail', 'skip', 'skip', 'skip'])
  assert.equal(noTs.ok, false)
  const bad = await diagnose({ name: 'Mac', url: 'https://x.example.com', token: 't' }, deps({ probe: async (_u, o) => (o.token ? { ok: false, rttMs: 3, reason: 'unauthorized', status: 401 } : ok(3)) }))
  assert.deepEqual(bad.stages.map((s) => s.status), ['skip', 'ok', 'fail', 'skip'])
  assert.match(bad.stages[2]!.detail, /Pair it again/)
})

test('routes: validated, deduped, stored on remotes only; views list them and the MCP url', () => {
  assert.deepEqual(cleanRoutes('https://a:1', ['https://b:2/', 'https://a:1', ' ', 'https://b:2']).routes, ['https://b:2'])
  assert.ok(cleanRoutes('https://a', ['ftp://x']).error)
  assert.ok(cleanRoutes('https://a', ['https://u:p@x']).error)
  assert.ok(cleanRoutes('https://a', Array.from({ length: 7 }, (_, i) => `https://h${i}`)).error)
  const l: Backend[] = [{ id: 'local', name: 'L', url: 'https://127.0.0.1:1', token: '', kind: 'local', pairedAt: 0, lastUsedAt: 0 }, { id: 'r', name: 'R', url: 'https://r:1/', token: 't', kind: 'remote', pairedAt: 0, lastUsedAt: 0 }]
  assert.equal(setRoutes(l, 'local', ['https://x']), null)
  assert.equal(setRoutes(l, 'r', ['nope']), null)
  const next = setRoutes(l, 'r', ['https://r:1', 'https://r2:1'])!
  const v = toViews(next, 'local', 'local')
  assert.deepEqual(v.find((x) => x.id === 'r')!.routes, ['https://r2:1'])
  assert.equal(v.find((x) => x.id === 'r')!.mcpUrl, 'https://r:1/mcp')
  const swapped = toViews(setRoutes(l, 'r', ['https://r2:1', 'https://r:1'])!, 'local', 'local').find((x) => x.id === 'r')!
  assert.equal(swapped.url, 'https://r2:1') // promoting a route makes it the preferred address
  assert.deepEqual(swapped.routes, ['https://r:1'])
})

test('sec-5-03: routes must be https, or http to this computer or a Tailscale address', () => {
  for (const bad of ['http://192.168.1.20:4000', 'http://example.com', 'http://100.63.0.1', 'http://100.128.0.1', 'http://evil.ts.net']) assert.ok(cleanRoutes('https://a', [bad]).error, bad)
  for (const good of ['https://a.b', 'http://127.0.0.1:4000', 'http://100.99.2.50:4000']) assert.deepEqual(cleanRoutes('https://z', [good]).error, undefined, good)
  const l: Backend[] = [{ id: 'r', name: 'R', url: 'https://r:1/', token: 't', kind: 'remote', pairedAt: 0, lastUsedAt: 0 }]
  assert.equal(setRoutes(l, 'r', ['https://r:1', 'http://192.168.1.20:4000']), null)
})

const proofServer = (token: string, ok = true): typeof fetch => async (url) => {
  const u = new URL(String(url)), key = createHash('sha256').update(token).digest('hex')
  if (u.pathname !== '/device-proof' || !ok) return new Response('{}', { status: 404 })
  assert.equal(u.searchParams.get('k'), key.slice(0, 12)) // only a prefix of the hash is ever sent, never the token
  return Response.json({ proof: createHmac('sha256', key).update(u.searchParams.get('nonce')!).digest('hex') })
}

test('sec-5-03: a route is chosen only if it proves it issued the token; a faster stranger is skipped', async () => {
  assert.equal(await verifyDevice('https://a', 'tok', proofServer('tok')), true)
  assert.equal(await verifyDevice('https://a', 'tok', proofServer('other')), false) // a server that issued some other token
  assert.equal(await verifyDevice('https://a', 'tok', proofServer('tok', false)), false) // an old server or a stranger: no route
  assert.equal(await verifyDevice('https://a', 'tok', async () => Response.json({ proof: 'ab'.repeat(32) })), false) // an echo
  assert.equal(await verifyDevice('https://a', 'tok', async () => { throw new Error('down') }), false)
  const probe = async (u: string) => ok(u === 'https://stranger' ? 5 : 80)
  const verify = async (u: string) => u !== 'https://stranger'
  const r = await raceRoutes(['https://home', 'https://stranger'], probe, 3000, verify)
  assert.equal(r.best, 'https://home')
  assert.deepEqual([r.probes.find((p) => p.url === 'https://stranger')!.ok, r.probes.find((p) => p.url === 'https://stranger')!.stranger], [false, true]) // Test speed says so instead of a time
  assert.equal((await raceRoutes(['https://stranger'], probe, 3000, verify)).best, undefined)
})

test('saving addresses: a new one that answers without the proof is refused, a silent one may wait in the list but not lead it', async () => {
  const b = { url: 'http://100.99.2.50:4000', routes: ['https://box.tail1.ts.net'] }, asked: string[] = []
  const says: Record<string, 'proved' | 'stranger' | 'silent'> = { 'https://box.tail1.ts.net': 'proved', 'http://100.99.2.77:4000': 'stranger', 'http://100.99.2.78:4000': 'silent', 'http://100.99.2.79:4000': 'proved' }
  const check = (...l: string[]) => checkAddresses(b, l, async (u) => { asked.push(u); return says[u]! })
  assert.equal(await check(b.url, ...b.routes), undefined)
  assert.deepEqual(asked, [], 'nothing new: nothing asked')
  assert.equal(await check('https://box.tail1.ts.net', b.url), undefined, 'a saved one moves to the top once it proved itself')
  assert.deepEqual(asked, ['https://box.tail1.ts.net'])
  assert.match((await check('http://100.99.2.77:4000', b.url))!, /^100\.99\.2\.77:4000 answers, but not as this server/)
  assert.match((await check(b.url, 'http://100.99.2.77:4000'))!, /not as this server/)
  assert.match((await check('http://100.99.2.78:4000', b.url))!, /can't be the first address/)
  assert.equal(await check(b.url, 'http://100.99.2.78:4000'), undefined)
  assert.equal(await check('http://100.99.2.79:4000'), undefined)
  for (const first of ['stranger', 'silent'] as const) { const m = (await checkAddresses(b, [`https://${'x'.repeat(63)}.tail1234ab.ts.net`], async () => first))!; assert.equal(shownError(m, false), m) }
})
