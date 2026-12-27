/**
 * Tabs Cloud: a small store on the owner's own Cloudflare account, for syncing coding sessions between their computers and keeping a copy of their backups.
 * It holds sealed bytes only: the key is made from the owner's passphrase on their computer and never comes here, so neither Cloudflare nor a stolen database can read a session.
 * One owner (OWNER_EMAIL), who signs in with Google; each computer then holds its own token, which can be taken away on its own.
 * D1 only: file storage (R2) has a checkout step, and the free database is 50 times what a data folder needs.
 */
export interface Stmt { bind(...v: unknown[]): Stmt; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> }
export interface Db { prepare(sql: string): Stmt; batch(s: Stmt[]): Promise<{ meta: { changes: number }; results?: unknown[] }[]> }
export interface Env { DB: Db; /** The one Google account let in. Unset = nobody. */ OWNER_EMAIL?: string; /** The OAuth client ids Tabs signs in with, comma separated. */ GOOGLE_CLIENT_IDS?: string; MAX_BYTES?: string }

export const API = 1
/** One D1 row holds at most 2 MB. */
export const PART_MAX = 1024 * 1024
/** The free database is 500 MB; the rest is left for indexes and uploads under way. */
const MAX_BYTES = 400 * 1024 * 1024
const HEAD_MAX = 16 * 1024
const DAY = 86_400_000
const CERTS = 'https://www.googleapis.com/oauth2/v3/certs'

/** Swapped by tests. */
export const deps = { fetch: (u: string): Promise<Response> => fetch(u), now: (): number => Date.now() }

class Refused extends Error { constructor(readonly status: number, message: string) { super(message) } }
const json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

// ---- sign-in ----
type Jwk = JsonWebKey & { kid?: string }
let certs: { at: number; keys: Jwk[]; from: typeof deps.fetch } | undefined
async function googleKey(kid: string): Promise<Jwk> {
  const hit = (): Jwk | undefined => certs?.keys.find((k) => k.kid === kid)
  const age = certs?.from === deps.fetch ? deps.now() - certs.at : Infinity
  // An unknown kid refetches at most once a minute: anyone can send one without signing in.
  if (age > DAY || (!hit() && age > 60_000)) {
    try {
      const r = await deps.fetch(CERTS)
      if (!r.ok) throw new Error(`certs ${r.status}`)
      certs = { at: deps.now(), keys: ((await r.json()) as { keys: Jwk[] }).keys, from: deps.fetch }
    } catch { throw new Refused(503, 'Google\'s sign-in keys could not be read. Try again in a minute.') }
  }
  const k = hit()
  if (!k) throw new Refused(401, 'That Google sign-in was not signed by Google')
  return k
}
const unb64 = (s: string): Uint8Array<ArrayBuffer> => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i); return o }
const text = (b: Uint8Array): string => new TextDecoder().decode(b)
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The email of a Google ID token that Google signed, for this app, just now; anything else is refused. */
export async function verifyGoogle(token: string, env: Env): Promise<string> {
  const bad = new Refused(401, 'Not a Google sign-in')
  const p = token.split('.')
  if (p.length !== 3) throw bad
  let h: unknown, c: unknown, sig: Uint8Array<ArrayBuffer>
  try { h = JSON.parse(text(unb64(p[0]!))); c = JSON.parse(text(unb64(p[1]!))); sig = unb64(p[2]!) } catch { throw bad }
  if (!record(h) || !record(c) || h.alg !== 'RS256' || typeof h.kid !== 'string' || !h.kid) throw bad
  const key = await crypto.subtle.importKey('jwk', await googleKey(h.kid), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(`${p[0]}.${p[1]}`)))) throw new Refused(401, 'That Google sign-in was not signed by Google')
  const now = deps.now() / 1000
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new Refused(401, 'That sign-in is not from Google')
  if (typeof c.aud !== 'string' || !(env.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean).includes(c.aud)) throw new Refused(401, 'That Google sign-in was made for another app')
  if (typeof c.exp !== 'number' || c.exp < now || typeof c.iat !== 'number' || c.iat > now + 300) throw new Refused(401, 'That Google sign-in has expired. Try again.')
  if (typeof c.email !== 'string' || !c.email || c.email_verified !== true) throw new Refused(401, 'That Google account has no verified email')
  return c.email.toLowerCase()
}
const hash = async (s: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('')
const mint = (): string => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')

interface Device { id: string; name: string; created: number; seen: number }
async function who(req: Request, env: Env): Promise<Device> {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('authorization') ?? '')
  const d = m && (await env.DB.prepare('SELECT id, name, created, seen FROM devices WHERE token=?').bind(await hash(m[1]!)).first<Device>())
  if (!d) throw new Refused(401, 'This computer is signed out of Tabs Cloud. Sign in again.')
  if (deps.now() - d.seen > 3600_000) await env.DB.prepare('UPDATE devices SET seen=? WHERE id=?').bind(deps.now(), d.id).run() // hourly: every write counts against the free day
  return d
}

// ---- helpers ----
const meta = async <T>(env: Env, k: string): Promise<T | undefined> => (await env.DB.prepare('SELECT v FROM meta WHERE k=?').bind(k).first<{ v: T }>())?.v
const NAME = /^(?!\.+$)[\w.:-]{1,200}$/
const name = (v: unknown, what: string): string => { if (typeof v !== 'string' || !NAME.test(v)) throw new Refused(400, `Bad ${what}`); return v }
/** A name taken from the path, still percent-encoded. */
const seg = (s: string, what: string): string => { let v: string; try { v = decodeURIComponent(s) } catch { throw new Refused(400, `Bad ${what}`) } return name(v, what) }
const int = (n: unknown, what: string, max: number): number => { if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > max) throw new Refused(400, `Bad ${what}`); return n }
const digits = (s: string, what: string, max: number): number => int(/^\d{1,16}$/.test(s) ? Number(s) : NaN, what, max)
/** Never holds more than `max` in memory, whatever the sender says the length is. */
async function read(req: Request, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = new Refused(413, 'Too large')
  if (Number(req.headers.get('content-length')) > max) throw tooLarge
  const chunks: Uint8Array[] = []
  let size = 0
  const r = req.body?.getReader()
  for (let c = await r?.read(); c && !c.done; c = await r!.read()) {
    if ((size += c.value.byteLength) > max) { void r!.cancel().catch(() => {}); throw tooLarge }
    chunks.push(c.value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.byteLength }
  return out
}
const body = async (req: Request): Promise<Record<string, unknown>> => {
  const t = text(await read(req, 64 * 1024))
  let v: unknown
  try { v = JSON.parse(t) } catch { throw new Refused(400, 'Not JSON') }
  if (!record(v)) throw new Refused(400, 'Not JSON')
  return v
}
const maxOf = (env: Env): number => Number(env.MAX_BYTES) || MAX_BYTES
const FULL = 'Your Tabs Cloud is full. Keep fewer backups, or turn off one of the copies.'

// ---- part bytes ----
// D1's binding carries a BLOB as a JSON array of numbers, about 25 ms of CPU to read a full part and 50 to write one: far past the free 10 ms.
// Hex strings cost a few ms, in two halves because one string holds at most 2 MB. Node 22 (tests) lacks the native methods.
type Hex = { toHex?(): string }
const toHex = (b: Uint8Array): string => (b as Hex).toHex?.() ?? Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const fromHex = (s: string): Uint8Array<ArrayBuffer> => (Uint8Array as { fromHex?(s: string): Uint8Array<ArrayBuffer> }).fromHex?.(s) ?? Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16))
const HALF = PART_MAX / 2

// ---- routes ----
async function signin(req: Request, env: Env): Promise<Response> {
  const owner = env.OWNER_EMAIL?.trim().toLowerCase()
  if (!owner || !env.GOOGLE_CLIENT_IDS) throw new Refused(503, 'This Tabs Cloud is not set up: run its setup again.')
  const b = await body(req), d = record(b.device) ? b.device : {}
  if ((await verifyGoogle(String(b.idToken ?? ''), env)) !== owner) throw new Refused(403, 'This Tabs Cloud belongs to another Google account')
  const id = name(d.id, 'computer id'), label = (typeof d.name === 'string' ? d.name.slice(0, 80) : '') || 'Computer', token = mint(), now = deps.now()
  await env.DB.prepare('INSERT INTO devices(id, name, token, created, seen) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, token=excluded.token, seen=excluded.seen').bind(id, label, await hash(token), now, now).run()
  return json({ token, ...(await account(env)) })
}
async function account(env: Env): Promise<object> {
  const key = await meta<string>(env, 'key')
  return { api: API, bytes: (await meta<number>(env, 'bytes')) ?? 0, max: maxOf(env), devices: (await env.DB.prepare('SELECT id, name, created, seen FROM devices ORDER BY created').all<Device>()).results, ...(key ? { key: JSON.parse(key) as unknown } : {}) }
}
/** What lets a second computer check it was given the same passphrase. First one wins: replacing it would orphan everything sealed under the old one. */
async function setKey(req: Request, env: Env): Promise<Response> {
  const b = await body(req)
  if (b.kdf === undefined || b.check === undefined) throw new Refused(400, 'Bad key check')
  const v = JSON.stringify({ kdf: b.kdf, check: b.check })
  if (v.length > 2000) throw new Refused(413, 'Too large')
  await env.DB.prepare('INSERT OR IGNORE INTO meta(k, v) VALUES (\'key\', ?)').bind(v).run()
  return json({ key: JSON.parse((await meta<string>(env, 'key'))!) as unknown })
}

interface Item { key: string; seq: number; upload: string; parts: number; size: number; at: number; device: string; gone: number; head: string }
async function list(url: URL, env: Env): Promise<Response> {
  const space = name(url.searchParams.get('space'), 'space'), since = digits(url.searchParams.get('since') ?? '0', 'since', Number.MAX_SAFE_INTEGER), limit = 500
  const { results } = await env.DB.prepare('SELECT key, seq, upload, parts, size, at, device, gone, head FROM items WHERE space=? AND seq>? ORDER BY seq LIMIT ?').bind(space, since, limit).all<Item>()
  // A page also ends near 1 MB of summaries, to stay inside the free CPU time.
  let n = 0
  for (let heads = 0; n < results.length && heads < 1024 * 1024; n++) heads += results[n]!.head.length
  return json({ items: results.slice(0, n).map((i) => ({ ...i, gone: !!i.gone })), more: n < results.length || results.length === limit })
}
async function putPart(req: Request, env: Env, upload: string, n: number): Promise<Response> {
  const data = await read(req, PART_MAX)
  if (!data.byteLength) throw new Refused(413, 'That part is empty')
  if (((await meta<number>(env, 'bytes')) ?? 0) + data.byteLength > maxOf(env)) throw new Refused(507, FULL)
  // A saved upload is never written again: that would change an item behind its version and byte count.
  const r = await env.DB.prepare('INSERT OR REPLACE INTO parts(upload, n, size, at, data) SELECT ?,?,?,?,CAST(unhex(?) || unhex(?) AS BLOB) WHERE NOT EXISTS(SELECT 1 FROM items WHERE upload=?)').bind(upload, n, data.byteLength, deps.now(), toHex(data.subarray(0, HALF)), toHex(data.subarray(HALF)), upload).run()
  if (!r.meta.changes) throw new Refused(409, 'That upload is already saved')
  return json({ ok: true })
}
/** Makes an upload the item's content, all or nothing. `ifSeq` (0 = must be new) refuses to write over a version this computer has not seen. */
async function commit(req: Request, env: Env, space: string, key: string, dev: Device): Promise<Response> {
  const b = await body(req)
  const upload = name(b.upload, 'upload'), parts = int(b.parts, 'parts', 1000), head = b.head ?? ''
  const ifSeq = b.ifSeq === undefined ? undefined : int(b.ifSeq, 'version', Number.MAX_SAFE_INTEGER)
  if (!parts) throw new Refused(400, 'Bad parts')
  if (typeof head !== 'string') throw new Refused(400, 'Bad head')
  if (head.length > HEAD_MAX) throw new Refused(413, 'Too large')
  const p = (sql: string, ...v: unknown[]): Stmt => env.DB.prepare(sql).bind(...v)
  const changed = new Refused(409, 'Another computer changed this since')
  const got = (await p('SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS size FROM parts WHERE upload=? AND n<?', upload, parts).first<{ n: number; size: number }>())!
  if (got.n !== parts) throw new Refused(409, 'That upload is not complete')
  if (await p('SELECT 1 AS x FROM items WHERE upload=? AND NOT (space=? AND key=?)', upload, space, key).first()) throw new Refused(409, 'That upload belongs to another item')
  const cur = await p('SELECT seq, size FROM items WHERE space=? AND key=?', space, key).first<{ seq: number; size: number }>()
  if (ifSeq !== undefined && (cur?.seq ?? 0) !== ifSeq) throw changed
  // Checked on the whole item: each part fitting on its own says nothing about all of them.
  if (got.size > (cur?.size ?? 0) && ((await meta<number>(env, 'bytes')) ?? 0) + got.size - (cur?.size ?? 0) > maxOf(env)) {
    await p('DELETE FROM parts WHERE upload=? AND upload NOT IN (SELECT upload FROM items)', upload).run()
    throw new Refused(507, FULL)
  }
  // Asked again inside the transaction: another computer may have written since the reads above.
  const cond = '(SELECT COUNT(*) FROM parts WHERE upload=? AND n<?)=? AND NOT EXISTS(SELECT 1 FROM items WHERE upload=? AND NOT (space=? AND key=?))'
    + (ifSeq === undefined ? '' : ' AND COALESCE((SELECT seq FROM items WHERE space=? AND key=?), 0)=?')
  const cv: unknown[] = [upload, parts, parts, upload, space, key, ...(ifSeq === undefined ? [] : [space, key, ifSeq])]
  const size = '(SELECT SUM(size) FROM parts WHERE upload=? AND n<?)'
  const res = await env.DB.batch([
    p(`UPDATE meta SET v=v+${size}-COALESCE((SELECT size FROM items WHERE space=? AND key=?), 0) WHERE k='bytes' AND ${cond}`, upload, parts, space, key, ...cv),
    p(`DELETE FROM parts WHERE upload=(SELECT upload FROM items WHERE space=? AND key=?) AND upload<>? AND ${cond}`, space, key, upload, ...cv),
    p(`DELETE FROM parts WHERE upload=? AND n>=? AND ${cond}`, upload, parts, ...cv),
    p(`UPDATE meta SET v=v+1 WHERE k='seq' AND ${cond}`, ...cv),
    p(`INSERT INTO items(space, key, seq, upload, parts, size, at, device, gone, head) SELECT ?,?,(SELECT v FROM meta WHERE k='seq'),?,?,${size},?,?,0,? WHERE ${cond}
       ON CONFLICT(space, key) DO UPDATE SET seq=excluded.seq, upload=excluded.upload, parts=excluded.parts, size=excluded.size, at=excluded.at, device=excluded.device, gone=0, head=excluded.head`, space, key, upload, parts, upload, parts, deps.now(), dev.id, head, ...cv),
    p('SELECT seq FROM items WHERE space=? AND key=?', space, key),
  ])
  if (!res[4]!.meta.changes) throw changed
  return json({ seq: (res[5]!.results![0] as { seq: number }).seq })
}
/** `forget` leaves no trace; otherwise a marker stays so the other computers learn it is gone. */
async function remove(env: Env, space: string, key: string, dev: Device, forget: boolean): Promise<Response> {
  const p = (sql: string, ...v: unknown[]): Stmt => env.DB.prepare(sql).bind(...v)
  await env.DB.batch([
    p('UPDATE meta SET v=v-COALESCE((SELECT size FROM items WHERE space=? AND key=?), 0) WHERE k=\'bytes\'', space, key),
    p('DELETE FROM parts WHERE upload=(SELECT upload FROM items WHERE space=? AND key=?)', space, key),
    p('UPDATE meta SET v=v+1 WHERE k=\'seq\''),
    forget ? p('DELETE FROM items WHERE space=? AND key=?', space, key)
      : p('UPDATE items SET gone=1, head=\'\', upload=\'\', parts=0, size=0, at=?, device=?, seq=(SELECT v FROM meta WHERE k=\'seq\') WHERE space=? AND key=?', deps.now(), dev.id, space, key),
  ])
  return json({ ok: true })
}
/** Parts of an upload that never finished. */
const sweep = (env: Env): Promise<unknown> => env.DB.prepare('DELETE FROM parts WHERE at<? AND upload NOT IN (SELECT upload FROM items)').bind(deps.now() - DAY).run()

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url), s = url.pathname.split('/').filter(Boolean), m = req.method
  if (!s.length && m === 'GET') return json({ tabsCloud: API })
  if (s[0] !== 'v1') throw new Refused(404, 'Not found')
  if (s[1] === 'signin' && s.length === 2 && m === 'POST') return signin(req, env)
  const dev = await who(req, env)
  if (s[1] === 'me' && s.length === 2 && m === 'GET') return json(await account(env))
  if (s[1] === 'key' && s.length === 2 && m === 'PUT') return setKey(req, env)
  if (s[1] === 'devices' && s.length === 3 && m === 'DELETE') { await env.DB.prepare('DELETE FROM devices WHERE id=?').bind(seg(s[2]!, 'computer id')).run(); return json(await account(env)) }
  if (s[1] === 'everything' && s.length === 2 && m === 'DELETE') {
    await env.DB.batch(['DELETE FROM parts', 'DELETE FROM items', 'DELETE FROM devices', 'DELETE FROM meta WHERE k=\'key\'', 'UPDATE meta SET v=0 WHERE k=\'bytes\''].map((q) => env.DB.prepare(q)))
    return json({ ok: true })
  }
  if (s[1] === 'parts' && s.length === 4) {
    const upload = seg(s[2]!, 'upload'), n = digits(s[3]!, 'part', 999)
    if (m === 'PUT') return putPart(req, env, upload, n)
    if (m === 'GET') {
      const r = await env.DB.prepare('SELECT hex(substr(data, 1, ?)) AS a, hex(substr(data, ?)) AS b FROM parts WHERE upload=? AND n=?').bind(HALF, HALF + 1, upload, n).first<{ a: string; b: string }>()
      if (!r) throw new Refused(404, 'That version is gone')
      const a = fromHex(r.a), b = fromHex(r.b), out = new Uint8Array(a.length + b.length)
      out.set(a); out.set(b, a.length)
      return new Response(out, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
    }
  }
  if (s[1] === 'items' && s.length === 2 && m === 'GET') return list(url, env)
  if (s[1] === 'items' && s.length === 4) {
    const space = seg(s[2]!, 'space'), key = seg(s[3]!, 'key')
    if (m === 'POST') return commit(req, env, space, key, dev)
    if (m === 'DELETE') return remove(env, space, key, dev, url.searchParams.get('forget') === '1')
  }
  throw new Refused(404, 'Not found')
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try { return await handle(req, env) } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status)
      console.error(e) // Cloudflare's own log, which only the owner can read
      return json({ error: 'Tabs Cloud had a problem. If this keeps happening, today\'s free limit may be used up; it starts again at midnight UTC.' }, 500)
    }
  },
  scheduled: (_e: unknown, env: Env): Promise<unknown> => sweep(env),
}
