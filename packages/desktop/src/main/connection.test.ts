import assert from 'node:assert/strict'
import test from 'node:test'
import { diagnose, raceRoutes, type DiagDeps } from './connection'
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
  assert.deepEqual(cleanRoutes('http://a:1', ['http://b:2/', 'http://a:1', ' ', 'http://b:2']).routes, ['http://b:2'])
  assert.ok(cleanRoutes('http://a', ['ftp://x']).error)
  assert.ok(cleanRoutes('http://a', ['http://u:p@x']).error)
  assert.ok(cleanRoutes('http://a', Array.from({ length: 7 }, (_, i) => `http://h${i}`)).error)
  const l: Backend[] = [{ id: 'local', name: 'L', url: 'http://127.0.0.1:1', token: '', kind: 'local', pairedAt: 0, lastUsedAt: 0 }, { id: 'r', name: 'R', url: 'http://r:1/', token: 't', kind: 'remote', pairedAt: 0, lastUsedAt: 0 }]
  assert.equal(setRoutes(l, 'local', ['http://x']), null)
  assert.equal(setRoutes(l, 'r', ['nope']), null)
  const next = setRoutes(l, 'r', ['http://r:1', 'http://r2:1'])!
  const v = toViews(next, 'local', 'local')
  assert.deepEqual(v.find((x) => x.id === 'r')!.routes, ['http://r2:1'])
  assert.equal(v.find((x) => x.id === 'r')!.mcpUrl, 'http://r:1/mcp')
  const swapped = toViews(setRoutes(l, 'r', ['http://r2:1', 'http://r:1'])!, 'local', 'local').find((x) => x.id === 'r')!
  assert.equal(swapped.url, 'http://r2:1') // promoting a route makes it the preferred address
  assert.deepEqual(swapped.routes, ['http://r:1'])
})
