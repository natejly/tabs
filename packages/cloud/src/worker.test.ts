import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import worker, { PART_MAX, type Env } from './worker.js'
import { deps, fakeGoogle, serve, testDb, type Claims } from './testdb.js'

const OWNER = 'owner@example.com', AUD = 'tabs.apps.googleusercontent.com'
let google: Awaited<ReturnType<typeof fakeGoogle>>, other: typeof google
let db: ReturnType<typeof testDb>, env: Env, srv: Awaited<ReturnType<typeof serve>>
const realNow = deps.now

before(async () => { google = await fakeGoogle(); other = await fakeGoogle(); deps.fetch = google.fetch })
beforeEach(async () => {
  await srv?.close()
  deps.now = realNow
  db = testDb()
  env = { DB: db, OWNER_EMAIL: OWNER, GOOGLE_CLIENT_IDS: `other-id, ${AUD}` }
  srv = await serve(env)
})
after(() => srv.close())

type Answer = { status: number; body: any }
async function call(method: string, path: string, token?: string, body?: unknown): Promise<Answer> {
  const raw = body instanceof Uint8Array || typeof body === 'string'
  const r = await fetch(srv.url + path, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body) })
  return { status: r.status, body: r.headers.get('content-type') === 'application/json' ? await r.json() : new Uint8Array(await r.arrayBuffer()) }
}
const signin = async (claims: Claims = {}, id = 'mac-1'): Promise<Answer> => call('POST', '/v1/signin', undefined, { idToken: await google.idToken({ email: OWNER, aud: AUD, ...claims }), device: { id, name: 'Mac' } })
const token = async (id?: string): Promise<string> => (await signin({}, id)).body.token
const count = (sql: string, ...v: unknown[]): number => (db.raw.prepare(sql).pluck().get(...v) as number)
const bytes = (): number => count("SELECT v FROM meta WHERE k='bytes'")
const parts = (upload: string): number => count('SELECT COUNT(*) FROM parts WHERE upload=?', upload)
const put = (t: string, upload: string, n: number, data: Uint8Array): Promise<Answer> => call('PUT', `/v1/parts/${upload}/${n}`, t, data)
async function save(t: string, key: string, upload: string, data: Uint8Array[], extra: object = {}): Promise<Answer> {
  for (const [n, d] of data.entries()) assert.equal((await put(t, upload, n, d)).status, 200)
  return call('POST', `/v1/items/sessions/${key}`, t, { upload, parts: data.length, ...extra })
}
const items = async (t: string, since = 0): Promise<any[]> => (await call('GET', `/v1/items?space=sessions&since=${since}`, t)).body.items
const fill = (n: number, v = 1): Uint8Array => new Uint8Array(n).fill(v)

test('GET / answers without a token', async () => {
  assert.deepEqual(await call('GET', '/'), { status: 200, body: { tabsCloud: 1 } })
})

test('the owner signs in', async () => {
  const r = await signin()
  assert.equal(r.status, 200)
  assert.match(r.body.token, /^[0-9a-f]{64}$/)
  assert.equal(r.body.devices[0].id, 'mac-1')
  assert.equal((await signin({ email: 'Owner@Example.com', iss: 'accounts.google.com' })).status, 200)
})

test('anyone else is refused', async () => {
  const past = Math.floor(Date.now() / 1000) - 10
  assert.equal((await signin({ email: 'stranger@example.com' })).status, 403)
  for (const claims of [{ aud: 'someone-else' }, { aud: '' }, { iss: 'https://evil.example' }, { exp: past }, { iat: past + 4000 }, { email_verified: false }, { email: '' }]) {
    assert.equal((await signin(claims)).status, 401, JSON.stringify(claims))
  }
  const good = await google.idToken({ email: OWNER, aud: AUD })
  const [h, c, s] = good.split('.') as [string, string, string]
  const forged = await other.idToken({ email: OWNER, aud: AUD })
  const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url')
  const tries = [
    forged,
    `${h}.${c}.${forged.split('.')[2]}`,
    `${h}.${b64({ ...JSON.parse(Buffer.from(c, 'base64url').toString()), extra: 1 })}.${s}`,
    `${b64({ alg: 'none' })}.${c}.`,
    await google.idToken({ email: OWNER, aud: AUD }, { alg: 'none' }),
    await google.idToken({ email: OWNER, aud: AUD }, { alg: 'HS256' }),
    `${b64(null)}.${c}.${s}`, `${h}.${b64(null)}.${s}`, `${h}.${c}.!!!`, 'nonsense', '',
  ]
  for (const idToken of tries) assert.equal((await call('POST', '/v1/signin', undefined, { idToken, device: { id: 'x' } })).status, 401, idToken.slice(0, 40))
  assert.equal(count('SELECT COUNT(*) FROM devices'), 0)
})

test('nobody gets in before setup', async () => {
  for (const unset of [{ OWNER_EMAIL: undefined }, { OWNER_EMAIL: ' ' }, { GOOGLE_CLIENT_IDS: undefined }]) {
    const was = { ...env }
    Object.assign(env, unset)
    assert.equal((await signin()).status, 503)
    Object.assign(env, was)
  }
})

test('unknown key ids do not make it ask Google every time', async () => {
  let asked = 0
  deps.fetch = async (u) => { asked++; return google.fetch(u) }
  await signin()
  for (let i = 0; i < 5; i++) await call('POST', '/v1/signin', undefined, { idToken: await google.idToken({}, { kid: `nope${i}` }) })
  assert.equal(asked, 1)
  deps.fetch = google.fetch
})

const ROUTES: [string, string][] = [
  ['GET', '/v1/me'], ['PUT', '/v1/key'], ['DELETE', '/v1/devices/mac-1'], ['DELETE', '/v1/everything'], ['GET', '/v1/items?space=sessions'],
  ['PUT', '/v1/parts/u1/0'], ['GET', '/v1/parts/u1/0'], ['POST', '/v1/items/sessions/a'], ['DELETE', '/v1/items/sessions/a'], ['GET', '/v1/nothing'],
]
test('every other route needs a live token', async () => {
  const gone = await token('old'), live = await token()
  assert.equal((await call('DELETE', '/v1/devices/old', live)).status, 200)
  for (const [m, p] of ROUTES) for (const t of [undefined, 'f'.repeat(64), 'short', gone]) assert.equal((await call(m, p, t)).status, 401, `${m} ${p} ${t}`)
  assert.equal(count('SELECT COUNT(*) FROM devices'), 1)
})

test('tokens are stored hashed, and signing in again retires the old one', async () => {
  const a = await token()
  assert.ok(!JSON.stringify(db.raw.prepare('SELECT * FROM devices').all()).includes(a))
  const b = await token()
  assert.equal((await call('GET', '/v1/me', a)).status, 401)
  assert.equal((await call('GET', '/v1/me', b)).status, 200)
})

test('upload, commit, list and read back', async () => {
  const t = await token()
  const data = [crypto.getRandomValues(new Uint8Array(65536)), fill(1000, 255), Uint8Array.of(0, 1, 2)]
  const first = await save(t, 'a', 'u1', data, { head: 'sealed' })
  assert.deepEqual(first, { status: 200, body: { seq: 1 } })
  const [a] = await items(t)
  assert.deepEqual({ ...a, at: 0 }, { key: 'a', seq: 1, upload: 'u1', parts: 3, size: 66539, at: 0, device: 'mac-1', gone: false, head: 'sealed' })
  for (const [n, d] of data.entries()) assert.deepEqual((await call('GET', `/v1/parts/u1/${n}`, t)).body, d)
  await save(t, 'b:repo', 'u2', [fill(5)])
  assert.deepEqual((await items(t, 1)).map((i) => i.key), ['b:repo'])
  assert.deepEqual((await items(t, 2)), [])
  assert.equal((await call('GET', '/v1/parts/u1/3', t)).status, 404)
})

test('a full part comes back byte for byte, stored as bytes', async () => {
  const t = await token()
  for (const [n, size] of [PART_MAX, PART_MAX / 2, PART_MAX / 2 + 1, 1].entries()) {
    const d = new Uint8Array(size).map((_, i) => (i * 31 + (i >> 8)) & 255)
    assert.equal((await put(t, 'u1', n, d)).status, 200)
    assert.ok(Buffer.from((await call('GET', `/v1/parts/u1/${n}`, t)).body).equals(d), `${size}`)
    assert.equal(count('SELECT length(data) FROM parts WHERE n=?', n), size)
    assert.equal(db.raw.prepare('SELECT typeof(data) FROM parts WHERE n=?').pluck().get(n), 'blob')
  }
})

test('a long list comes in pages', async () => {
  const t = await token()
  const ins = db.raw.prepare("INSERT INTO items VALUES('sessions', ?, ?, ?, 1, 0, 0, 'mac-1', 0, ?)")
  for (let i = 1; i <= 100; i++) ins.run(`k${i}`, i, `u${i}`, 'x'.repeat(16 * 1024))
  const page = (await call('GET', '/v1/items?space=sessions', t)).body
  assert.equal(page.more, true)
  assert.equal(page.items.length, 64)
  const rest = (await call('GET', `/v1/items?space=sessions&since=${page.items.at(-1).seq}`, t)).body
  assert.deepEqual([rest.items.length, rest.more], [36, false])
})

test('replace, delete and forget keep the byte count right', async () => {
  const t = await token()
  await save(t, 'a', 'u1', [fill(100), fill(50)])
  await save(t, 'b', 'u2', [fill(7)])
  assert.equal(bytes(), 157)
  await save(t, 'a', 'u3', [fill(10)])
  assert.equal(bytes(), 17)
  assert.equal(parts('u1'), 0)
  assert.equal((await call('DELETE', '/v1/items/sessions/a', t)).status, 200)
  assert.equal(bytes(), 7)
  assert.equal(parts('u3'), 0)
  const tomb = (await items(t, 3)).find((i) => i.key === 'a')
  assert.deepEqual([tomb.gone, tomb.size, tomb.parts, tomb.upload, tomb.head], [true, 0, 0, '', ''])
  await call('DELETE', '/v1/items/sessions/a', t)
  assert.equal(bytes(), 7)
  await call('DELETE', '/v1/items/sessions/b?forget=1', t)
  assert.equal(bytes(), 0)
  assert.deepEqual((await items(t)).map((i) => i.key), ['a'])
  await call('DELETE', '/v1/items/sessions/never', t)
  assert.equal(bytes(), 0)
  await save(t, 'a', 'u4', [fill(3)])
  assert.equal((await items(t))[0].gone, false)
})

test('a stale version changes nothing', async () => {
  const t = await token()
  await save(t, 'a', 'u1', [fill(100)], { ifSeq: 0, head: 'one' })
  const before = await items(t)
  for (const ifSeq of [0, 99]) assert.equal((await save(t, 'a', `u2-${ifSeq}`, [fill(5)], { ifSeq, head: 'two' })).status, 409)
  assert.deepEqual(await items(t), before)
  assert.equal(bytes(), 100)
  assert.equal(parts('u1'), 1)
  assert.equal(count("SELECT v FROM meta WHERE k='seq'"), 1)
  assert.equal((await save(t, 'a', 'u3', [fill(5)], { ifSeq: 1 })).status, 200)
})

test('a saved upload cannot be written again or shared', async () => {
  const t = await token()
  await save(t, 'a', 'u1', [fill(100, 1)])
  assert.equal((await put(t, 'u1', 0, fill(900, 2))).status, 409)
  assert.equal((await put(t, 'u1', 1, fill(900, 2))).status, 409)
  assert.equal((await call('POST', '/v1/items/sessions/b', t, { upload: 'u1', parts: 1 })).status, 409)
  assert.deepEqual((await call('GET', '/v1/parts/u1/0', t)).body, fill(100, 1))
  assert.equal(bytes(), 100)
  // The same commit sent twice is harmless.
  assert.equal((await call('POST', '/v1/items/sessions/a', t, { upload: 'u1', parts: 1 })).status, 200)
  assert.equal(bytes(), 100)
})

test('parts past the committed count are dropped', async () => {
  const t = await token()
  for (const n of [0, 1, 5]) await put(t, 'u1', n, fill(10))
  assert.equal((await call('POST', '/v1/items/sessions/a', t, { upload: 'u1', parts: 2 })).status, 200)
  assert.equal(parts('u1'), 2)
  assert.equal(bytes(), 20)
  assert.equal((await call('POST', '/v1/items/sessions/b', t, { upload: 'u9', parts: 1 })).status, 409)
})

test('a part is at most 1 MiB', async () => {
  const t = await token()
  assert.equal((await put(t, 'u1', 0, fill(PART_MAX))).status, 200)
  assert.equal((await put(t, 'u1', 1, fill(PART_MAX + 1))).status, 413)
  assert.equal((await put(t, 'u1', 1, fill(0))).status, 413)
  // No length header: the limit still holds.
  const body = new ReadableStream({ start: (c) => { c.enqueue(fill(PART_MAX)); c.enqueue(fill(1)); c.close() } })
  const r = await worker.fetch(new Request('http://x/v1/parts/u1/1', { method: 'PUT', headers: { authorization: `Bearer ${t}` }, body, duplex: 'half' } as RequestInit), env)
  assert.equal(r.status, 413)
  assert.equal((await call('PUT', '/v1/key', t, 'x'.repeat(70_000))).status, 413)
  assert.equal(parts('u1'), 1)
})

test('it stops at MAX_BYTES, counting the whole item', async () => {
  env.MAX_BYTES = '100'
  const t = await token()
  assert.equal((await put(t, 'u0', 0, fill(101))).status, 507)
  // Each part fits; the three together do not.
  assert.equal((await save(t, 'a', 'u1', [fill(40), fill(40), fill(40)])).status, 507)
  assert.equal(parts('u1'), 0)
  assert.equal(bytes(), 0)
  assert.equal((await save(t, 'a', 'u2', [fill(60)])).status, 200)
  assert.equal((await save(t, 'b', 'u3', [fill(20), fill(30)])).status, 507)
  assert.equal((await save(t, 'a', 'u4', [fill(40), fill(40)])).status, 200)
  assert.equal(bytes(), 80)
})

test('the first key wins', async () => {
  const t = await token()
  assert.equal((await call('GET', '/v1/me', t)).body.key, undefined)
  for (const bad of ['null', '"x"', '{}', '[1]', 'nope']) assert.equal((await call('PUT', '/v1/key', t, bad)).status, 400, bad)
  const one = { kdf: { salt: 'a' }, check: 'one' }
  assert.deepEqual((await call('PUT', '/v1/key', t, one)).body, { key: one })
  assert.deepEqual((await call('PUT', '/v1/key', t, { kdf: {}, check: 'two' })).body, { key: one })
  assert.deepEqual((await call('GET', '/v1/me', t)).body.key, one)
})

test('erase leaves nothing and signs everyone out', async () => {
  const t = await token(), u = await token('mac-2')
  await call('PUT', '/v1/key', t, { kdf: 1, check: 2 })
  await save(t, 'a', 'u1', [fill(9)])
  assert.deepEqual((await call('DELETE', '/v1/everything', t)).body, { ok: true })
  for (const table of ['items', 'parts', 'devices']) assert.equal(count(`SELECT COUNT(*) FROM ${table}`), 0)
  assert.equal((await call('GET', '/v1/me', u)).status, 401)
  const me = (await signin()).body
  assert.deepEqual([me.bytes, me.key], [0, undefined])
})

test('the sweep removes only abandoned uploads', async () => {
  const t = await token()
  await save(t, 'a', 'kept', [fill(3)])
  await put(t, 'abandoned', 0, fill(3))
  await worker.scheduled({}, env)
  assert.equal(parts('abandoned'), 1)
  deps.now = () => Date.now() + 2 * 86_400_000
  await put(t, 'fresh', 0, fill(3))
  await worker.scheduled({}, env)
  assert.deepEqual([parts('kept'), parts('abandoned'), parts('fresh')], [1, 0, 1])
})

test('odd names and numbers are refused', async () => {
  const t = await token()
  for (const path of ['/v1/parts/a%20b/0', '/v1/parts/a%2Fb/0', '/v1/parts/%E0%A4%A/0', `/v1/parts/${'a'.repeat(201)}/0`, '/v1/parts/u/1000', '/v1/parts/u/1e2', '/v1/parts/u/-1']) {
    assert.equal((await put(t, 'x', 0, fill(1))).status, 200)
    assert.equal((await call('PUT', path, t, fill(1))).status, 400, path)
  }
  for (const path of ['/v1/items/sessions/a%27%3B', '/v1/items/se%20ssions/a', '/v1/items/sessions/%ZZ']) assert.equal((await call('DELETE', path, t)).status, 400, path)
  for (const q of ['', 'space=', 'space=sessions&since=-1', 'space=sessions&since=x']) assert.equal((await call('GET', `/v1/items?${q}`, t)).status, 400, q)
  for (const b of [{ upload: 'x y', parts: 1 }, { upload: 5, parts: 1 }, { upload: 'x', parts: 0 }, { upload: 'x', parts: '1' }, { upload: 'x', parts: 1001 }, { upload: 'x', parts: 1, head: {} }, { upload: 'x', parts: 1, ifSeq: -1 }]) {
    assert.equal((await call('POST', '/v1/items/sessions/a', t, b)).status, 400, JSON.stringify(b))
  }
  assert.equal((await call('POST', '/v1/items/sessions/a', t, 'null')).status, 400)
  for (const device of [undefined, { id: '..' }, { id: 'a b' }, { id: 7 }]) {
    assert.equal((await call('POST', '/v1/signin', undefined, { idToken: await google.idToken({ email: OWNER, aud: AUD }), device })).status, 400)
  }
  assert.equal(count('SELECT COUNT(*) FROM items'), 0)
})
