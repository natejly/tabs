import assert from 'node:assert/strict'
import test from 'node:test'
import type { Backend } from '@boathouse/protocol'
import { encodeJoin, mintJoinBundle, parseJoin, phoneThatPaired, type PhoneWatch } from '../main/join'

const be = (id: string, name: string, url: string, kind: 'local' | 'remote' = 'remote'): Backend => ({ id, name, url, token: kind === 'local' ? '' : `tok-${id}`, kind, pairedAt: 0, lastUsedAt: 0 })
const nodes4 = [
  { name: 'My Mac', url: 'http://100.99.2.10:4000', code: '12345678' },
  { name: 'sliger-ubuntu', url: 'http://100.99.2.50:4000', code: '87654321' },
  { name: 'studio.tail1234.ts.net', url: 'https://studio.tail1234.ts.net', code: '11223344' },
  { name: 'laptop', url: 'http://100.101.1.7:4000', code: '44332211' },
]

test('join link round trips and 4 nodes stay small enough for a QR', () => {
  const link = encodeJoin(nodes4)
  assert.ok(link.startsWith('boathouse://join?v=1&n='))
  assert.ok(link.length < 700, String(link.length)) // QR version <= 20 at level L holds ~858 bytes
  assert.deepEqual(parseJoin(link), nodes4)
})

test('parseJoin refuses malformed, oversize, unknown-version and unpairable links', () => {
  const ok = encodeJoin(nodes4)
  const n = (v: unknown) => `boathouse://join?v=1&n=${Buffer.from(JSON.stringify(v)).toString('base64url')}`
  for (const bad of ['', 'nope', 'boathouse://pair?v=1&n=x', ok.replace('v=1', 'v=2'), ok.replace('&n=', '&n=@@'), 'boathouse://join?v=1', n([]), n({}), n([{ name: 'a', url: 'http://evil.com', code: '12345678' }]), n([{ name: 'a', url: 'https://h.ts.net', code: 'abc' }]), n(Array(17).fill(nodes4[0])), `boathouse://join?v=1&n=${'A'.repeat(9000)}`]) {
    assert.equal(parseJoin(bad), undefined, bad.slice(0, 60))
  }
})

test('mintJoinBundle: tailnet bind and remotes included; loopback-only, offline and refused skipped with a reason', async () => {
  const list = [be('local', 'My Mac', 'http://localhost:4000', 'local'), be('a', 'sliger-ubuntu', 'http://100.99.2.50:4000'), be('b', 'down', 'http://100.99.2.51:4000'), be('c', 'limited', 'http://100.99.2.52:4000'), be('d', 'here', 'http://localhost:4010')]
  const seen: Array<{ url: string; auth: string; body?: any }> = []
  const fake = (async (url: string, init?: RequestInit) => {
    const h = (init?.headers ?? {}) as Record<string, string>
    seen.push({ url, auth: h.authorization!, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.includes('100.99.2.51')) throw new Error('ECONNREFUSED')
    if (url.includes('100.99.2.52')) return new Response('{}', { status: 403 })
    if (url.endsWith('/api/bind')) return Response.json({ hosts: ['127.0.0.1', '100.99.2.10'], tailnetIp: '100.99.2.10' })
    return Response.json({ code: url.includes('localhost') ? '12345678' : '87654321', expiresAt: 5000 })
  }) as unknown as typeof fetch
  const r = await mintJoinBundle({ backends: list, localUrl: 'http://localhost:4000', localToken: () => 'owner-tok', fetch: fake })
  assert.deepEqual(r.included, [{ name: 'My Mac', url: 'http://100.99.2.10:4000' }, { name: 'sliger-ubuntu', url: 'http://100.99.2.50:4000' }])
  assert.deepEqual(r.skipped.map((s) => s.name).sort(), ['down', 'here', 'limited'])
  assert.equal(r.skipped.find((s) => s.name === 'here')!.reason, 'Only reachable on this computer')
  assert.equal(r.expiresAt, 5000)
  assert.deepEqual(parseJoin(r.link)!.map((x) => x.name), ['My Mac', 'sliger-ubuntu'])
  const starts = seen.filter((s) => s.url.endsWith('/pair/start'))
  assert.ok(starts.every((s) => s.body.grant === 'owner' && s.body.secrets === false && s.body.label === 'Phone'))
  assert.equal(starts.find((s) => s.url.startsWith('http://localhost:4000'))!.auth, 'Bearer owner-tok')
  assert.equal(starts.find((s) => s.url.includes('100.99.2.50'))!.auth, 'Bearer tok-a')
})

test('mintJoinBundle: the link carries the name the server gives a phone, not the number it was asked at', async () => {
  const fake = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/bind')) return Response.json({ hosts: ['127.0.0.1', '100.99.2.10'], tailnetIp: '100.99.2.10' })
    assert.deepEqual([JSON.parse(String(init!.body)).phone, JSON.parse(String(init!.body)).url], [true, 'http://100.99.2.10:4000'])
    return Response.json({ code: '12345678', url: 'http://mac.tail1234.ts.net:4000', expiresAt: 5000 })
  }) as unknown as typeof fetch
  const r = await mintJoinBundle({ backends: [be('local', 'My Mac', 'http://localhost:4000', 'local')], localUrl: 'http://localhost:4000', localToken: () => 't', fetch: fake })
  assert.deepEqual(r.included, [{ name: 'My Mac', url: 'http://mac.tail1234.ts.net:4000' }])
  assert.match(Buffer.from(new URL(r.link).searchParams.get('n')!, 'base64url').toString(), /http:\/\/mac\.tail1234\.ts\.net:4000/)
})

test('mintJoinBundle: a local server with no tailnet bind is skipped, and an empty bundle has no link', async () => {
  const fake = (async (url: string) => (url.endsWith('/api/bind') ? Response.json({ hosts: ['127.0.0.1'] }) : Response.json({}))) as unknown as typeof fetch
  const r = await mintJoinBundle({ backends: [be('local', 'My Mac', 'http://localhost:4000', 'local')], localUrl: 'http://localhost:4000', localToken: () => 't', fetch: fake })
  assert.equal(r.link, ''); assert.equal(r.skipped[0]!.reason, 'Only reachable on this computer')
})

test('mintJoinBundle: a server published over https is offered at that address when its own listener is off, and the listener wins when both are on', async () => {
  const run = (hosts: string[], tailnetIp?: string, serveUrl: () => Promise<string | undefined> = async () => 'https://mac.tail1234.ts.net') => mintJoinBundle({
    backends: [be('local', 'My Mac', 'http://localhost:4000', 'local')], localUrl: 'http://localhost:4000', localToken: () => 't', serveUrl,
    fetch: (async (url: string, init?: RequestInit) => (url.endsWith('/api/bind') ? Response.json({ hosts, tailnetIp }) : Response.json({ code: '12345678', url: JSON.parse(String(init!.body)).url, expiresAt: 5000 }))) as unknown as typeof fetch,
  })
  assert.deepEqual((await run(['127.0.0.1'])).included, [{ name: 'My Mac', url: 'https://mac.tail1234.ts.net' }])
  assert.deepEqual((await run(['127.0.0.1', '100.99.2.10'], '100.99.2.10')).included, [{ name: 'My Mac', url: 'http://100.99.2.10:4000' }])
  for (const none of [async () => undefined, async () => { throw new Error('no tailscale') }]) assert.equal((await run(['127.0.0.1'], undefined, none)).skipped[0]!.reason, 'Only reachable on this computer') // never a loopback address in a QR code
})

test('the phone that paired is found on any server in the code, and one that slipped in before a new code is still told, until the next is added', async () => {
  const S = { local: 'http://localhost:4000', studio: 'http://100.99.2.50:4000', limited: 'http://100.99.2.52:4000' }
  const phones: Record<string, { id: string; kind: string; label: string }[]> = { [S.local]: [{ id: 'old', kind: 'phone', label: 'Old' }], [S.studio]: [{ id: 'mac', kind: 'computer', label: 'Mac' }] }
  let down = false
  const f = (async (url: string) => {
    const base = Object.values(S).find((b) => url.startsWith(b))!
    if (url.endsWith('/api/bind')) return Response.json({ hosts: ['127.0.0.1'] }) // this computer's own server is not open to phones: only studio is in the code
    if (base === S.limited) return new Response('{}', { status: 403 })
    if (url.endsWith('/api/devices')) return down ? new Response('{}', { status: 500 }) : Response.json(phones[base])
    return Response.json({ code: '12345678', expiresAt: 5000 })
  }) as unknown as typeof fetch
  const watch: PhoneWatch = { servers: new Map(), told: null }
  const mint = () => mintJoinBundle({ backends: [be('local', 'Mac', S.local, 'local'), be('a', 'studio', S.studio), be('b', 'limited', S.limited)], localUrl: S.local, localToken: () => 't', fetch: f, watch })
  const first = await mint()
  assert.deepEqual([first.included.map((x) => x.name), first.watched], [['studio'], true])
  assert.equal(await phoneThatPaired(watch, f), null)
  phones[S.studio]!.push({ id: 'box', kind: 'computer', label: 'Box' })
  assert.equal(await phoneThatPaired(watch, f), null, 'a computer pairing meanwhile is not the phone')
  phones[S.studio]!.push({ id: 'p1', kind: 'phone', label: 'iPhone' })
  await mint() // "New code" pressed before anyone looked
  const [poll, press] = await Promise.all([phoneThatPaired(watch, f), phoneThatPaired(watch, f)]) // a poll under way as the button is pressed
  assert.deepEqual([poll, press, await phoneThatPaired(watch, f)], ['iPhone', 'iPhone', 'iPhone']) // an answer the dialog dropped is not lost
  const next = () => { watch.servers = new Map(); watch.told = null; return mint() } // "Add another phone"
  await next()
  assert.equal(await phoneThatPaired(watch, f), null)
  phones[S.studio]!.push({ id: 'p2', kind: 'phone', label: 'iPad' })
  const late = phoneThatPaired(watch, f) // still asking as the next one is started
  await next()
  assert.deepEqual([await late, await phoneThatPaired(watch, f)], [null, null])
  watch.servers = new Map(); down = true
  assert.equal((await mint()).watched, false, 'its list could not be read: nothing can be said about a phone')
})
