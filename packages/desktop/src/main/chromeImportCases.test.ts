// The awkward imports, against made-up profiles in a temp folder: never a real browser profile or keyring.
import assert from 'node:assert/strict'
import { createCipheriv, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { browserSource } from '@boathouse/protocol'
import { installedSources, rootOf } from './browserSources'
import { peekChrome, readChrome } from './chromeOwnerRead'
import { searchEngineOf } from './chromeOwnerLogic'

const home = mkdtempSync(join(tmpdir(), 'import-cases-'))
after(() => rmSync(home, { recursive: true, force: true }))
const WIN = 11_644_473_600
const now = Math.floor(Date.now() / 1000)
const usec = (s: number) => BigInt(s + WIN) * 1_000_000n
const enc = (prefix: string, v: string) => { const c = createCipheriv('aes-128-cbc', pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1'), Buffer.alloc(16, 0x20)); return Buffer.concat([Buffer.from(prefix), c.update(v), c.final()]) }

function profile(name: string, cookie: Buffer, history = 3): string {
  const root = join(home, name), p = join(root, 'Default')
  mkdirSync(p, { recursive: true })
  const c = new DatabaseSync(join(p, 'Cookies'))
  c.exec('CREATE TABLE cookies(host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite)')
  c.prepare("INSERT INTO cookies VALUES('.a.example', 'sid', '', ?, '/', ?, 1, 1, 1)").run(cookie, usec(now + 86_400))
  c.close()
  const h = new DatabaseSync(join(p, 'History'))
  h.exec('CREATE TABLE urls(url, title, visit_count, last_visit_time)')
  const add = h.prepare('INSERT INTO urls VALUES(?, ?, 1, ?)')
  h.exec('BEGIN')
  for (let i = 0; i < history; i++) add.run(`https://h.example/${i}`, `Page ${i}`, usec(now - i))
  h.exec('COMMIT')
  h.close()
  writeFileSync(join(p, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { children: [{ type: 'url', name: 'A', url: 'https://a.example/' }] } } }))
  writeFileSync(join(p, 'Preferences'), JSON.stringify({ default_search_provider_data: { template_url_data: { url: 'https://duckduckgo.com/?q={searchTerms}' } } }))
  return root
}
const all = { cookies: true, passwords: true, bookmarks: true, history: true }
const linux = (root: string) => ({ source: 'chromium' as const, root, platform: 'linux' as const, tmp: home, secret: async () => ({ state: 'missing' as const }) })

test('counts before importing, with no key asked for; history is capped like the import', async () => {
  const root = profile('peek', enc('v10', 'v'), 6000)
  const o = { ...linux(root), secret: async () => { throw new Error('the keyring must not be asked') } }
  assert.deepEqual(await peekChrome('Default', o), { cookies: 1, bookmarks: 1, history: 5000 })
  assert.equal((await readChrome('Default', all, linux(root))).history.length, 5000)
})

test('a browser that holds its database locked does not stop the import', async () => {
  const root = profile('locked', enc('v10', 'v'))
  const held = new DatabaseSync(join(root, 'Default', 'History'))
  held.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE')
  try {
    const r = await readChrome('Default', all, linux(root))
    assert.deepEqual([r.history.length, r.failed.includes('history')], [3, false])
  } finally { held.close() }
})

test('a damaged Bookmarks file is reported, not read as no bookmarks', async () => {
  const root = profile('damaged', enc('v10', 'v'))
  writeFileSync(join(root, 'Default', 'Bookmarks'), '{"roots": {')
  const r = await readChrome('Default', all, linux(root))
  assert.ok(r.failed.includes('bookmarks'))
  assert.equal(r.history.length, 3, 'the rest still comes over')
})

test('a cookie format Tabs cannot open is counted as such and fails the part', async () => {
  const r = await readChrome('Default', all, linux(profile('v20', enc('v20', 'v'))))
  assert.deepEqual([r.cookies.length, r.unsupported, r.failed.includes('cookies')], [0, 1, true])
})

test('the default search engine comes from Preferences when Tabs has it', async () => {
  assert.equal((await readChrome('Default', all, linux(profile('engine', enc('v10', 'v'))))).searchEngine, 'duckduckgo')
  assert.equal(searchEngineOf('{"default_search_provider_data":{"template_url_data":{"url":"{google:baseURL}search?q={searchTerms}"}}}'), 'google')
  assert.equal(searchEngineOf('{"default_search_provider_data":{"template_url_data":{"url":"https://unknown.example/?q="}}}'), undefined)
  assert.equal(searchEngineOf('nonsense'), undefined)
})

test('Windows: browsers are found, bookmarks and history come over, sign-ins are said to be locked', async () => {
  const local = join(home, 'local'), roaming = join(home, 'roaming'), env = { LOCALAPPDATA: local, APPDATA: roaming }
  mkdirSync(join(local, 'Microsoft/Edge/User Data'), { recursive: true })
  mkdirSync(join(roaming, 'Mozilla/Firefox'), { recursive: true })
  writeFileSync(join(local, 'Microsoft/Edge/User Data/Local State'), '{}')
  writeFileSync(join(roaming, 'Mozilla/Firefox/profiles.ini'), '')
  assert.deepEqual(installedSources(home, undefined, 'win32', env).map((s) => s.id), ['edge', 'firefox'])
  assert.equal(rootOf(browserSource('chrome')!, home, undefined, 'win32', env), join(local, 'Google/Chrome/User Data'))
  const r = await readChrome('Default', all, { ...linux(profile('win', enc('v10', 'v'))), platform: 'win32', secret: undefined, keychain: async () => { throw new Error('no keychain on Windows') } })
  assert.deepEqual([r.cookies.length, r.logins.length, r.bookmarks.length, r.history.length], [0, 0, 1, 3])
  assert.match(r.note ?? '', /On Windows, Chromium locks sign-ins/)
})

test('Linux: Vivaldi and Opera are found in their own folders', () => {
  const at = (r: string) => (p: string) => p.startsWith(r)
  assert.deepEqual(installedSources('/h', at('/h/.config/vivaldi'), 'linux', {}).map((s) => s.id), ['vivaldi'])
  assert.deepEqual(installedSources('/h', at('/h/snap/opera'), 'linux', {}).map((s) => s.id), ['opera'])
})
