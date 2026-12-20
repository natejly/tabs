import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createCipheriv, createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { isPublicSuffix } from '@boathouse/protocol'
import { createChrome, deriveKey, hostMatches, KEYCHAIN_DENIED, MAX_ORIGINS, siteOf, sweepTemp } from './chrome.js'
import { createExecutor, HALTED, type DaemonSettings } from './executor.js'

const SENTINEL = 'SENTINEL_COOKIE_VALUE'
const PASSWORD = 'fake-keychain-password'
const key = deriveKey(PASSWORD)
const WIN = 11_644_473_600
const usec = (unixS: number) => (unixS + WIN) * 1_000_000
const NOW_S = 1_800_000_000

const enc = (plain: string, host: string, version: number): string => {
  const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
  const body = version >= 24 ? Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from(plain)]) : Buffer.from(plain)
  return Buffer.concat([Buffer.from('v10'), c.update(body), c.final()]).toString('hex')
}
type C = { host: string; name: string; value?: string; hex?: string; expires?: number; secure?: number; httpOnly?: number; samesite?: number; used?: number }

/** A fixture Chrome profile root: `<root>/Local State` and `<root>/Default/Network/Cookies`, built with the real sqlite3. */
function fixture(cookies: C[], version = 24, profile = 'Default', olderLayout = false) {
  const root = mkdtempSync(join(tmpdir(), 'gb-chrome-fx-'))
  const dir = olderLayout ? join(root, profile) : join(root, profile, 'Network')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1' }, 'Profile 1': { name: 'Work' } } } }))
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`
  const sql = [
    'CREATE TABLE meta(key TEXT, value TEXT);', `INSERT INTO meta VALUES('version','${version}');`,
    'CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, last_access_utc INTEGER);',
    ...cookies.map((c) => `INSERT INTO cookies VALUES(${q(c.host)},${q(c.name)},${q(c.value ?? '')},${c.hex ? `X'${c.hex}'` : "X''"},'/',${c.expires === undefined ? usec(NOW_S + 86_400) : c.expires === 0 ? 0 : usec(c.expires)},${c.secure ?? 1},${c.httpOnly ?? 0},${c.samesite ?? 1},${usec(c.used ?? NOW_S - 3600)});`),
  ].join('\n')
  execFileSync('/usr/bin/sqlite3', [join(dir, 'Cookies')], { input: sql })
  return { root, db: join(dir, 'Cookies') }
}
const tmpLeft = () => readdirSync(tmpdir()).filter((n) => n.startsWith('boathouse-chrome-'))
const chromeOf = (root: string, extra: Partial<Parameters<typeof createChrome>[0]> = {}) => createChrome({ root, keychain: async () => PASSWORD, now: () => NOW_S * 1000, ...extra })
const darwin = { skip: process.platform !== 'darwin' }

const BASE: C[] = [
  { host: '.github.com', name: 'a', hex: enc(SENTINEL + '-1', '.github.com', 24) },
  { host: 'api.github.com', name: 'b', hex: enc(SENTINEL + '-2', 'api.github.com', 24), used: NOW_S - 60 },
  { host: 'github.com', name: 'c', hex: enc(SENTINEL + '-3', 'github.com', 24), httpOnly: 1, samesite: 2 },
  { host: 'evil-github.com', name: 'x', hex: enc('no', 'evil-github.com', 24) },
  { host: 'notgithub.com', name: 'y', hex: enc('no', 'notgithub.com', 24) },
  { host: '.notion.so', name: 'n', hex: enc('nv', '.notion.so', 24) },
]

test('siteOf and hostMatches: eTLD+1 grouping, no substring matches', () => {
  assert.equal(siteOf('.api.github.com'), 'github.com')
  assert.equal(siteOf('foo.bar.co.uk'), 'bar.co.uk')
  assert.equal(siteOf('me.github.io'), 'me.github.io')
  assert.equal(siteOf('localhost'), 'localhost')
  assert.equal(siteOf('127.0.0.1'), '127.0.0.1')
  assert.ok(hostMatches('.github.com', 'github.com') && hostMatches('api.github.com', 'github.com'))
  assert.ok(!hostMatches('evil-github.com', 'github.com') && !hostMatches('notgithub.com', 'github.com') && !hostMatches('github.com.evil.io', 'github.com'))
})

test('origins: groups subdomains with counts and hosts, reads no value and never asks the Keychain', darwin, async () => {
  const f = fixture(BASE)
  let asked = 0
  const r = await chromeOf(f.root, { keychain: async () => (asked++, PASSWORD) }).origins()
  assert.equal(asked, 0)
  const gh = r.origins.find((o) => o.site === 'github.com')!
  assert.equal(gh.cookies, 3)
  assert.deepEqual(gh.hosts.sort(), ['api.github.com', 'github.com'])
  assert.equal(gh.lastUsed, (NOW_S - 60) * 1000)
  assert.deepEqual(r.origins.map((o) => o.site).sort(), ['evil-github.com', 'github.com', 'notgithub.com', 'notion.so'])
  assert.deepEqual(r.profiles, [{ dir: 'Default', name: 'Person 1' }, { dir: 'Profile 1', name: 'Work' }])
  assert.ok(!JSON.stringify(r).includes(SENTINEL))
  assert.deepEqual(tmpLeft(), [])
})

test('cookies: only the requested sites; v10 + v24 host hash round trip; attributes map', darwin, async () => {
  const f = fixture(BASE)
  const r = await chromeOf(f.root).cookies(['github.com'])
  assert.deepEqual(r.cookies.map((c) => c.name).sort(), ['a', 'b', 'c'])
  const c = r.cookies.find((x) => x.name === 'c')!
  assert.deepEqual(c, { host: 'github.com', name: 'c', value: SENTINEL + '-3', path: '/', secure: true, httpOnly: true, sameSite: 'Strict', expires: NOW_S + 86_400 })
  assert.equal(r.cookies.find((x) => x.name === 'a')!.sameSite, 'Lax')
  assert.deepEqual(r.skipped, {})
})

test('decrypt: DB version < 24 has no host hash; plaintext value column is used when encrypted_value is empty', darwin, async () => {
  const f = fixture([{ host: '.a.com', name: 'old', hex: enc('oldvalue', '.a.com', 23) }, { host: '.a.com', name: 'plain', value: 'plainvalue' }], 23)
  const r = await chromeOf(f.root).cookies(['a.com'])
  assert.deepEqual(Object.fromEntries(r.cookies.map((c) => [c.name, c.value])), { old: 'oldvalue', plain: 'plainvalue' })
})

test('decrypt: wrong host hash, v11, bad padding and empty values are skipped and counted', darwin, async () => {
  const f = fixture([
    { host: '.a.com', name: 'hash', hex: enc('v', '.other.com', 24) }, // hash of another host
    { host: '.a.com', name: 'v11', hex: Buffer.concat([Buffer.from('v11'), Buffer.alloc(32, 1)]).toString('hex') },
    { host: '.a.com', name: 'pad', hex: Buffer.concat([Buffer.from('v10'), Buffer.alloc(32, 7)]).toString('hex') },
    { host: '.a.com', name: 'empty' },
    { host: '.a.com', name: 'ok', hex: enc('fine', '.a.com', 24) },
  ])
  const r = await chromeOf(f.root).cookies(['a.com'])
  assert.deepEqual(r.cookies.map((c) => c.name), ['ok'])
  assert.deepEqual(r.skipped, { 'a.com': 4 })
})

test('time: session cookies have no expiry, future keep it, already-expired are dropped', darwin, async () => {
  const f = fixture([
    { host: '.a.com', name: 'session', hex: enc('s', '.a.com', 24), expires: 0 },
    { host: '.a.com', name: 'future', hex: enc('f', '.a.com', 24), expires: NOW_S + 1000 },
    { host: '.a.com', name: 'gone', hex: enc('g', '.a.com', 24), expires: NOW_S - 1000 },
  ])
  const r = await chromeOf(f.root).cookies(['a.com'])
  const by = Object.fromEntries(r.cookies.map((c) => [c.name, c.expires]))
  assert.deepEqual(by, { session: undefined, future: NOW_S + 1000 })
  assert.deepEqual(r.skipped, {})
})

test('older layout (<profile>/Cookies) and a second profile are found; a bad profile name is refused', darwin, async () => {
  const f = fixture([{ host: '.a.com', name: 'k', hex: enc('v', '.a.com', 24) }], 24, 'Profile 1', true)
  assert.equal((await chromeOf(f.root).cookies(['a.com'], 'Profile 1')).cookies.length, 1)
  await assert.rejects(chromeOf(f.root).origins('../../etc'), /not a Chrome profile/)
  await assert.rejects(chromeOf(f.root).origins('Profile 2'), /no cookies/)
})

test('keychain denial refuses and returns nothing; limits refuse; the temp copy is always deleted', darwin, async () => {
  const f = fixture(BASE)
  await assert.rejects(chromeOf(f.root, { keychain: async () => { throw new Error('User canceled') } }).cookies(['github.com']), new RegExp(KEYCHAIN_DENIED))
  await assert.rejects(chromeOf(f.root).cookies(Array.from({ length: MAX_ORIGINS + 1 }, (_, i) => `s${i}.com`)), /At most 50/)
  await assert.rejects(chromeOf(f.root).cookies([]), /No sites/)
  const many = fixture(Array.from({ length: 5_001 }, (_, i) => ({ host: '.big.com', name: `n${i}`, value: 'x' })))
  await assert.rejects(chromeOf(many.root).cookies(['big.com']), /more than 5000/)
  await assert.rejects(chromeOf(f.root, { sqlite: async () => { throw new Error('boom') } }).origins(), /boom/)
  assert.deepEqual(tmpLeft(), [])
})

test('a -wal next to the db is copied along', darwin, async () => {
  const f = fixture(BASE)
  writeFileSync(`${f.db}-wal`, '')
  const seen: string[] = []
  await chromeOf(f.root, { sqlite: async (db) => (seen.push(existsSync(`${db}-wal`) ? 'wal' : 'nowal'), []) }).origins()
  assert.deepEqual(seen, ['wal'])
})

test('temp copy: a fresh private directory per request (0700), gone after success, failure and a crash-time sweep', darwin, async () => {
  const f = fixture(BASE)
  const mine = mkdtempSync(join(tmpdir(), 'gb-chrome-tmp-'))
  const seen: { dir: string; mode: number }[] = []
  const sqlite = async (db: string) => { const dir = join(db, '..'); seen.push({ dir, mode: statSync(dir).mode & 0o777 }); return [] }
  await chromeOf(f.root, { tmp: mine, sqlite }).origins()
  await chromeOf(f.root, { tmp: mine, sqlite }).origins()
  await assert.rejects(chromeOf(f.root, { tmp: mine, sqlite: async () => { throw new Error('boom') } }).origins(), /boom/)
  assert.equal(seen.length, 2)
  assert.notEqual(seen[0]!.dir, seen[1]!.dir, 'unique per request')
  assert.ok(seen.every((x) => x.mode === 0o700 && x.dir.startsWith(mine)))
  assert.deepEqual(readdirSync(mine), [])
  // a crash leaves a directory behind: the next start removes it (only ours, only old ones)
  for (const n of ['boathouse-chrome-old', 'boathouse-chrome-new', 'someone-else']) mkdirSync(join(mine, n))
  utimesSync(join(mine, 'boathouse-chrome-old'), 1, 1); utimesSync(join(mine, 'someone-else'), 1, 1)
  chromeOf(f.root, { tmp: mine })
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(readdirSync(mine).sort(), ['boathouse-chrome-new', 'someone-else'])
  assert.equal(await sweepTemp(mine, 0), 1)
})

test('siteOf: shared hosting and multi-part suffixes never merge unrelated sites; a bare public suffix is no site', () => {
  const cases: [string, string][] = [
    ['a.github.io', 'a.github.io'], ['x.y.github.io', 'y.github.io'], ['www.bbc.co.uk', 'bbc.co.uk'], ['bbc.co.uk', 'bbc.co.uk'], ['shop.example.com.au', 'example.com.au'],
    ['bucket1.s3.amazonaws.com', 'bucket1.s3.amazonaws.com'], ['bucket2.s3.amazonaws.com', 'bucket2.s3.amazonaws.com'], ['b.s3.us-west-2.amazonaws.com', 'b.s3.us-west-2.amazonaws.com'], ['b.s3-eu-west-1.amazonaws.com', 'b.s3-eu-west-1.amazonaws.com'],
    ['console.aws.amazon.com', 'amazon.com'], ['signin.amazonaws.com', 'amazonaws.com'], ['app1.herokuapp.com', 'app1.herokuapp.com'], ['x.blogspot.com', 'x.blogspot.com'], ['x.pages.dev', 'x.pages.dev'],
    ['mail.google.com', 'google.com'], ['.accounts.google.com', 'google.com'], ['a.b.c.example.org', 'example.org'], ['localhost', 'localhost'], ['127.0.0.1', '127.0.0.1'], ['EXAMPLE.com.', 'example.com'],
  ]
  for (const [h, want] of cases) assert.equal(siteOf(h), want, h)
  assert.notEqual(siteOf('a.github.io'), siteOf('b.github.io'))
  assert.notEqual(siteOf('one.co.uk'), siteOf('two.co.uk'))
  assert.notEqual(siteOf('x.s3.amazonaws.com'), siteOf('y.s3.amazonaws.com'))
  for (const h of ['github.io', 'co.uk', 'com.au', 's3.amazonaws.com', 's3.us-west-2.amazonaws.com', 'herokuapp.com']) assert.ok(isPublicSuffix(h), h)
  for (const h of ['github.com', 'a.github.io', 'bbc.co.uk', 'localhost', '127.0.0.1', 'amazonaws.com']) assert.ok(!isPublicSuffix(h), h)
})

test('a cookie on a public suffix is not offered, and importing a bare suffix is refused (hostMatches would sweep every tenant)', darwin, async () => {
  const f = fixture([{ host: '.github.io', name: 'bad', hex: enc('v', '.github.io', 24) }, { host: 'alice.github.io', name: 'a', hex: enc('v', 'alice.github.io', 24) }, { host: 'bob.github.io', name: 'b', hex: enc('v', 'bob.github.io', 24) }])
  const c = chromeOf(f.root)
  assert.deepEqual((await c.origins()).origins.map((o) => o.site).sort(), ['alice.github.io', 'bob.github.io'])
  await assert.rejects(c.cookies(['github.io']), /shared domain/)
  assert.deepEqual((await c.cookies(['alice.github.io'])).cookies.map((x) => x.host), ['alice.github.io'])
})

// ---- executor ----
const settings = (over: Partial<DaemonSettings> = {}): DaemonSettings => ({ localToolPermission: 'never', localRoot: tmpdir(), ...over }) as DaemonSettings
function exec(root: string, s: DaemonSettings, auditLines: unknown[]) {
  const out: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => s, send: (f) => out.push(f), audit: (e) => auditLines.push(e), chrome: chromeOf(root) })
  return { out, handle: ex.handle }
}

test('executor: chrome frames bypass the local tool permission but need the owner click, halt refuses, unknown frames are refused', darwin, async () => {
  const f = fixture(BASE)
  const audit: unknown[] = []
  const e = exec(f.root, settings(), audit)
  await e.handle({ type: 'chrome_origins', requestId: 'o', authorizedBy: 'approval' })
  await e.handle({ type: 'chrome_cookies', requestId: 'c', origins: ['github.com'], authorizedBy: 'approval' })
  const o = e.out.find((x) => x.requestId === 'o') as Extract<ResponseFrame, { type: 'chrome' }>
  const c = e.out.find((x) => x.requestId === 'c') as Extract<ResponseFrame, { type: 'chrome' }>
  assert.ok(o.origins!.length && c.cookies!.length === 3)
  // other frames still go through decide(): permission is 'never'
  await e.handle({ type: 'exec', requestId: 'x', kind: 'shell', command: 'ls', timeoutSec: 5, authorizedBy: 'approval' })
  assert.match((e.out.find((x) => x.requestId === 'x') as { reason: string }).reason, /set to Never/)
  // not the owner's click
  await e.handle({ type: 'chrome_cookies', requestId: 'n', origins: ['github.com'], authorizedBy: 'standing' })
  assert.equal(e.out.find((x) => x.requestId === 'n')!.type, 'refused')
  // unknown frame type
  await e.handle({ type: 'nope', requestId: 'u', authorizedBy: 'approval' } as unknown as RequestFrame)
  assert.equal(e.out.find((x) => x.requestId === 'u')!.type, 'refused')
  // halted
  const h = exec(f.root, settings({ halted: true }), [])
  await h.handle({ type: 'chrome_origins', requestId: 'h', authorizedBy: 'approval' })
  assert.deepEqual(h.out, [{ type: 'refused', requestId: 'h', reason: HALTED }])
})

test('executor: a Keychain denial is a refused frame with the plain message; nothing else leaks', darwin, async () => {
  const f = fixture(BASE)
  const out: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => settings(), send: (x) => out.push(x), chrome: chromeOf(f.root, { keychain: async () => { throw new Error(`secret ${SENTINEL}`) } }) })
  await ex.handle({ type: 'chrome_cookies', requestId: 'c', origins: ['github.com'], authorizedBy: 'approval' })
  assert.deepEqual(out, [{ type: 'refused', requestId: 'c', reason: KEYCHAIN_DENIED }])
  const g = createExecutor({ getSettings: () => settings(), send: (x) => out.push(x), chrome: chromeOf(f.root, { sqlite: async () => { throw new Error(`/Users/x/${SENTINEL}`) } }) })
  await g.handle({ type: 'chrome_origins', requestId: 'g', authorizedBy: 'approval' })
  assert.ok(!JSON.stringify(out).includes(SENTINEL))
})

test('executor audit: counts and site names only, never a cookie value or name', darwin, async () => {
  const f = fixture(BASE)
  const lines: unknown[] = []
  const e = exec(f.root, settings(), lines)
  await e.handle({ type: 'chrome_origins', requestId: 'o', authorizedBy: 'approval' })
  await e.handle({ type: 'chrome_cookies', requestId: 'c', origins: ['github.com'], authorizedBy: 'approval' })
  const text = JSON.stringify(lines)
  assert.ok(text.includes('github.com') && text.includes('"count":3'))
  assert.ok(!text.includes(SENTINEL) && !text.includes('"name"'), text)
})

test('the real /usr/bin/sqlite3 runner reads the fixture (no injected runner above)', darwin, async () => {
  const f = fixture(BASE)
  assert.ok(readFileSync(f.db).length > 0)
  assert.equal((await chromeOf(f.root).cookies(['notion.so'])).cookies[0]!.value, 'nv')
})

test('another Chromium browser is read from its own folder; Firefox and Safari are refused', darwin, async () => {
  const brave = fixture([{ host: '.example.org', name: 's', hex: enc('brave-secret', '.example.org', 24) }])
  const chrome = createChrome({ root: '/nonexistent', browserRoot: (id) => (id === 'brave' ? brave.root : '/nonexistent'), keychain: async () => PASSWORD, now: () => NOW_S * 1000 })
  assert.deepEqual((await chrome.origins('Default', 'brave')).origins.map((o) => o.site), ['example.org'])
  assert.equal((await chrome.cookies(['example.org'], 'Default', 'brave')).cookies[0]?.value, 'brave-secret')
  await assert.rejects(chrome.origins('Default', 'firefox'), /cannot be imported/)
})
