import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { AdaptiveProbe, classifyProbeError, probeUrl, shouldShowOutage } from './probe'
import { outageDetail } from '../shared/outage'

const serve = (h: Parameters<typeof createServer>[1]): Promise<{ url: string; srv: Server }> =>
  new Promise((ok) => { const srv = createServer(h); srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, srv })) })

test('refused: a closed port is "refused", not a generic failure', async () => {
  const { url, srv } = await serve((_q, r) => r.end())
  await new Promise((r) => srv.close(r))
  const r = await probeUrl(url, { timeoutMs: 2000 })
  assert.deepEqual([r.ok, r.reason], [false, 'refused'])
})

test('timeout: a server that never answers is "timeout"', async () => {
  const { url, srv } = await serve(() => {})
  try {
    const r = await probeUrl(url, { timeoutMs: 150 })
    assert.deepEqual([r.ok, r.reason], [false, 'timeout'])
  } finally { srv.closeAllConnections(); srv.close() }
})

test('unauthorized: 401 on the authenticated route is "unauthorized" while /health stays ok', async () => {
  const { url, srv } = await serve((q, r) => { if (q.url === '/health') r.end('{}'); else (r.statusCode = 401, r.end()) })
  try {
    assert.equal((await probeUrl(url, { timeoutMs: 2000 })).ok, true)
    const r = await probeUrl(url, { timeoutMs: 2000, token: 'dead' })
    assert.deepEqual([r.ok, r.reason, r.status], [false, 'unauthorized', 401])
  } finally { srv.close() }
})

test('an older server without /api/devices/me (404) still counts as up in auth mode', async () => {
  const { url, srv } = await serve((_q, r) => { r.statusCode = 404; r.end() })
  try { assert.equal((await probeUrl(url, { timeoutMs: 2000, token: 't' })).ok, true) } finally { srv.close() }
})

test('classifies dns, tls, undici-wrapped codes and electron net errors', () => {
  const wrap = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code }) })
  assert.equal(classifyProbeError(wrap('ENOTFOUND')), 'dns')
  assert.equal(classifyProbeError(wrap('EAI_AGAIN')), 'dns')
  assert.equal(classifyProbeError(wrap('DEPTH_ZERO_SELF_SIGNED_CERT')), 'tls')
  assert.equal(classifyProbeError(wrap('CERT_HAS_EXPIRED')), 'tls')
  assert.equal(classifyProbeError(wrap('UND_ERR_CONNECT_TIMEOUT')), 'timeout')
  assert.equal(classifyProbeError(wrap('ECONNRESET')), 'other')
  assert.equal(classifyProbeError(new Error('net::ERR_CERT_AUTHORITY_INVALID')), 'tls')
  assert.equal(classifyProbeError(new Error('net::ERR_NAME_NOT_RESOLVED')), 'dns')
})

test('probeUrl reports a tls failure from an injected fetch', async () => {
  const f = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' } }) }) as unknown as typeof fetch
  assert.equal((await probeUrl('https://h', { timeoutMs: 100, fetchFn: f })).reason, 'tls')
})

test('adaptive timeout: starts at 4 s, follows a slow link, grows on failures, caps at 10 s, resets on success', () => {
  const p = new AdaptiveProbe()
  assert.equal(p.timeoutMs(), 4000)
  p.record({ ok: true, rttMs: 1500 })
  assert.equal(p.timeoutMs(), 6000) // 4x the slowest recent RTT
  p.record({ ok: false, reason: 'timeout', rttMs: 6000 })
  assert.equal(p.timeoutMs(), 8000)
  p.record({ ok: false, reason: 'timeout', rttMs: 8000 })
  assert.equal(p.timeoutMs(), 10_000)
  p.record({ ok: false, reason: 'timeout', rttMs: 10_000 })
  assert.equal(p.timeoutMs(), 10_000)
  p.record({ ok: true, rttMs: 100 })
  assert.equal(p.failures, 0)
})

test('two consecutive failures are needed before the banner, except a rejected sign-in', () => {
  const p = new AdaptiveProbe()
  p.record({ ok: false, reason: 'timeout', rttMs: 1 })
  assert.equal(p.confirmedDown, false)
  assert.equal(shouldShowOutage(p.failures, 'timeout'), false)
  p.record({ ok: false, reason: 'timeout', rttMs: 1 })
  assert.equal(p.confirmedDown, true)
  assert.equal(shouldShowOutage(p.failures, 'timeout'), true)
  assert.equal(shouldShowOutage(1, 'unauthorized'), true)
})

test('banner copy is distinct per reason', () => {
  const r = (['refused', 'timeout', 'dns', 'tls', 'unauthorized', 'other'] as const).map(outageDetail)
  assert.equal(new Set(r).size, 6)
  assert.match(outageDetail('refused'), /refused the connection/)
  assert.match(outageDetail('tls'), /Certificate error/)
  assert.match(outageDetail('dns'), /Address not found/)
})
