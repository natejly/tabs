import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePairLink } from '../main/remote'
import { parseStatus } from '../main/tailscale'
import { agentBoxLabel, deviceKindLabel, pairGate, pairLink } from '../renderer/src/lib/devices'

const st = { BackendState: 'Running', Self: { DNSName: 'home.tail1.ts.net.' } }
const serve = { TCP: { 443: { HTTPS: true } }, Web: { 'home.tail1.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4000' } } } } }

test('connected with serve', () => {
  assert.deepEqual(parseStatus(st, serve, '4000'), { installed: true, connected: true, funnel: false, selfDnsName: 'home.tail1.ts.net', serveUrl: 'https://home.tail1.ts.net' })
})
test('funnel on', () => {
  assert.equal(parseStatus(st, { ...serve, AllowFunnel: { 'home.tail1.ts.net:443': true } }, '4000').funnel, true)
})
test('not running', () => {
  const r = parseStatus({ BackendState: 'NeedsLogin' }, null, '4000')
  assert.equal(r.connected, false)
  assert.equal(r.serveUrl, undefined)
})
test('missing or other-port serve json', () => {
  assert.equal(parseStatus(st, null, '4000').serveUrl, undefined)
  assert.equal(parseStatus(st, serve, '5000').serveUrl, undefined)
})
test('device helpers', () => {
  assert.equal(pairLink('https://h.ts.net', '123456'), 'boathouse://pair?url=https%3A%2F%2Fh.ts.net&code=123456')
  assert.equal(deviceKindLabel('home'), 'Home')
  const d = (id: string, kind: 'home' | 'computer', label: string) => ({ id, kind, label }) as never
  assert.equal(agentBoxLabel({ agentBox: null }, [d('a', 'home', 'Mini'), d('b', 'computer', 'Air')]), 'Mini')
  assert.equal(agentBoxLabel({ agentBox: 'b' }, [d('a', 'home', 'Mini'), d('b', 'computer', 'Air')]), 'Air')
})

test('phone pairing copy does not assume Tailscale or a terminal', () => {
  const plain = { checking: false, local: true as boolean | null, canCheck: true, tweaker: false }
  const states = [
    null,
    { installed: false, connected: false, funnel: false },
    { installed: true, connected: false, funnel: false },
    { installed: true, connected: true, funnel: true },
    { installed: true, connected: true, funnel: false },
  ]
  for (const ts of states) {
    const g = pairGate(ts, plain)
    assert.doesNotMatch(`${g.text} ${g.command ?? ''}`, /tailscale|tailnet|terminal/i, g.text)
  }
  assert.equal(pairGate({ installed: true, connected: true, funnel: false }, plain).action, 'serve')
  assert.equal(pairGate({ installed: true, connected: true, funnel: false, serveUrl: 'https://mac.example' }, plain).action, 'code')
  assert.equal(pairGate({ installed: true, connected: true, funnel: false }, { ...plain, tweaker: true }).command, 'tailscale serve --bg 4000')
})

test('parsePairLink', () => {
  assert.deepEqual(parsePairLink(pairLink('https://h.ts.net', '123456')), { url: 'https://h.ts.net', code: '123456' })
  for (const bad of ['boathouse://inbox', 'grokbot-clone://pair?url=https://h&code=123456', 'boathouse://pair?url=https://h&code=12345', 'boathouse://pair?url=ftp://h&code=123456', 'boathouse://pair?url=https://h'])
    assert.equal(parsePairLink(bad), undefined, bad)
})
