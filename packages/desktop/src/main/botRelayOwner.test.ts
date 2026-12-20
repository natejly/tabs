import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownerTabDenied } from '@boathouse/protocol'
import { BotShim, navAllowed, type BotWc, type ShimHost } from './botRelayShim'
import { HANDED_NO_FILL, isGuestHanded, setGuestHanded } from './handedGuests'

// A Bot may drive a tab of the owner's own session only under a grant: per tab and Bot, held to one site, never a bank, no cookie or storage reach.
const OWNER = { name: 'owner' }
const BOT_A = { name: 'bot-a' }
let nextId = 100
type FakeWc = BotWc & { url: string; title: string; dead: boolean; sent: [string, object | undefined][]; detached: number; locked: ((u: string) => boolean) | null }
const owner = (url: string, title = 'Owner page'): FakeWc => {
  const w: FakeWc = {
    id: nextId++, session: OWNER, url, title, dead: false, sent: [], detached: 0, locked: null,
    isDestroyed: () => w.dead, getURL: () => w.url, getTitle: () => w.title,
    debugger: { isAttached: () => true, attach() {}, detach() { w.detached++ }, async sendCommand(m: string, p?: object) { w.sent.push([m, p]); return { ran: m } } },
  }
  return w
}
function mk() {
  const jars: string[] = [], tabs: FakeWc[] = [], handed: [number, string | null][] = [], revoked: [string, string, string][] = [], opened: string[] = []
  const host: ShimHost = {
    sessionOf: (a) => (a === 'agentA' ? BOT_A : { a }), openTab: async () => { throw new Error('unused') }, closeTab() {}, reveal() {},
    async checkUrl(u) { if (/127\.|localhost|169\.254/.test(u)) throw new Error('Blocked') },
    cookies: { all: async (a) => { jars.push(a); return [] }, set: async () => {} },
    ownerSession: () => OWNER, ownerTabs: () => tabs,
    lockNav: (w, allow) => { (w as FakeWc).locked = allow; return () => { (w as FakeWc).locked = null } },
    handed: (w, a) => void handed.push([w.id, a]), revoked: (a, t, r) => void revoked.push([a, t, r]), openOwner: (_a, u) => void opened.push(u),
  }
  return { shim: new BotShim(host), jars, tabs, handed, revoked, opened }
}
const A = 'agentA', B = 'agentB'
const take = (t: ReturnType<typeof mk>, w: FakeWc, a = A) => t.shim.handle({ agentId: a, method: 'Boathouse.takeTab', params: { ownerTab: `o${w.id}`, site: new URL(w.url).hostname } }) as Promise<{ targetId: string; site: string }>
async function attach(t: ReturnType<typeof mk>, targetId: string, a = A) { return (await t.shim.handle({ agentId: a, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }).sessionId }

test('grant check: no grant, no access; a grant is per tab and per Bot; the list names only what is handed', async () => {
  const t = mk(); const w = owner('https://shop.example.com/cart'); t.tabs.push(w)
  const infos = async (a: string) => (await t.shim.handle({ agentId: a, method: 'Target.getTargets' }) as { targetInfos: { targetId: string; owner?: boolean }[] }).targetInfos
  assert.deepEqual(await infos(A), [], 'an owner tab is not a Bot tab until handed')
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId: `t${w.id}` } }), /No such tab/)
  const r = await take(t, w)
  assert.deepEqual([r.targetId, r.site], [`t${w.id}`, 'example.com'])
  assert.deepEqual((await infos(A)).map((x) => [x.targetId, x.owner]), [[`t${w.id}`, true]])
  assert.deepEqual(await infos(B), [], 'another Bot sees nothing')
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Target.attachToTarget', params: { targetId: `t${w.id}` } }), /No such tab/)
  await assert.rejects(take(t, w, B), /Another Bot is driving/)
  const sid = await attach(t, r.targetId)
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId: sid, params: { expression: '1+1' } }), { ran: 'Runtime.evaluate' })
  assert.deepEqual(t.handed, [[w.id, A]])
  // other sessions' ids never help: the grant is checked on every command
  t.shim.revokeGuest(w.id, 'taken-back')
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId: sid, params: { expression: '2' } }), /No such session|No such tab|not handed/)
  assert.equal(w.detached, 1)
  assert.deepEqual(t.handed.at(-1), [w.id, null])
  assert.deepEqual(t.revoked, [[A, `t${w.id}`, 'taken-back']])
})

test('the tab must be a website tab of the owner session: unknown ids, other sessions, blank and non-http pages are refused', async () => {
  const t = mk()
  const blank = owner('about:blank'), file = owner('file:///etc/passwd'), foreign = owner('https://example.com/'); foreign.session = { other: 1 }
  t.tabs.push(blank, file, foreign)
  for (const w of [blank, file, foreign]) await assert.rejects(take(t, w), /No such tab|website tab/)
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.takeTab', params: { ownerTab: 'o99999' } }), /No such tab/)
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.takeTab', params: { ownerTab: '../x' } }), /No such tab/)
})

test('sec-1-03: a takeover is bound to the site on the card: a tab that moved, or a call without a site, is refused', async () => {
  const t = mk(); const w = owner('https://docs.example.com/page'); t.tabs.push(w)
  const call = (params: object) => t.shim.handle({ agentId: A, method: 'Boathouse.takeTab', params: { ownerTab: `o${w.id}`, ...params } })
  await assert.rejects(call({}), /no longer on the site/)
  await assert.rejects(call({ site: '' }), /no longer on the site/)
  await assert.rejects(call({ site: 'docs.example.com', ownerTab: 5 }), /No such tab/)
  w.url = 'https://mail.example.com/inbox' // signed in to mail in the same tab while the card waited
  await assert.rejects(call({ site: 'docs.example.com' }), /no longer on the site/)
  await assert.rejects(call({ site: 'example.com' }), /no longer on the site/, 'the card named a host, not its registrable domain')
  assert.deepEqual(t.handed, [])
  await call({ site: 'MAIL.example.com.' }) // case and a trailing dot are the same host
  assert.deepEqual(t.handed, [[w.id, A]])
})

test('banks and money sites are never handed over, in any spelling', async () => {
  const t = mk()
  for (const u of ['https://www.chase.com/accounts', 'https://paypal.com/myaccount', 'https://login.bankofamerica.com/']) { const w = owner(u); t.tabs.push(w); await assert.rejects(take(t, w), /never handed to a Bot/, u) }
  assert.deepEqual(t.handed, [])
})

test('navigation: any website is allowed in a handed tab (owner\'s choice); banks, money sites and non-websites are not, and ending up on one ends the hand-over', async () => {
  const t = mk(); const w = owner('https://app.example.com/inbox'); t.tabs.push(w)
  const { targetId } = await take(t, w); const sid = await attach(t, targetId)
  assert.ok(w.locked)
  for (const url of ['https://www.example.com/settings', 'https://other.test/', 'https://example.com.evil.test/'])
    assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Page.navigate', sessionId: sid, params: { url } }), { ran: 'Page.navigate' }, url)
  for (const url of ['https://www.chase.com/accounts', 'https://accounts.paypal.com/x', 'javascript:alert(1)', 'file:///etc/passwd'])
    await assert.rejects(t.shim.handle({ agentId: A, method: 'Page.navigate', sessionId: sid, params: { url } }), /cannot go to|Blocked|not allowed|private/i, url)
  assert.equal(w.locked!('https://other.test/'), true)
  assert.equal(w.locked!('https://login.example.com/'), true)
  assert.equal(w.locked!('https://www.chase.com/'), false)
  assert.equal(navAllowed('about:blank'), true)
  // a page that slipped onto a bank (history, a missed redirect) ends the grant on the next command, before anything is read
  w.url = 'https://www.chase.com/'
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId: sid, params: { expression: 'document.title' } }), /not handed to you|No such/)
  assert.deepEqual(t.revoked.at(-1), [A, targetId, 'sensitive-site'])
})

test('no cookie or storage reach on an owner tab, and no opening or closing tabs', async () => {
  const t = mk(); const w = owner('https://example.com/'); t.tabs.push(w)
  const { targetId } = await take(t, w); const sid = await attach(t, targetId)
  const n = w.sent.length
  // Storage.getCookies / setCookies are answered from the Bot's OWN session (host.cookies, keyed by the Bot), never from a tab: they cannot reach the owner jar.
  for (const m of ['Network.getAllCookies', 'Network.getCookies', 'Storage.clearDataForOrigin', 'DOMStorage.getDOMStorageItems', 'IndexedDB.requestData', 'Fetch.enable', 'Page.printToPDF', 'Browser.close']) {
    await assert.rejects(t.shim.handle({ agentId: A, method: m, sessionId: sid, params: {} }), /not available|not carried|is not available/, m)
  }
  for (const expression of ['document.cookie', 'localStorage.getItem("t")', 'sessionStorage', 'indexedDB.databases()', 'cookieStore.getAll()', 'caches.keys()']) {
    await assert.rejects(t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId: sid, params: { expression } }), /cookies or storage/, expression)
  }
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Runtime.callFunctionOn', sessionId: sid, params: { functionDeclaration: 'function(){return document.cookie}' } }), /cookies or storage/)
  assert.equal(w.sent.length, n, 'nothing reached the page')
  await t.shim.handle({ agentId: A, method: 'Storage.getCookies', sessionId: sid }); assert.deepEqual(t.jars, [A], 'the cookie call reads the Bot jar for this Bot only')
  assert.equal(ownerTabDenied('Runtime.evaluate', { expression: '(' + 'x'.repeat(10) + ')' }), null, 'ordinary page scripts still run')
  assert.equal(ownerTabDenied('Accessibility.getFullAXTree'), null)
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Target.closeTarget', params: { targetId } }), /not yours to close/)
})

test('the owner closing the tab, Stop (release all), give and a dropped relay all end the grant; give is not echoed to the server', async () => {
  const t = mk(); const w1 = owner('https://one.example.com/'), w2 = owner('https://two.example.org/'), w3 = owner('https://three.example.net/'); t.tabs.push(w1, w2, w3)
  await take(t, w1); await take(t, w2); await take(t, w3)
  t.shim.forget(w1); assert.equal(t.revoked.at(-1)![2], 'closed')
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.releaseAll' }), { released: 2 })
  assert.deepEqual(t.shim.handedTabs(), [])
  await take(t, w1)
  const before = t.revoked.length
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.giveTab', params: { targetId: `t${w1.id}` } }), { ok: true })
  assert.equal(t.revoked.length, before, 'the Bot gave it itself: no event')
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.giveTab', params: { targetId: `t${w1.id}` } }), /not handed to you/)
  await take(t, w2); t.shim.revokeAllGrants('relay-closed'); assert.deepEqual(t.shim.handedTabs(), [])
})

test('ownerTabs gives title and address only, and says who has a tab; openOwner needs a public website', async () => {
  const t = mk(); const w = owner('https://example.com/a?token=1', 'Mail'); const x = owner('https://other.example.org/', 'Docs'); t.tabs.push(w, x, owner('about:blank'))
  await take(t, w)
  const r = await t.shim.handle({ agentId: A, method: 'Boathouse.ownerTabs' }) as { tabs: Record<string, unknown>[] }
  assert.deepEqual(r.tabs.map((x) => Object.keys(x).sort()), [['handedTo', 'id', 'title', 'url'], ['id', 'title', 'url']])
  assert.equal((await t.shim.handle({ agentId: B, method: 'Boathouse.ownerTabs' }) as { tabs: { handedTo?: string }[] }).tabs[0]!.handedTo, 'another Bot')
  await t.shim.handle({ agentId: A, method: 'Boathouse.openOwner', params: { url: 'https://example.com/page' } })
  assert.deepEqual(t.opened, ['https://example.com/page'])
  for (const url of ['http://127.0.0.1/', 'file:///etc/passwd', 'javascript:1', 'about:blank']) await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.openOwner', params: { url } }), /Blocked|website/, url)
})

test('parity actions: a file into a file input, dialog answers, viewport and colour-scheme emulation, console and the page state are refused on an owner tab; plain input still runs', async () => {
  const t = mk(); const w = owner('https://example.com/'); t.tabs.push(w)
  const { targetId } = await take(t, w); const sid = await attach(t, targetId)
  const n = w.sent.length
  for (const m of ['DOM.setFileInputFiles', 'Page.handleJavaScriptDialog', 'Emulation.setDeviceMetricsOverride', 'Emulation.clearDeviceMetricsOverride', 'Emulation.setEmulatedMedia']) {
    await assert.rejects(t.shim.handle({ agentId: A, method: m, sessionId: sid, params: { files: ['/etc/passwd'], accept: true } }), /not available on your tab/, m)
    assert.notEqual(ownerTabDenied(m), null, m)
  }
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.console', params: { targetId } }), /console is not available on your tab/)
  assert.equal(ownerTabDenied('Boathouse.console'), 'Boathouse.console is not available on your tab')
  assert.equal(w.sent.length, n, 'nothing reached the owner page')
  // hover, select and drag are plain input and the page's own function call; status is a read of the title and loading, never a dialog
  for (const [m, p] of [['Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 }], ['Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 1 }], ['Runtime.callFunctionOn', { functionDeclaration: 'function(){return 1}' }], ['DOM.resolveNode', {}], ['Page.getLayoutMetrics', {}]] as const) {
    assert.deepEqual(await t.shim.handle({ agentId: A, method: m, sessionId: sid, params: p }), { ran: m }, m)
  }
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.status', params: { targetId } }), { loading: false })
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Boathouse.status', params: { targetId } }), /No such tab/, 'another Bot cannot ask')
  t.shim.revokeGuest(w.id, 'taken-back')
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.status', params: { targetId } }), /No such tab|not handed/)
})

test('key commands: paste, copy and cut are refused on an owner tab too (a Bot would read or write the owner\'s clipboard); selectAll still runs', async () => {
  const t = mk(); const w = owner('https://example.com/'); t.tabs.push(w)
  const { targetId } = await take(t, w); const sid = await attach(t, targetId)
  const n = w.sent.length
  for (const commands of [['paste'], ['copy'], ['cut']]) await assert.rejects(t.shim.handle({ agentId: A, method: 'Input.dispatchKeyEvent', sessionId: sid, params: { type: 'rawKeyDown', key: 'v', modifiers: 4, commands } }), /never pastes, copies or cuts/)
  assert.equal(w.sent.length, n)
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Input.dispatchKeyEvent', sessionId: sid, params: { type: 'rawKeyDown', key: 'a', modifiers: 4, commands: ['selectAll'] } }), { ran: 'Input.dispatchKeyEvent' })
})

test('saved-password fill is unavailable while handed: the host callback marks the guest, and Take back / revoke clears it', async () => {
  // main/botRelay.ts wires `handed` to setGuestHanded; chromeOwner refuses fill, list, sign-in offer and import for a marked guest.
  const t = mk(); const w = owner('https://example.com/'); t.tabs.push(w)
  const hostHanded = (wc: BotWc, a: string | null) => setGuestHanded(wc.id, a !== null)
  const t2 = new BotShim({ ownerSession: () => OWNER, ownerTabs: () => t.tabs, lockNav: () => () => {}, handed: hostHanded, sessionOf: () => ({}), async openTab() { throw new Error('unused') }, closeTab() {}, reveal() {}, async checkUrl() {}, cookies: { all: async () => [], set: async () => {} } } as unknown as ShimHost)
  assert.equal(isGuestHanded(w.id), false)
  await t2.handle({ agentId: A, method: 'Boathouse.takeTab', params: { ownerTab: `o${w.id}`, site: 'example.com' } })
  assert.equal(isGuestHanded(w.id), true, 'the agent drives it: no saved password may be filled')
  assert.match(HANDED_NO_FILL, /Take it back/)
  t2.revokeGuest(w.id, 'taken-back')
  assert.equal(isGuestHanded(w.id), false, 'the owner has it again: their own click fills as before')
  assert.equal(isGuestHanded('x'), false)
})
