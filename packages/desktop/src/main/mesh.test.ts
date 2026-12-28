import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { test } from 'node:test'
import type { Backend } from '@boathouse/protocol'
import { readBackends, upsertRemote } from './backends'
import { desktopEntries } from './handoff'
import { buildServers, sameServers, standing, startCredential, touchRemotes } from './mesh'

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

test('a server joined with "run commands" left empty is not served, after the list is stored and read again', async () => {
  const L = { url: 'http://localhost:4000', name: 'Mac' }, X = 'http://100.99.2.60:4000'
  const stored = (noServe?: boolean, from = readBackends({}, L).backends) => readBackends(JSON.parse(JSON.stringify({ backends: upsertRemote(from, { url: X, token: 't', name: 'x', ...(noServe === undefined ? {} : { noServe }) }).backends })), L).backends
  const served = async (l: Backend[]) => (await buildServers({ backends: l, localToken: () => 'o', machineId: 'm1', label: 'Mac', fetch: rig().fetch, cache: new Map() })).map((s) => s.url)
  const no = stored(true)
  assert.deepEqual(await served(no), ['http://localhost:4000'])
  assert.deepEqual(desktopEntries(no), [], 'the standalone daemon is not told about it either')
  assert.deepEqual(await served(stored(undefined, no)), ['http://localhost:4000'], 'a fresh token says nothing about the choice')
  const yes = stored(false, no) // joined again with the box ticked, or paired by code
  assert.deepEqual(await served(yes), ['http://localhost:4000', X])
  assert.equal(desktopEntries(yes).length, 1)
})

test('the daemon starts for the servers that are allowed, also when the active one is not', () => {
  const X = 'http://100.99.2.60:4000', H = { url: 'http://100.99.2.50:4000', credential: 'h' }
  assert.deepEqual(startCredential([H], { urls: [X], noServe: true }), { credential: 'h' })
  assert.deepEqual(startCredential([H, { url: X, credential: 'x' }], { urls: [`${X}/`] }), { credential: 'x' })
  assert.deepEqual(startCredential([H, { url: X, credential: 'x' }], { urls: [X, 'https://box.ts.net'] }), { credential: 'x' }, 'this run reaches it at another of its addresses')
  assert.ok('error' in startCredential([H], { urls: [X] }), 'an active server that should be served and did not answer: try again')
  assert.deepEqual(startCredential([], { urls: [X], noServe: true }), { credential: '' }, 'the daemon adds the servers joined in the terminal itself')
  assert.deepEqual(startCredential([{ url: 'https://box.ts.net', credential: 'x', also: [X] }], { urls: [X] }), { credential: 'x' })
})

/** Servers by origin: the token each one gave out (it answers /device-proof for that one), or what stands there instead. Records every call that carries a token. */
function net(at: Record<string, { token: string; revoked?: boolean } | 'down' | 'stranger' | 502>) {
  const sent: string[] = []
  let n = 0
  const fetch = (async (url: string, init?: RequestInit) => {
    const u = new URL(url), s = at[u.origin] ?? 'down', auth = (init?.headers as Record<string, string> | undefined)?.authorization
    if (auth) sent.push(`${u.origin}${u.pathname} ${auth}`)
    if (s === 'down') throw new TypeError('fetch failed')
    if (s === 502) return new Response('', { status: 502 })
    if (u.pathname === '/device-proof') {
      const said = (text: string) => createHmac('sha256', createHash('sha256').update((s as { token: string }).token).digest('hex')).update(text).digest('hex'), nonce = u.searchParams.get('nonce')!
      return s === 'stranger' ? Response.json({ error: 'Unknown' }, { status: 404 }) : s.revoked ? Response.json({ error: 'Unknown', revoked: said(`revoked:${nonce}`) }, { status: 404 }) : Response.json({ proof: said(nonce) })
    }
    return s !== 'stranger' && !s.revoked && auth === `Bearer ${s.token}` ? Response.json({ credential: `cred${++n}` }) : new Response('{}', { status: 401 })
  }) as unknown as typeof globalThis.fetch
  return { at, sent, fetch }
}
const STORED = 'http://100.99.2.50:4000', NAME = 'https://sliger.tail.ts.net', LOCAL = 'http://localhost:4000'
const sliger = { ...backends[1]!, routes: [NAME] }
const deps = (n: ReturnType<typeof net>, o: Partial<Parameters<typeof buildServers>[0]> = {}) => ({ backends: [sliger], localToken: () => 'o', machineId: 'm1', label: 'Mac', fetch: n.fetch, cache: new Map<string, string>(), ...o })

test('a server is served at the address this run uses, or another one that proves itself, and stays there for the run', async () => {
  for (const broken of ['down', 502] as const) {
    const n = net({ [STORED]: broken, [NAME]: { token: 'dev-tok' } })
    for (const via of [{ id: 'sliger', url: NAME }, { id: 'local', url: LOCAL }]) {
      const d = deps(n, { via })
      n.at[STORED] = broken
      assert.deepEqual((await buildServers(d)).map((s) => [s.url, s.also]), [[NAME, [STORED]]])
      n.at[STORED] = { token: 'dev-tok' }
      const minted = n.sent.length
      assert.deepEqual((await buildServers(d)).map((s) => s.url), [NAME], 'the stored one is back: moving would cut off the sessions running here')
      assert.equal(n.sent.length, minted, 'minted once')
      assert.deepEqual((await buildServers({ ...d, stale: new Set([NAME]) })).map((s) => s.url), [NAME])
      assert.equal(n.sent.length, minted + 1, 'and once more when rejected')
    }
    assert.deepEqual((await buildServers(deps(n))).map((s) => s.url), [STORED], 'the next run: the stored one first')
  }
})

test('an address that did not prove it is the server never gets the token, not even the stored one once another is known to be right', async () => {
  const n = net({ [STORED]: 'stranger', [NAME]: { token: 'dev-tok' } })
  assert.deepEqual((await buildServers(deps(n, { via: { id: 'sliger', url: NAME } }))).map((s) => s.url), [NAME], 'its refusal is not the server\'s')
  assert.deepEqual(n.sent, [`${NAME}/api/uc/credential Bearer dev-tok`])
  const m = net({ [STORED]: 'down', [NAME]: 'stranger' })
  assert.deepEqual(await buildServers(deps(m)), [])
  assert.deepEqual(m.sent, [`${STORED}/api/uc/credential Bearer dev-tok`])
})

test('a no (or a removal) given while a slow server is still being asked holds', async () => {
  let list: Backend[] = [sliger, B('x', 'remote', 'http://100.99.2.60:4000', 'tx'), B('gone', 'remote', 'http://100.99.2.61:4000', 'tg')]
  const n = net({ [STORED]: { token: 'dev-tok' }, 'http://100.99.2.60:4000': { token: 'tx' }, 'http://100.99.2.61:4000': { token: 'tg' } })
  const building = buildServers(deps(n, { backends: list, latest: () => list }))
  list = [list[0]!, { ...list[1]!, noServe: true }]
  assert.deepEqual((await building).map((s) => s.url), [STORED])
})

test('no owner token is minted with when the local server is not this computer\'s own; the daemon is told which entry is', async () => {
  const n = net({ [LOCAL]: { token: 'owner-tok' } })
  assert.deepEqual(await buildServers(deps(n, { backends: [backends[0]!], localToken: async () => { throw new Error('Another server answers') } })), [])
  assert.deepEqual(n.sent, [])
  assert.deepEqual(await buildServers(deps(n, { backends: [backends[0]!], localToken: async () => 'owner-tok' })), [{ id: 'local', url: LOCAL, credential: 'cred1', own: true }])
})

test('touchRemotes keeps a token alive at the address that proves itself, not at a stranger on the stored one', async () => {
  const n = net({ [STORED]: 'stranger', [NAME]: { token: 'dev-tok' } })
  await touchRemotes([sliger, backends[0]!], n.fetch)
  assert.deepEqual(n.sent, [`${NAME}/api/devices/me Bearer dev-tok`])
})

test('the address in use is dead and another one proves itself (a join link with the new one): the daemon is moved there now, not at the next start', async () => {
  const n = net({ [STORED]: { token: 'dev-tok' }, [NAME]: 'down' }), d = deps(n)
  assert.deepEqual((await buildServers({ ...d, backends: [{ ...sliger, routes: [] }] })).map((s) => s.url), [STORED])
  n.at[STORED] = 'down'
  assert.deepEqual((await buildServers(d)).map((s) => [s.url, s.credential]), [[STORED, 'cred1']], 'nothing answers: it stays where it is')
  n.at[NAME] = { token: 'dev-tok' }
  assert.deepEqual((await buildServers(d)).map((s) => [s.url, s.credential, s.also]), [[NAME, 'cred2', [STORED]]])
  n.at[STORED] = 'stranger' // someone else has the number now
  assert.deepEqual((await buildServers(d)).map((s) => s.url), [NAME])
  assert.deepEqual(n.sent, [`${STORED}/api/uc/credential Bearer dev-tok`, `${NAME}/api/uc/credential Bearer dev-tok`])
  // a server from before the proof answers at both: nothing says it is gone, so nothing moves
  const old = net({ [STORED]: 'stranger', [NAME]: 'stranger' }), o = deps(old)
  o.cache.set(`sliger\n${STORED}\ndev-tok`, 'c')
  assert.deepEqual((await buildServers(o)).map((s) => s.url), [STORED])
  assert.deepEqual(old.sent, [])
})

test('a server whose owner removed this computer there is named as such; one that only does not answer, or a stranger that says no, is not', async () => {
  const refused = new Set<string>(), n = net({ [STORED]: { token: 'dev-tok' } }), d = { ...deps(n, { backends: [backends[1]!] }), refused }
  assert.equal((await buildServers(d)).length, 1)
  const stale = new Set([STORED])
  for (const [is, want] of [['down', []], ['stranger', []], [{ token: 'other', revoked: true }, []], [{ token: 'dev-tok', revoked: true }, ['sliger']], ['down', ['sliger']], [{ token: 'dev-tok' }, []]] as const) {
    n.at[STORED] = is as never
    await buildServers({ ...d, stale })
    assert.deepEqual([...refused], want, JSON.stringify(is))
  }
})

test('standing: a change to a server that is off is a change too', () => {
  const none = new Set<string>(), was = standing([sliger], none)
  assert.equal(standing([{ ...sliger, lastUsedAt: 9, name: 'renamed' }], none), was)
  for (const now of [standing([], none), standing([{ ...sliger, noServe: true }], none), standing([sliger], new Set(['sliger']))]) assert.notEqual(now, was)
})

test('"your owner removed this computer" counts at whichever address the server is reached', async () => {
  for (const stale of [undefined, new Set([NAME])]) for (const stored of ['down', 'stranger'] as const) {
    const refused = new Set<string>(), n = net({ [STORED]: stored, [NAME]: { token: 'dev-tok' } }), d = { ...deps(n), refused }
    assert.deepEqual((await buildServers({ ...d, via: { id: 'sliger', url: NAME } })).map((s) => s.url), [NAME])
    n.at[NAME] = { token: 'dev-tok', revoked: true }
    assert.deepEqual(await buildServers({ ...d, ...(stale ? { stale } : {}) }), [])
    assert.deepEqual([...refused], ['sliger'])
    assert.deepEqual(await buildServers(d), [])
    n.at[NAME] = { token: 'dev-tok' } // paired again
    assert.equal((await buildServers(d)).length, 1)
    assert.deepEqual([...refused], [])
  }
  const n = net({ [STORED]: 'down', [NAME]: { token: 'dev-tok', revoked: true } })
  await touchRemotes([sliger], n.fetch) // not a rejection nobody handles
  assert.deepEqual(n.sent, [])
})

test('a server listed twice (one pairing) is sent once: two connections would keep taking each other\'s credential away', async () => {
  const n = net({ [STORED]: { token: 'dev-tok' }, [NAME]: { token: 'dev-tok' } })
  const l = [{ ...sliger, routes: undefined }, B('twin', 'remote', NAME, 'dev-tok')]
  assert.deepEqual((await buildServers(deps(n, { backends: l, latest: () => l }))).map((s) => [s.id, s.url, s.also]), [['sliger', STORED, [NAME]]])
  assert.deepEqual(await buildServers(deps(n, { backends: [l[0]!, { ...l[1]!, noServe: true }] })), [])
})

test('an address taken off a server is sent apart, only to find what runs here for it', async () => {
  const n = net({ [STORED]: { token: 'dev-tok' } }), OLD = 'http://100.99.2.49:4000'
  assert.deepEqual((await buildServers(deps(n, { backends: [{ ...sliger, was: [OLD] }] }))).map((s) => [s.also, s.was]), [[[NAME], [OLD]]])
})
