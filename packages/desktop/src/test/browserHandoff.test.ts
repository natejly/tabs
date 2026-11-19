import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { botPartition, isSensitiveSite, type ChromeWebShare } from '@boathouse/protocol'
import { WEB_PARTITION } from '../shared/webUrl'
import { cookiesForSite } from '../main/webGuard'
import { handedSiteOf, isIdentitySite, markHanded } from '../renderer/src/lib/webTab'
import { handOffWith, takeBackWith, taskOf, thisPageTask, type HandOffDeps } from '../renderer/src/lib/handOff'
import { pageUpload } from '../renderer/src/lib/pageContext'
import { doneLine, tiles } from '../renderer/src/plugins/chromeimport/ownerLib'

const SRC = path.join(import.meta.dirname, '..')
const read = (...p: string[]) => fs.readFileSync(path.join(SRC, ...p), 'utf8')
const page = { url: 'https://www.travelguide.example/lisbon', title: 'Lisbon in 3 days' }

function deps(over: Partial<HandOffDeps> = {}) {
  const log: string[] = []
  const d: HandOffDeps = {
    share: async (b, u) => { log.push(`share ${b} ${u}`); return { ok: true } },
    send: async (b, t) => { log.push(`send ${b} ${t}`) },
    move: (b) => { log.push(`move ${b}`) },
    toast: (m) => { log.push(`toast ${m}`) },
    ...over,
  }
  return { d, log }
}

test('hand-off: share the one site login, hand the tab over, then post the task as the owner\'s message', async () => {
  const { d, log } = deps()
  const r = await handOffWith(d, page, 'kite', 'find a cheaper flight', true)
  assert.deepEqual(log, ['share kite https://www.travelguide.example/lisbon', 'move kite', 'send kite find a cheaper flight'], 'the tab is handed over before the task lands, so the Bot finds it')
  assert.deepEqual(r, { shared: true, task: 'find a cheaper flight' })
  assert.equal(taskOf('   '), 'Finish this for me')
})

test('sensitive-site refusal holds: no share is even attempted, whatever the caller asks', async () => {
  for (const url of ['https://www.chase.com/accounts', 'https://accounts.paypal.com/x', 'https://login.microsoftonline.com/']) {
    assert.equal(isSensitiveSite(new URL(url).hostname.replace(/^www\./, '')), true, url)
    const { d, log } = deps()
    const r = await handOffWith(d, { url }, 'kite', 'pay it', true)
    assert.equal(r.shared, false)
    assert.ok(!log.some((l) => l.startsWith('share')), url)
    assert.ok(log.some((l) => l.startsWith('send')), 'the page still goes to the Bot, signed out')
  }
})

test('no login is shared unless asked; a failed share says so and the hand-off goes on without it', async () => {
  const off = deps()
  assert.equal((await handOffWith(off.d, page, 'kite', 'x', false)).shared, false)
  assert.ok(!off.log.some((l) => l.startsWith('share')))
  const fail = deps({ share: async () => ({ ok: false, error: 'The login was not shared.' }) })
  const r = await handOffWith(fail.d, page, 'kite', 'x', true, 'Kite')
  assert.equal(r.shared, false)
  assert.ok(fail.log.includes('toast The login was not shared. Kite opens the page without your login.'))
  assert.ok(fail.log.some((l) => l.startsWith('send')))
})

test('the page goes up as untrusted web context (address and title only), the task is the message text; no password path exists', () => {
  const up = pageUpload({ title: page.title, url: page.url })!
  assert.deepEqual(up.web, { title: 'Lisbon in 3 days', url: page.url })
  assert.ok(!up.file.body.includes('password'))
  // renderer code for the hand-off, the sheets and Settings never touches a saved password or the fill
  for (const f of ['renderer/src/lib/handOff.ts', 'renderer/src/plugins/boathouse-browser/HandOffSheet.tsx', 'renderer/src/plugins/chromeimport/ChromeImportSheet.tsx', 'renderer/src/plugins/chromeimport/BrowserSettings.tsx', 'renderer/src/plugins/chromeimport/ThisPageChip.tsx', 'renderer/src/plugins/chromeimport/OwnerImport.tsx']) {
    const src = read(f)
    assert.ok(!/\.password\b|autofill\.fill|getPassword|password:/.test(src), f)
  }
  assert.match(read('renderer/src/lib/handOff.ts'), /api\.sendPrompt\(botId, text, undefined, \[ref\.id\], undefined, undefined, queue\)/, 'plain owner prompt, no forged sender')
})

test('login share: main copies only that site\'s cookies and posts nothing else', () => {
  const jar = [
    { name: 'a', value: 'v1', domain: '.travelguide.example', path: '/' },
    { name: 'b', value: 'v2', domain: 'app.travelguide.example', path: '/' },
    { name: 'c', value: 'v3', domain: 'evil-travelguide.example', path: '/' },
    { name: 'd', value: 'v4', domain: 'travelguide.example.evil.net', path: '/' },
    { name: 'e', value: 'v5', domain: '.bank.example', path: '/' },
  ]
  assert.deepEqual(cookiesForSite(jar, 'travelguide.example').map((c) => c.name), ['a', 'b'])
  const web = read('main/web.ts')
  const fn = web.slice(web.indexOf('export async function webShare'), web.indexOf('export async function webTake'))
  assert.match(fn, /cookiesForSite\(await webSession\(\)\.cookies\.get\(\{\}\), site\)/)
  assert.match(fn, /post\('\/api\/chromeimport\/web-share', \{ agentId, site, cookies: jar \}\)/)
  assert.ok(!/password|chromeOwner|logins/.test(fn), 'no saved password near the share')
})

test('a Bot reaches persist:boathouse-web only through a grant on one handed tab (main/botRelayOwner.test.ts holds the enforcement tests)', () => {
  for (const id of ['kite', 'a_1-2', 'x'.repeat(64)]) { assert.notEqual(botPartition(id), WEB_PARTITION); assert.match(botPartition(id), /^persist:bot-/) }
  for (const id of ['../boathouse-web', 'a/b', '', 'x'.repeat(65), 'boathouse-web\n']) assert.throws(() => botPartition(id), id)
  const relay = read('main/botRelay.ts')
  assert.match(relay, /session\.fromPartition\(botPartition\(agentId\)\)/)
  // The relay names the owner partition in exactly one place (the session a grant is checked against); every other session it opens is a Bot's.
  assert.equal((relay.match(/WEB_PARTITION/g) ?? []).length, 2, 'import + the one ownerSes helper')
  assert.ok(!/fromPartition\((?!botPartition|agentPartition|WEB_PARTITION)/.test(relay))
  // The one other partition is the agent-opened Preview's (`agentpreview:<id>`); the id is validated by botPartition in the same function first.
  assert.match(relay, /previewSes = \(agentId: string\) => \{ botPartition\(agentId\); return session\.fromPartition\(agentPartition\(agentId\)\) \}/)
  const shim = read('main/botRelayShim.ts')
  assert.match(shim, /grantOk\(agentId, t, targetId as string\)/) // the grant is checked every time an owner tab is reached
  assert.ok(!/WEB_PARTITION|fromPartition/.test(shim), 'the pure shim never opens a partition: main hands it the owner session')
})

test('take back: the login returns first, then only this Bot\'s share is revoked, with the toast', async () => {
  const mk = (id: string, agentId: string, agentName: string): ChromeWebShare => ({ id, agentId, agentName, site: 'travelguide.example', importedAt: 1 })
  const log: string[] = []
  const gone = await takeBackWith({
    take: async (b) => { log.push(`take ${b}`) },
    shares: async (site) => { log.push(`shares ${site}`); return [mk('g1', 'kite', 'Kite'), mk('g2', 'pebble', 'Pebble')] },
    revoke: async (id) => { log.push(`revoke ${id}`) },
    toast: (m) => log.push(`toast ${m}`),
  }, 'kite', page.url)
  assert.deepEqual(log, ['take kite', 'shares travelguide.example', 'revoke g1', 'toast Kite no longer has your login for travelguide.example'])
  assert.equal(gone.length, 1)
  // nothing shared: no revoke, no toast; a failed revoke stays quiet (Settings still lists it)
  const quiet: string[] = []
  await takeBackWith({ take: async () => 0, shares: async () => [], revoke: async (id) => { quiet.push(id) }, toast: (m) => quiet.push(m) }, 'kite', page.url)
  assert.equal(quiet.length, 0)
  const failed: string[] = []
  await takeBackWith({ take: async () => 0, shares: async () => [mk('g1', 'kite', 'Kite')], revoke: async () => { throw new Error('x') }, toast: (m) => failed.push(m) }, 'kite', page.url)
  assert.equal(failed.length, 0)
  assert.match(read('renderer/src/components/tabKinds.tsx'), /takeBackLogin\(tab\.botId, at, toast, handedSiteOf\(tab\.id\)\)/, 'the Take back button goes through it')
})

test('"@this page" parses the task after the mention only', () => {
  assert.equal(thisPageTask('@this page find a cheaper flight'), 'find a cheaper flight')
  assert.equal(thisPageTask('  @ this page, book it'), 'book it')
  assert.equal(thisPageTask('@this page'), '')
  assert.equal(thisPageTask('please look at @this page'), null)
  assert.equal(thisPageTask('@this pages'), null)
})

test('import copy: counts in words', () => {
  const c = { cookies: 1860, sites: 214, passwords: 388, bookmarks: 97, history: 12400 }
  const all = { cookies: true, passwords: true, bookmarks: true, history: true }
  assert.equal(doneLine(c, all), 'Signed in on 214 sites · 388 passwords · 97 bookmarks · 12,400 pages of history')
  assert.deepEqual(tiles(c, { ...all, passwords: false, history: false }).map((t) => t.l), ['sites signed in', 'bookmarks'])
})

test('Take back revokes the handed-off site even when the Bot has navigated to another one, and asks main for that site\'s cookies', async () => {
  const mk = (id: string, site: string): ChromeWebShare => ({ id, agentId: 'kite', agentName: 'Kite', site, importedAt: 1 })
  const log: string[] = []
  const gone = await takeBackWith({
    take: async (_b, u) => { log.push(`take ${u}`) },
    shares: async (site) => { log.push(`shares ${site}`); return site === 'a.com' ? [mk('ga', 'a.com')] : [mk('gb', 'b.com')] },
    revoke: async (id) => { log.push(`revoke ${id}`); return { status: 'removed' } },
    toast: (m) => log.push(m),
  }, 'kite', 'https://b.com/redirected', 'a.com')
  assert.deepEqual(log, ['take https://a.com/', 'shares a.com', 'revoke ga', 'Kite no longer has your login for a.com'])
  assert.deepEqual(gone.map((g) => g.id), ['ga'])
  // an older hand-over with no recorded site falls back to the Bot's current address
  const old: string[] = []
  await takeBackWith({ take: async () => 0, shares: async (s) => { old.push(s); return [] }, revoke: async () => ({}) }, 'kite', 'https://b.com/x', null)
  assert.deepEqual(old, ['b.com'])
  // the site is recorded when the tab is handed over, and forgotten when it is taken back
  const m = new Map<string, string>(); const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
  markHanded('browser:kite:https://a.com/', true, st, 'a.com')
  assert.equal(handedSiteOf('browser:kite:https://a.com/', st), 'a.com')
  markHanded('browser:kite:https://a.com/', false, st)
  assert.equal(handedSiteOf('browser:kite:https://a.com/', st), null)
  assert.match(read('renderer/src/components/tabKinds.tsx'), /handedSiteOf\(tab\.id\)/)
})

test('a revoke that is still pending says so instead of claiming the login is gone', async () => {
  const log: string[] = []
  const share: ChromeWebShare = { id: 'g', agentId: 'kite', agentName: 'Kite', site: 'a.com', importedAt: 1 }
  await takeBackWith({ take: async () => 0, shares: async () => [share], revoke: async () => ({ status: 'pending' }), toast: (m) => log.push(m) }, 'kite', 'https://a.com/', 'a.com')
  assert.deepEqual(log, ['Your login for a.com will be removed when Kite\u2019s browser is back'])
  for (const f of ['renderer/src/components/WebTab.tsx', 'renderer/src/plugins/chromeimport/BrowserSettings.tsx']) assert.match(read(f), /status === 'pending'/, f)
})

test('hand-off: if the task cannot be sent, the login just shared is revoked and the tab comes back', async () => {
  const revoked: string[] = []
  const { d, log } = deps({ send: async () => { throw new Error('offline') }, unshare: async (b, u) => { revoked.push(`${b} ${u}`) }, unmove: async (b) => { revoked.push(`unmove ${b}`) } })
  await assert.rejects(handOffWith(d, page, 'kite', 'x', true), /offline/)
  assert.deepEqual(revoked, ['kite https://www.travelguide.example/lisbon', 'unmove kite'])
  assert.ok(log.includes('move kite'))
  // nothing was shared: nothing to revoke
  const none = deps({ send: async () => { throw new Error('offline') }, unshare: async () => { revoked.push('again') } })
  await assert.rejects(handOffWith(none.d, page, 'kite', 'x', false))
  assert.equal(revoked.length, 2)
})

test('a busy Bot gets the hand-off task queued; "@this page" passes the Bot\'s busy state', async () => {
  let q: boolean | undefined
  await handOffWith({ share: async () => ({ ok: true }), send: async (_b, _t, _p, queue) => { q = queue } }, page, 'kite', 'x', false, 'Kite', true)
  assert.equal(q, true)
  assert.match(read('renderer/src/plugins/chromeimport/ThisPageChip.tsx'), /busy: !!bot && bot\.status !== 'idle'/)
  assert.match(read('renderer/src/lib/handOff.ts'), /api\.sendPrompt\(botId, text, undefined, \[ref\.id\], undefined, undefined, queue\)/)
})

test('only the tab that shows the page moves when it is handed to a Bot', () => {
  assert.match(read('renderer/src/components/WebTab.tsx'), /e\.url === url && tab\.id === currentPage\(\)\?\.key/)
})

test('identity-provider sites start with login sharing off; others stay on; sensitive ones are still refused', () => {
  for (const s of ['google.com', 'apple.com', 'microsoft.com', 'live.com', 'github.com', 'amazon.com', 'facebook.com', 'x.com', 'okta.com']) assert.equal(isIdentitySite(s), true, s)
  for (const s of ['travelguide.example', 'example.com', 'notgithub.com', null]) assert.equal(isIdentitySite(s), false, String(s))
  const sheet = read('renderer/src/plugins/boathouse-browser/HandOffSheet.tsx')
  assert.match(sheet, /useState\(\(\) => !isIdentitySite\(siteOfUrl\(page\.url\)\)\)/)
  assert.match(sheet, /IDENTITY_HINT\(bot\.name, site!\)/)
})
