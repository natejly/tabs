import assert from 'node:assert/strict'
import { createCipheriv, createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { resolveChromeRoot, readProfiles } from './chromeOwnerRead'
import { deriveKey } from '@boathouse/protocol/chromecrypto'
import { sqliteRows } from '@boathouse/protocol/linuxbrowser'
import { favoriteTitle, siteName, tabSite } from '../shared/siteName'
import { bookmarksOf, cookieToDetails, iconsOf, isAuthPage, titleKey, favoritesOf, fillScript, homeSites, inlineComplete, loginInfo, loginMatches, profilesOf, rankSites, recordVisit, suggest, topSites, forgetVisit, type HistoryRow } from './chromeOwnerLogic'
import { readChrome } from './chromeOwnerRead'

const PASSWORD = 'fake-keychain-password'
const key = deriveKey(PASSWORD)
const WIN = 11_644_473_600
const usec = (s: number) => (s + WIN) * 1_000_000
const NOW_S = 1_800_000_000
const NOW = NOW_S * 1000
const enc = (plain: string, host = '', v24 = false): string => {
  const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
  const body = v24 ? Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from(plain)]) : Buffer.from(plain)
  return Buffer.concat([Buffer.from('v10'), c.update(body), c.final()]).toString('hex')
}
const sql = (db: string, s: string) => { const d = new DatabaseSync(db); try { d.exec(s) } finally { d.close() } }
const SECRET = 'SENTINEL_PASSWORD_VALUE'
/** A 1x1 PNG, hex: the fixture's favicon. */
const PNG = '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5f645400000000049454e44ae426082'

/** A fixture Chrome root in a temp dir (never the real profile). */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'bh-owner-fx-'))
  const p = join(root, 'Default')
  mkdirSync(join(p, 'Network'), { recursive: true })
  writeFileSync(join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1', user_name: 'me@example.com' }, 'Profile 2': { name: 'Work' }, 'Bad Dir': { name: 'x' } } } }))
  sql(join(p, 'Network', 'Cookies'), `CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES('version','24');
    CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER);
    INSERT INTO cookies VALUES('.github.com','sess','',X'${enc('cookie-1', '.github.com', true)}','/',${usec(NOW_S + 86400)},1,1,1);
    INSERT INTO cookies VALUES('app.notion.so','n','',X'${enc('cookie-2', 'app.notion.so', true)}','/',${usec(NOW_S + 86400)},0,0,0);
    INSERT INTO cookies VALUES('.old.com','gone','',X'${enc('x', '.old.com', true)}','/',${usec(NOW_S - 10)},1,0,1);
    INSERT INTO cookies VALUES('.bad.com','bad','',X'${enc('x', '.other.com', true)}','/',${usec(NOW_S + 86400)},1,0,1);`)
  sql(join(p, 'Login Data'), `CREATE TABLE logins(origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER);
    INSERT INTO logins VALUES('https://accounts.example.com/login','alice',X'${enc(SECRET)}',0);
    INSERT INTO logins VALUES('https://never.com/','',X'',1);
    INSERT INTO logins VALUES('ftp://x.com/','bob',X'${enc('p')}',0);`)
  writeFileSync(join(p, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'Docs', url: 'https://docs.example.com/', date_added: String(usec(NOW_S - 100)) }, { type: 'folder', children: [{ type: 'url', name: 'Evil', url: 'javascript:alert(1)' }] }] } } }))
  sql(join(p, 'History'), `CREATE TABLE urls(url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER);
    INSERT INTO urls VALUES('https://news.example.org/a','News',4,${usec(NOW_S - 3600)});
    INSERT INTO urls VALUES('https://ancient.com/','Old',1,${usec(NOW_S - 200 * 86400)});
    INSERT INTO urls VALUES('file:///etc/passwd','x',1,${usec(NOW_S - 60)});`)
  sql(join(p, 'Favicons'), `CREATE TABLE icon_mapping(id INTEGER PRIMARY KEY, page_url TEXT, icon_id INTEGER); CREATE TABLE favicon_bitmaps(id INTEGER PRIMARY KEY, icon_id INTEGER, width INTEGER, image_data BLOB);
    INSERT INTO icon_mapping VALUES(1,'https://docs.example.com/',1); INSERT INTO icon_mapping VALUES(2,'https://news.example.org/a',2); INSERT INTO icon_mapping VALUES(3,'https://unrelated.example.net/',3);
    INSERT INTO favicon_bitmaps VALUES(1,1,16,X'${PNG}'); INSERT INTO favicon_bitmaps VALUES(2,1,32,X'${PNG}'); INSERT INTO favicon_bitmaps VALUES(3,2,16,X'${PNG}'); INSERT INTO favicon_bitmaps VALUES(4,3,16,X'${PNG}');`)
  return root
}
const want = { cookies: true, passwords: true, bookmarks: true, history: true }
/** The Mac key and layout on any computer: Node's own SQLite stands in for /usr/bin/sqlite3. */
const MAC = { platform: 'darwin' as const, sqlite: sqliteRows }

test('profiles: Local State names, emails, only real profile folders', () => {
  assert.deepEqual(profilesOf(readFileSync(join(fixture(), 'Local State'), 'utf8')), [{ dir: 'Default', name: 'Person 1', email: 'me@example.com' }, { dir: 'Profile 2', name: 'Work' }])
  assert.deepEqual(profilesOf('not json'), [{ dir: 'Default', name: 'Default' }])
})

test('reader: decrypts cookies, passwords, bookmarks, history from fixture files and filters', async () => {
  const root = fixture()
  const ours = () => readdirSync(tmpdir()).filter((n) => n.startsWith('boathouse-owner-chrome-'))
  const before = new Set(ours()) // another run (or a crashed one) may have left its own copy in the shared temp dir
  let asked = 0
  const steps: string[] = []
  const r = await readChrome('Default', want, { ...MAC, root, now: () => NOW, keychain: async () => (asked++, PASSWORD) }, (s) => steps.push(s))
  assert.equal(asked, 1)
  assert.deepEqual(steps, ['cookies', 'passwords', 'bookmarks', 'history'])
  assert.deepEqual(r.cookies.map((c) => c.name).sort(), ['n', 'sess']) // expired and wrong-host-hash dropped
  assert.equal(r.skippedCookies, 1)
  assert.deepEqual(r.logins.map((l) => [l.origin, l.username, l.password]), [['https://accounts.example.com', 'alice', SECRET]])
  assert.deepEqual(r.bookmarks.map((b) => b.url), ['https://docs.example.com/'])
  assert.deepEqual(r.history.map((h) => [h.url, h.visits]), [['https://news.example.org/a', 4]]) // 90 days, web only
  assert.deepEqual(ours().filter((n) => !before.has(n)), []) // temp copies removed
  await assert.rejects(readChrome('../../etc', want, { ...MAC, root }), /not a Chrome profile/)
})

test('reader: no Keychain prompt when only bookmarks and history are wanted', async () => {
  let asked = 0
  const r = await readChrome('Default', { cookies: false, passwords: false, bookmarks: true, history: true }, { ...MAC, root: fixture(), now: () => NOW, keychain: async () => (asked++, PASSWORD) })
  assert.equal(asked, 0)
  assert.equal(r.cookies.length + r.logins.length, 0)
})

test('cookies become jar details for their own site; expired and unusable ones are skipped', () => {
  const base = { host: '.github.com', name: 'a', value: 'v', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' as const }
  const d = cookieToDetails({ ...base, expires: NOW_S + 100 }, NOW_S)!
  assert.equal(d.url, 'https://github.com/'); assert.equal(d.domain, '.github.com'); assert.equal(d.sameSite, 'lax')
  assert.equal(cookieToDetails({ ...base, expires: NOW_S - 1 }, NOW_S), null)
  assert.equal(cookieToDetails({ ...base, host: '.github.io' }, NOW_S), null) // a public suffix is no site
  assert.equal(cookieToDetails({ ...base, host: 'a b' }, NOW_S), null)
  assert.equal(cookieToDetails({ ...base, secure: false, sameSite: 'None' }, NOW_S)!.sameSite, 'unspecified')
})

test('autofill matching: https only, same host or same registrable domain, never a lookalike', () => {
  const l = { origin: 'https://accounts.example.com' }
  assert.ok(loginMatches(l, 'https://accounts.example.com/login'))
  assert.ok(loginMatches(l, 'https://www.example.com/'))
  assert.ok(!loginMatches(l, 'http://accounts.example.com/'))
  assert.ok(!loginMatches(l, 'https://evil-example.com/'))
  assert.ok(!loginMatches(l, 'https://example.com.evil.net/'))
  assert.ok(!loginMatches(l, 'https://user:pw@example.com/'))
  assert.ok(!loginMatches(l, 'not a url'))
  assert.ok(!loginMatches({ origin: 'https://a.github.io' }, 'https://b.github.io/'))
  assert.ok(loginMatches({ origin: 'https://localhost:3000' }, 'https://localhost:3000/'))
  // a router's saved password must not be offered on another address
  assert.ok(!loginMatches({ origin: 'https://192.168.1.1' }, 'https://10.0.0.1/'))
  assert.ok(!loginMatches({ origin: 'https://192.168.1.1' }, 'https://203.0.113.1/'))
  assert.ok(!loginMatches({ origin: 'https://10.0.0.1' }, 'http://127.0.0.1:8080/'))
  assert.ok(!loginMatches({ origin: 'https://192.168.1.1' }, 'https://1.1/'))
  assert.ok(loginMatches({ origin: 'https://192.168.1.1' }, 'https://192.168.1.1/login'))
})

test('what the renderer gets about a login has no password; the fill script carries it as data only', () => {
  const info = loginInfo({ id: '1', origin: 'https://www.example.com', username: 'alice', password: SECRET })
  assert.deepEqual(Object.keys(info).sort(), ['host', 'id', 'site', 'username'])
  assert.ok(!JSON.stringify(info).includes(SECRET))
  const evil = '";alert(1);//'
  const code = fillScript('u', evil)
  assert.doesNotThrow(() => new Function(code)) // still a valid program: the value is a JSON string, not code
  // run it against a tiny DOM
  const set: Record<string, string> = {}
  const input = (name: string, type?: string, form?: unknown) => ({ name, type, form, getBoundingClientRect: () => ({ width: 100, height: 20 }), isConnected: true, dispatchEvent() {}, compareDocumentPosition: () => 4 })
  const pw = input('pw', 'password', null), user = input('user', 'text', null)
  const doc = { querySelectorAll: (q: string) => (q.includes('password') ? [pw] : [user]) }
  const proto = { value: undefined }
  Object.defineProperty(proto, 'value', { set(this: { name: string }, v: string) { set[this.name] = v } })
  const out = new Function('document', 'getComputedStyle', 'HTMLInputElement', 'Event', 'Node', `return ${code}`)(doc, () => ({ visibility: 'visible' }), { prototype: proto }, class {}, { DOCUMENT_POSITION_FOLLOWING: 4 })
  assert.equal(out, 'both'); assert.deepEqual(set, { user: 'u', pw: evil })
})

test('static: passwords never reach the server or the renderer, and leave main only through the fill', () => {
  const src = readFileSync(join(import.meta.dirname, 'chromeOwner.ts'), 'utf8')
  assert.ok(!/fetch\(|from '\.\/server'|serverUrl|serverToken/.test(src), 'no server calls in chromeOwner.ts')
  const uses = src.split('\n').filter((l) => /\.password\b|fillScript\(/.test(l))
  assert.equal(uses.length, 1, uses.join('\n')) // the one fill line
  assert.ok(/executeJavaScriptInIsolatedWorld/.test(uses[0]!) || /fillScript/.test(uses[0]!))
  const preload = readFileSync(join(import.meta.dirname, '../preload/index.ts'), 'utf8')
  assert.ok(!/password'?\s*[:=]/i.test(preload.slice(preload.indexOf('chromeOwner:'))) , 'preload exposes no password field')
  const log = src.split('\n').filter((l) => /console\./.test(l))
  assert.ok(log.every((l) => /importSummary/.test(l)), 'only counts are logged')
})

test('bookmarks: web addresses only, folders flattened', () => {
  assert.deepEqual(bookmarksOf(JSON.stringify({ roots: { a: { type: 'folder', children: [{ type: 'url', name: 'x', url: 'https://x.com/' }, { type: 'url', name: 'j', url: 'javascript:1' }] } } })).map((b) => b.url), ['https://x.com/'])
})

// ---- history recording and address-bar suggestions ----
const H = (url: string, title: string, visits: number, ageH: number, imported = false): HistoryRow => ({ kind: 'visited', url, title, visits, at: NOW - ageH * 3_600_000, ...(imported ? { imported } : {}) })

test('recording: web pages only, a count per address, fragment dropped', () => {
  const h: HistoryRow[] = []
  for (const u of ['about:blank', 'file:///etc/passwd', 'javascript:1', 'data:text/html,hi', 'chrome://settings', 'https://u:p@x.com/']) assert.equal(recordVisit(h, u, 't', NOW), false, u)
  assert.equal(h.length, 0)
  assert.ok(recordVisit(h, 'https://example.com/a#top', 'Example', NOW) && recordVisit(h, 'https://example.com/a#other', 'Example 2', NOW + 5))
  assert.equal(h.length, 1); assert.equal(h[0]!.visits, 2); assert.equal(h[0]!.url, 'https://example.com/a'); assert.equal(h[0]!.title, 'Example 2')
})

test('ranking: host-prefix first, then visits and recency; bookmark wins a tie; one row per address', () => {
  const store = {
    bookmarks: [{ kind: 'bookmark' as const, title: 'Docs', url: 'https://docs.example.com/', at: NOW - 1000 }],
    history: [H('https://example.com/', 'Example', 3, 1), H('https://news.com/example-story', 'A story about example', 50, 1), H('https://docs.example.com/', 'Docs', 9, 2), H('https://other.org/', 'Other', 1, 1)],
  }
  const r = rankSites(store, 'exam', NOW, 8)
  assert.equal(r[0]!.url, 'https://example.com/') // host prefix beats a path/title match even with fewer visits
  assert.equal(r.filter((x) => x.url === 'https://docs.example.com/').length, 1)
  assert.ok(!r.some((x) => x.url === 'https://other.org/'))
  assert.equal(r.at(-1)!.url, 'https://news.com/example-story') // substring match last despite 50 visits
  assert.equal(rankSites(store, 'doc', NOW)[0]!.kind, 'bookmark')
  assert.deepEqual(rankSites(store, '   ', NOW), [])
  const many = { bookmarks: [], history: Array.from({ length: 40 }, (_, i) => H(`https://example${i}.com/`, 'e', 1, i)) }
  assert.equal(rankSites(many, 'example', NOW, 5).length, 5) // the renderer gets only what it asked for
})

test('inline completion: typed text kept, completed from the best address, never when already whole', () => {
  const rows = [{ kind: 'visited' as const, url: 'https://www.github.com/natejly', title: '', at: 1 }]
  assert.equal(inlineComplete('gith', rows), 'github.com/natejly')
  assert.equal(inlineComplete('GitH', rows), 'GitHub.com/natejly')
  assert.equal(inlineComplete('https://www.git', rows), 'https://www.github.com/natejly')
  assert.equal(inlineComplete('github.com/natejly', rows), undefined)
  assert.equal(inlineComplete('hub', rows), undefined) // only a prefix of the address completes
  assert.equal(inlineComplete('git hub', rows), undefined)
  assert.equal(inlineComplete('', rows), undefined)
  const s = suggest({ bookmarks: [], history: [H('https://github.com/', 'GitHub', 5, 1)] }, 'gi', NOW)
  assert.equal(s.inline, 'github.com'); assert.equal(s.rows.length, 1)
})

test('favorites: only direct children of the bookmarks bar, in Chrome order; folders, other and mobile bookmarks stay out', async () => {
  const root = fixture()
  const u = (name: string, url: string) => ({ type: 'url', name, url })
  writeFileSync(join(root, 'Default', 'Bookmarks'), JSON.stringify({ roots: {
    bookmark_bar: { type: 'folder', children: [u('Mail', 'https://mail.example.com/'), { type: 'folder', name: 'Work', children: [u('Wiki', 'https://wiki.example.com/')] }, u('Evil', 'javascript:alert(1)'), u('Calendar', 'https://cal.example.com/')] },
    other: { type: 'folder', children: [u('Recipes', 'https://recipes.example.com/')] },
    synced: { type: 'folder', children: [u('Phone', 'https://phone.example.com/')] },
  } }))
  const r = await readChrome('Default', { cookies: false, passwords: false, bookmarks: true, history: false }, { root, now: () => NOW })
  assert.deepEqual(r.bookmarks.map((b) => b.title), ['Mail', 'Wiki', 'Calendar', 'Recipes', 'Phone'], 'every bookmark is still searchable')
  assert.deepEqual(favoritesOf({ bookmarks: r.bookmarks }).map((b) => [b.title, b.url]), [['Mail', 'https://mail.example.com/'], ['Calendar', 'https://cal.example.com/']])
  assert.equal(favoritesOf({ bookmarks: r.bookmarks }, 1).length, 1)
  assert.deepEqual(favoritesOf({ bookmarks: [{ kind: 'bookmark', title: 'Old', url: 'https://old.example.com/', at: 0 }] }), [], 'an import from before the bar flag has no favorites until imported again')
})

test('homeSites skips addresses that are not web pages', () => {
  const r = homeSites({ bookmarks: [{ kind: 'bookmark', title: 'Bad', url: 'javascript:alert(1)', at: 1 }, { kind: 'bookmark', title: 'File', url: 'file:///etc/passwd', at: 1 }], history: [{ kind: 'visited', title: 'Chrome', url: 'chrome://settings', at: 3, visits: 1 } as HistoryRow] })
  assert.deepEqual(r, { favorites: [], recent: [] })
})

test('homeSites: first bookmarks and the latest distinct pages; nothing imported is empty', () => {
  assert.deepEqual(homeSites({ bookmarks: [], history: [] }), { favorites: [], recent: [] })
  const h = (url: string, at: number): HistoryRow => ({ kind: 'visited', title: `Page ${new URL(url).host}`, url, at, visits: 1 } as HistoryRow)
  const r = homeSites({ bookmarks: [{ kind: 'bookmark', title: 'Mail', url: 'https://mail.test/', at: 1 }], history: [h('https://mail.test/', 9), h('https://a.test/', 5), h('https://b.test/', 7)] })
  assert.deepEqual(r.favorites.map((x) => x.title), ['Mail'])
  assert.deepEqual(r.recent.map((x) => x.url), ['https://b.test/', 'https://a.test/']) // newest first, the bookmarked address is not repeated
})

test('under BOATHOUSE_E2E=1 the real Chrome folder is never used: no override means an empty temp root, an override wins', () => {
  const real = join(process.env.HOME ?? '/', 'Library', 'Application Support', 'Google', 'Chrome')
  const e2e = resolveChromeRoot({ BOATHOUSE_E2E: '1' })
  assert.ok(e2e && e2e !== real && e2e.startsWith(tmpdir()))
  assert.deepEqual(readProfiles(e2e).map((p) => p.dir), ['Default']) // the built-in empty fallback, not a real profile list
  assert.equal(readProfiles(e2e)[0]?.email, undefined)
  assert.equal(resolveChromeRoot({ BOATHOUSE_E2E: '1', BOATHOUSE_CHROME_ROOT: '/fixture' }), '/fixture')
  assert.equal(resolveChromeRoot({}), undefined)
})

test('homeSites drops sign-in and redirect pages, pages without a title, and repeats of one site and title', () => {
  const h = (url: string, title: string, at: number): HistoryRow => ({ kind: 'visited', title, url, at, visits: 1 } as HistoryRow)
  const r = homeSites({ bookmarks: [], history: [
    h('https://accounts.google.com/v3/signin/identifier?continue=https://mail.google.com', 'Sign in - Google Accounts', 9),
    h('https://example.okta.com/app/x', 'Okta', 9), h('https://login.microsoftonline.com/common/oauth2/authorize', 'Sign in', 9),
    h('https://shop.test/callback?code=1', 'Back', 9), h('https://news.test/story?return_to=%2Fhome', 'Story', 9), h('https://untitled.test/', '', 9), h('https://untitled2.test/', 'https://untitled2.test/', 9),
    h('https://mail.google.com/mail/u/0/#inbox', 'Inbox (3) - me@gmail.com - Gmail', 8), h('https://mail.google.com/mail/u/1/#inbox', 'Inbox - you@gmail.com - Gmail', 7),
    h('https://docs.test/a', 'Plan', 6),
  ] })
  assert.deepEqual(r.recent.map((x) => x.url), ['https://mail.google.com/mail/u/0/#inbox', 'https://docs.test/a'], 'one Gmail (the newest), the sign-in and redirect rows gone')
})

test('isAuthPage and titleKey', () => {
  for (const u of ['https://accounts.google.com/', 'https://x.auth0.com/u/login', 'https://site.test/login', 'https://site.test/oauth/authorize?x=1', 'https://site.test/a?continue=/b', 'https://site.test/accountchooser'] as const) assert.ok(isAuthPage(u), u)
  for (const u of ['https://site.test/blog/logging-in-tips', 'https://site.test/', 'https://docs.test/consenting-adults'] as const) assert.ok(!isAuthPage(u), u)
  assert.equal(titleKey('Inbox (3) - me@gmail.com - Gmail'), titleKey('Inbox – Gmail'))
})

test('favorite titles are the bookmark title or the site name, never an address', () => {
  assert.equal(siteName('canvas.yale.edu'), 'Canvas'); assert.equal(siteName('www.github.com'), 'GitHub'); assert.equal(siteName('www.youtube.com'), 'YouTube'); assert.equal(siteName('mail.google.com'), 'Gmail'); assert.equal(tabSite('https://www.example.co.uk/a/b?c=d'), 'Example'); assert.equal(siteName('127.0.0.1:3000'), '127.0.0.1'); assert.ok(true)
  assert.equal(favoriteTitle('Docs', 'https://docs.example.com/'), 'Docs')
  assert.equal(favoriteTitle('https://canvas.yale.edu/courses', 'https://canvas.yale.edu/courses'), 'Canvas')
  assert.equal(favoriteTitle('', 'https://notion.so/x'), 'Notion')
  const r = homeSites({ bookmarks: [{ kind: 'bookmark', title: 'canvas.yale.edu', url: 'https://canvas.yale.edu/', at: 1 }, { kind: 'bookmark', title: 'Mail', url: 'https://mail.test/', at: 1 }], history: [] })
  assert.deepEqual(r.favorites.map((x) => x.title), ['Canvas', 'Mail'])
})

test('Chrome favicons: the widest-nearest-32 PNG per wanted origin, sealed with the store; others and non-PNGs are ignored', async () => {
  const rows = [{ page_url: 'https://a.test/x', width: 16, img: PNG }, { page_url: 'https://a.test/y', width: 32, img: PNG + '00' }, { page_url: 'https://b.test/', width: 16, img: 'ffd8ffe0' }, { page_url: 'https://c.test/', width: 16, img: PNG }]
  const icons = iconsOf(rows, new Set(['https://a.test', 'https://b.test']))
  assert.deepEqual(Object.keys(icons), ['https://a.test'])
  assert.match(icons['https://a.test']!, /^data:image\/png;base64,/)
  const r = await readChrome('Default', { cookies: false, passwords: false, bookmarks: true, history: true }, { ...MAC, root: fixture(), now: () => NOW })
  assert.deepEqual(Object.keys(r.icons).sort(), ['https://docs.example.com', 'https://news.example.org'], 'only bookmarked and recent sites, not the unrelated one')
})

test('sign-in offer: siteHost allows https and loopback http only; forSite keeps only that site', async () => {
  const { siteHost, forSite, LOGIN_FORM_SCRIPT } = await import('./chromeOwnerLogic')
  assert.equal(siteHost('https://Accounts.Example.com/login'), 'accounts.example.com')
  assert.equal(siteHost('http://127.0.0.1:4000/login'), '127.0.0.1')
  assert.equal(siteHost('http://localhost/login'), 'localhost')
  for (const u of ['http://example.com/', 'https://u:p@example.com/', 'file:///etc/passwd', 'not a url', 'http://127.0.0.1.evil.com/']) assert.equal(siteHost(u), null, u)
  const ck = (host: string) => ({ host, name: 'n', value: 'v', path: '/', secure: true, httpOnly: false, sameSite: 'Lax' as const })
  const lg = (origin: string) => ({ origin })
  const r = forSite('https://login.example.com/', [ck('.example.com'), ck('www.example.com'), ck('.evil-example.com'), ck('.other.org')], [lg('https://example.com'), lg('https://evil-example.com'), lg('https://other.org')])
  assert.deepEqual(r.cookies.map((c) => c.host), ['.example.com', 'www.example.com'])
  assert.deepEqual(r.logins.map((l) => l.origin), ['https://example.com'])
  assert.deepEqual(forSite('http://example.com/', [ck('.example.com')], [lg('https://example.com')]), { cookies: [], logins: [] })
  assert.ok(!/password_value|\.value\b/.test(LOGIN_FORM_SCRIPT)) // the detector reads no field values
})

test('reader: a corrupt History or Login Data db costs that one part, not the bookmarks or the import', async () => {
  const root = fixture()
  writeFileSync(join(root, 'Default', 'History'), 'this is not a sqlite database')
  writeFileSync(join(root, 'Default', 'Login Data'), 'neither is this')
  const r = await readChrome('Default', { cookies: true, passwords: true, bookmarks: true, history: true }, { ...MAC, root, now: () => NOW, keychain: async () => PASSWORD })
  assert.ok(r.bookmarks.length > 0, 'bookmarks still read')
  assert.ok(r.cookies.length > 0, 'cookies still read')
  assert.deepEqual([r.history.length, r.logins.length], [0, 0])
  assert.deepEqual([...r.failed].sort(), ['history', 'passwords'], 'the parts that could not be read are named')
})

test('a stored import with the wrong shape never breaks the New tab or suggestions', async () => {
  const { cleanStore } = await import('./chromeOwnerLogic')
  const s = cleanStore({ importedAt: 'x', bookmarks: null, history: [{ kind: 'visited', title: 5, url: 'https://ok.example/a', at: NOW, visits: 2 }, null, 'str', { url: 7 }, { kind: 'visited', title: 'Fine', url: 'https://fine.example/', at: NOW }], logins: 'no', cookies: {}, icons: [] })
  assert.deepEqual(s.bookmarks, [])
  assert.deepEqual(s.logins, [])
  assert.equal(s.importedAt, 0)
  assert.deepEqual(s.history.map((h) => h.url), ['https://ok.example/a', 'https://fine.example/'])
  assert.equal(typeof s.history[0]!.title, 'string')
  assert.doesNotThrow(() => { homeSites(s); suggest(s, 'fi', NOW) })
  assert.deepEqual(cleanStore(null).history, [])
})

test('topSites: most visited first, one per site, no sign-in pages or untitled rows', () => {
  const h = (url: string, title: string, visits: number, at = 5): HistoryRow => ({ kind: 'visited', title, url, at, visits })
  const r = topSites({ history: [h('https://a.test/x', 'A x', 3), h('https://a.test/y', 'A y', 9), h('https://b.test/', 'B', 4), h('https://accounts.google.com/signin', 'Sign in', 99), h('https://c.test/', '', 50), h('https://d.test/', 'D', 4, 9)] }, 3)
  assert.deepEqual(r.map((x) => x.url), ['https://a.test/y', 'https://d.test/', 'https://b.test/'])
})

test('forgetVisit: removes the history row (any spelling of the address), reports whether it did', () => {
  const history: HistoryRow[] = [{ kind: 'visited', title: 'A', url: 'https://www.a.test/', at: 1, visits: 2 }, { kind: 'visited', title: 'B', url: 'https://b.test/', at: 1, visits: 1 }]
  assert.equal(forgetVisit(history, 'https://a.test'), true)
  assert.deepEqual(history.map((x) => x.title), ['B'])
  assert.equal(forgetVisit(history, 'https://nope.test/'), false)
})

test('historyList: newest first, every query word must match title or address', async () => {
  const { historyList } = await import('./chromeOwnerLogic')
  const h = (url: string, title: string, at: number) => ({ kind: 'visited' as const, url, title, at, visits: 1 })
  const history = [h('https://a.com/x', 'Alpha docs', 1), h('https://b.com/y', 'Beta docs', 3), h('https://c.com/z', 'Gamma', 2), h('ftp://nope', 'docs', 9)]
  assert.deepEqual(historyList({ history }, '').map((r) => r.url), ['https://b.com/y', 'https://c.com/z', 'https://a.com/x'])
  assert.deepEqual(historyList({ history }, 'docs beta').map((r) => r.url), ['https://b.com/y'])
})

test('per-project history: a visit is filed under the Bot whose tab made it', async () => {
  const { historyList, recordVisit: rv, topSites: top } = await import('./chromeOwnerLogic')
  const history: HistoryRow[] = []
  rv(history, 'https://a.com/', 'Alpha', 1, 'bot1'); rv(history, 'https://b.com/', 'Beta', 2, 'bot2'); rv(history, 'https://a.com/', 'Alpha', 3, 'bot2'); rv(history, 'https://c.com/', 'Gamma', 4)
  assert.deepEqual(historyList({ history }, '', 500, 'bot2').map((r) => r.url), ['https://a.com/', 'https://b.com/'])
  assert.deepEqual(historyList({ history }, '', 500, 'bot1').map((r) => r.url), ['https://a.com/'])
  assert.equal(historyList({ history }, '').length, 3)
  assert.deepEqual(top({ history }, 6, 'bot1').map((r) => r.url), ['https://a.com/'])
})
