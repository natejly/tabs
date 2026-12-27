// The Linux import against made-up profiles in a temp home: never a real browser profile or keyring.
import assert from 'node:assert/strict'
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { browserSource } from '@boathouse/protocol'
import { lookupSecret } from '@boathouse/protocol/linuxbrowser'
import { installedSources, rootOf } from './browserSources'
import { readChrome } from './chromeOwnerRead'

const home = mkdtempSync(join(tmpdir(), 'linux-import-'))
after(() => rmSync(home, { recursive: true, force: true }))
const enc = (prefix: 'v10' | 'v11', pass: string, value: string, host = '') => {
  const c = createCipheriv('aes-128-cbc', pbkdf2Sync(pass, 'saltysalt', 1, 16, 'sha1'), Buffer.alloc(16, 0x20))
  const plain = Buffer.concat([host ? createHash('sha256').update(host).digest() : Buffer.alloc(0), Buffer.from(value)])
  return Buffer.concat([Buffer.from(prefix), c.update(plain), c.final()])
}
const FUTURE = (Math.floor(Date.now() / 1000) + 86_400 + 11_644_473_600) * 1_000_000 // past 2^53, as Chrome's really are

// A made-up Chromium profile, in the snap's folder: one cookie per way Linux protects them.
const chromium = join(home, 'snap/chromium/common/chromium')
mkdirSync(join(chromium, 'Default'), { recursive: true })
writeFileSync(join(chromium, 'Local State'), '{"profile":{"info_cache":{"Default":{"name":"Made up"}}}}')
{
  const db = new DatabaseSync(join(chromium, 'Default', 'Cookies'))
  db.exec('CREATE TABLE cookies(host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite); CREATE TABLE meta(key, value); INSERT INTO meta VALUES (\'version\', \'24\')')
  const add = db.prepare("INSERT INTO cookies VALUES ('.a.example', ?, '', ?, '/', ?, 1, 1, 1)")
  add.run('plain', enc('v10', 'peanuts', 'one', '.a.example'), BigInt(FUTURE))
  add.run('empty', enc('v10', '', 'two', '.a.example'), BigInt(FUTURE))
  add.run('ring', enc('v11', 'made-up-secret', 'three', '.a.example'), BigInt(FUTURE))
  db.close()
  const login = new DatabaseSync(join(chromium, 'Default', 'Login Data'))
  login.exec('CREATE TABLE logins(origin_url, username_value, password_value, blacklisted_by_user)')
  login.prepare("INSERT INTO logins VALUES ('https://a.example/', 'sam', ?, 0)").run(enc('v11', 'made-up-secret', 'made-up-password'))
  login.close()
}
const read = (o: Parameters<typeof readChrome>[2]) => readChrome('Default', { cookies: true, passwords: true, bookmarks: false, history: false }, { source: 'chromium', root: chromium, platform: 'linux', tmp: home, ...o })

/** A stand-in for secret-tool. */
const tool = (name: string, body: string) => { const p = join(home, name); writeFileSync(p, `#!/bin/sh\n${body}\n`); chmodSync(p, 0o700); return p }

test('the keyring secret opens v11, the fixed and empty passphrases open v10', async () => {
  const found = tool('found', '[ "$1 $2 $3" = "lookup application chromium" ] && printf made-up-secret')
  const r = await read({ secret: (app) => lookupSecret(app, found) })
  assert.deepEqual(r.cookies.map((c) => c.value), ['one', 'two', 'three'])
  assert.equal(r.logins[0]?.password, 'made-up-password')
  assert.equal(r.note, undefined)
})

test('no secret-tool, no key, or a locked keyring: says which, keeps what it can, and fails a part it could not open at all', async () => {
  for (const [t, words] of [[join(home, 'absent'), /not installed.*libsecret-tools/], [tool('none', 'exit 1'), /no key for Chromium/], [tool('locked', 'echo "secret-tool: Cannot autolaunch" >&2; exit 1'), /could not be opened/]] as const) {
    const r = await read({ secret: (app) => lookupSecret(app, t) })
    assert.deepEqual(r.cookies.map((c) => c.value), ['one', 'two'])
    assert.match(r.note ?? '', words)
    assert.deepEqual(r.failed, ['passwords']) // an earlier import's passwords stay
  }
})

test('Firefox and Zen need only the Linux folders', async () => {
  const root = join(home, '.zen')
  mkdirSync(join(root, 'p1'), { recursive: true })
  writeFileSync(join(root, 'profiles.ini'), '[Profile0]\nName=Made up\nIsRelative=1\nPath=p1\n')
  mkdirSync(join(home, '.config/zen'), { recursive: true }) // an empty leftover must not hide the real one
  const db = new DatabaseSync(join(root, 'p1', 'cookies.sqlite'))
  db.exec("CREATE TABLE moz_cookies(host, name, value, path, expiry, isSecure, isHttpOnly, sameSite, originAttributes); INSERT INTO moz_cookies VALUES ('b.example','sid','made-up','/',0,1,1,0,'')")
  db.close()
  const src = browserSource('zen')!
  assert.equal(rootOf(src, home, undefined, 'linux', {}), root)
  assert.deepEqual(installedSources(home, undefined, 'linux', {}).map((s) => s.id), ['chromium', 'zen'])
  const r = await readChrome('p1', { cookies: true, passwords: false, bookmarks: false, history: false }, { source: 'zen', root, platform: 'linux', tmp: home })
  assert.deepEqual(r.cookies.map((c) => [c.host, c.value]), [['b.example', 'made-up']])
})

test('Linux roots follow XDG_CONFIG_HOME, and browsers with none are not offered', () => {
  assert.equal(rootOf(browserSource('brave')!, '/h', () => false, 'linux', { XDG_CONFIG_HOME: '/x' }), '/x/BraveSoftware/Brave-Browser')
  assert.deepEqual(installedSources('/h', () => true, 'linux', {}).map((s) => s.id), ['chrome', 'chromium', 'edge', 'brave', 'vivaldi', 'opera', 'firefox', 'zen'])
})
