import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { CODE_PAGE_BYTES } from '@boathouse/protocol'
import { GuestNet, LINK_COOLDOWN_MS, linkCooledDown, pageWebRtcPolicy, FILE_LINK_MAX, NET_ALLOW_MAX, fileLinkPrompt, isPageHash, mayServe, pageRequestVerdict, stillNet, pageCsp, typeOf, withNetAllowed } from '../shared/htmlPage'
import { SNIPPET_CSP, MAX_SNIPPET, MAX_SNIPPET_TOTAL, parseSnippetUrl, registerSnippet, snippetHtml } from '../main/canvas'

const directives = (csp: string): Map<string, string[]> => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0]!, d.slice(1)] as const))
const LOCAL = new Set(["'self'", 'data:', 'blob:', "'unsafe-inline'", "'unsafe-eval'", "'none'"])

test('a file page without the internet: every request type stays on the page, data: and blob:', () => {
  const d = directives(pageCsp(false))
  assert.deepEqual(d.get('default-src'), ["'none'"])
  for (const k of ['script-src', 'style-src', 'img-src', 'media-src', 'font-src', 'connect-src', 'frame-src', 'worker-src', 'child-src', 'manifest-src', 'object-src']) {
    assert.ok(d.has(k), `${k} is set`)
    for (const v of d.get(k)!) assert.ok(LOCAL.has(v), `${k} allows ${v}`) // no http:, https:, ws:, * or host
  }
  assert.deepEqual(d.get('form-action'), ["'none'"])
  assert.deepEqual(d.get('base-uri'), ["'none'"])
  assert.doesNotMatch(pageCsp(false), /https?:|wss?:|\*/)
})
test('the page the owner gave the internet has no sibling files, and still no plugins or base', () => {
  const d = directives(pageCsp(true))
  assert.ok(d.get('default-src')!.includes('https:'))
  assert.deepEqual(d.get('object-src'), ["'none'"])
  assert.deepEqual(d.get('base-uri'), ["'none'"])
})
test('which responses carry a document policy is by content type, so a script or image is never mistaken for one', () => {
  for (const n of ['a.html', 'a.HTM', 'a.svg', 'a.xml']) assert.match(typeOf(n), /html|svg|xml/)
  assert.doesNotMatch(typeOf('a.pdf'), /html|svg|xml/)
})
test('the internet answers are kept by page hash, newest last, capped, and a bad entry is dropped', () => {
  const h = (n: number) => n.toString(16).padStart(64, '0')
  assert.ok(isPageHash(h(1)) && !isPageHash('abc') && !isPageHash(h(10).toUpperCase()) && !isPageHash(5))
  assert.deepEqual(withNetAllowed([h(1)], h(2), true), [h(1), h(2)])
  assert.deepEqual(withNetAllowed([h(1), h(2)], h(1), true), [h(2), h(1)])
  assert.deepEqual(withNetAllowed([h(1), h(2)], h(1), false), [h(2)])
  assert.deepEqual(withNetAllowed(['junk', h(1)], h(2), true), [h(1), h(2)])
  const many = Array.from({ length: NET_ALLOW_MAX + 5 }, (_, i) => h(i))
  assert.equal(withNetAllowed(many, h(9999), true).length, NET_ALLOW_MAX)
})

test('an html preview block is served from its own sandbox policy: scripts run, nothing goes out', () => {
  const d = directives(SNIPPET_CSP)
  assert.deepEqual(d.get('default-src'), ["'none'"])
  assert.ok(d.get('script-src')!.includes("'unsafe-inline'"))
  for (const [k, v] of d) for (const s of v) assert.ok(LOCAL.has(s), `${k} allows ${s}`)
  assert.deepEqual(d.get('connect-src'), ["'none'"])
  assert.deepEqual(d.get('frame-src'), ["'none'"])
  assert.deepEqual(d.get('form-action'), ["'none'"])
})
test('a preview block is registered once per content, refused when it is not text or too big, and only a real address resolves', () => {
  const u = registerSnippet('<p>hi</p><script>1</script>')!
  assert.match(u, /^canvas:\/\/s-[a-f0-9]{32}\/1$/)
  assert.equal(registerSnippet('<p>hi</p><script>1</script>'), u)
  assert.equal(snippetHtml(parseSnippetUrl(u)!), '<p>hi</p><script>1</script>')
  assert.equal(registerSnippet('x'.repeat(MAX_SNIPPET + 1)), null)
  for (const bad of [null, 5, {}, undefined]) assert.equal(registerSnippet(bad), null)
  for (const bad of ['canvas://s-abc/1', `${u}?x`, `${u}/..`, u.replace('/1', '/2'), u.toUpperCase()]) assert.equal(parseSnippetUrl(bad), null, bad)
  for (let i = 0; i < 120; i++) registerSnippet(`<p>${i}</p>`)
  assert.equal(snippetHtml(parseSnippetUrl(u)!), undefined) // the oldest fall out
})

// ---- the escape case: a page that read a sibling has nowhere to send it (fails if the filter, the entry-only rule or the hash check is removed) ----
const tok = 'a'.repeat(32), known = (t: string) => t === tok
const OUT = ['https://evil.test/?s=1', 'http://evil.test/', 'ws://evil.test/', 'wss://evil.test/', 'ftp://evil.test/', 'file:///etc/passwd', 'http://127.0.0.1:4000/api']
test('the session filter: a page without the internet may only reach its own scheme, data: and blob:, by any request type', () => {
  for (const u of OUT) assert.equal(pageRequestVerdict(u, false, known), 'cancel', u)
  assert.equal(pageRequestVerdict('not a url', false, known), 'cancel')
  assert.equal(pageRequestVerdict(`tabspage://${tok}/notes.md`, false, known), 'allow')
  assert.equal(pageRequestVerdict(`tabspage://${'b'.repeat(32)}/x`, false, known), 'cancel') // another page's token, or none
  assert.equal(pageRequestVerdict('tabspage://nope/x', true, known), 'cancel')
  assert.equal(pageRequestVerdict('data:text/plain,hi', false, known), 'allow')
  assert.equal(pageRequestVerdict('blob:tabspage://x/1', false, known), 'allow')
})
test('the session filter: the owner-allowed page reaches only the web, and still gets the lookup that refuses private addresses', () => {
  for (const u of ['https://a.test/', 'http://a.test/', 'ws://a.test/', 'wss://a.test/']) assert.equal(pageRequestVerdict(u, true, known), 'check', u)
  for (const u of ['ftp://a.test/', 'file:///etc/passwd']) assert.equal(pageRequestVerdict(u, true, known), 'cancel', u)
})
test('an internet page serves its entry file and nothing beside it (404 for a sibling)', () => {
  assert.equal(mayServe(true, false), false)
  assert.equal(mayServe(true, true), true)
  assert.equal(mayServe(false, false), true) // a page without the internet may read its folder: it cannot send it out
})
test('an allowed page loses the internet the moment its bytes differ, and a non-page file never flips it', () => {
  assert.equal(stillNet(true, true, true), true)
  assert.equal(stillNet(true, true, false), false)
  assert.equal(stillNet(true, false, false), true)
  assert.equal(stillNet(false, true, true), false)
})
test('a file page link out is confirmed with its whole address, and an unreadably long one is refused', () => {
  const u = 'https://evil.test/?d=' + 'x'.repeat(100)
  assert.equal(fileLinkPrompt(u)?.detail, u)
  assert.equal(fileLinkPrompt('https://evil.test/?' + 'x'.repeat(FILE_LINK_MAX)), null)
})
test('the biggest page a coding session may keep runs here, and several at once stay kept while they load', () => {
  const urls = ['a', 'b', 'c'].map((c) => registerSnippet(c.repeat(CODE_PAGE_BYTES)))
  for (const u of urls) assert.ok(u && snippetHtml(parseSnippetUrl(u)!), 'a page the server took always shows')
})
test('previews kept in main are capped in total bytes, newest kept', () => {
  const each = 'x'.repeat(MAX_SNIPPET - 100), n = Math.floor(MAX_SNIPPET_TOTAL / each.length) + 3
  const urls = Array.from({ length: n }, (_, i) => registerSnippet(`${i}${each}`)!)
  assert.equal(snippetHtml(parseSnippetUrl(urls[0]!)!), undefined)
  assert.ok(snippetHtml(parseSnippetUrl(urls[n - 1]!)!))
})

test('webrtc policy: a file page gets no UDP unless the owner gave it the internet', () => {
  assert.equal(pageWebRtcPolicy(false), 'disable_non_proxied_udp')
  assert.equal(pageWebRtcPolicy(true), 'default_public_interface_only')
})
test('after a cancel a file page may not re-prompt until the cooldown ends', () => {
  assert.equal(linkCooledDown(undefined, 5), true)
  assert.equal(linkCooledDown(1000, 1000 + LINK_COOLDOWN_MS - 1), false)
  assert.equal(linkCooledDown(1000, 1000 + LINK_COOLDOWN_MS), true)
})
test('wiring: the page code actually calls the guards (removing a call fails here)', () => {
  const src = (f: string) => readFileSync(new URL(`../main/${f}`, import.meta.url), 'utf8')
  const pages = src('htmlPages.ts'), web = src('web.ts'), dlg = src('pageDialogs.ts')
  for (const fn of ['pageRequestVerdict(', 'mayServe(', 'stillNet(', 'pageWebRtcPolicy(']) assert.ok(pages.includes(fn), `htmlPages.ts calls ${fn}`)
  assert.match(pages, /onBeforeRequest/)
  assert.match(web, /file \? pageWebRtcPolicy\(false\)/)
  assert.match(dlg, /linkCooledDown\(cancelled\.get/)
  assert.match(dlg, /cancelled\.set/)
})

test('GuestNet: a net-on page swapped for a net-off one has no network from the first moment of the swap', () => {
  const g = new GuestNet()
  assert.equal(g.allows(1), false, 'unknown guest is shut')
  assert.equal(g.allows(undefined), false)
  g.commit(1, true); assert.equal(g.allows(1), true)
  g.start(1); assert.equal(g.allows(1), false, 'shut at navigation start, before the new page commits')
  g.commit(1, false); assert.equal(g.allows(1), false)
  g.commit(1, true); g.start(1); g.commit(1, true); assert.equal(g.allows(1), true, 'reopens only on commit')
  g.drop(1); assert.equal(g.allows(1), false)
})
test('wiring: navigation start shuts the guest and the cancelled map is pruned', () => {
  const src = (f: string) => readFileSync(new URL(`../main/${f}`, import.meta.url), 'utf8')
  const pages = src('htmlPages.ts')
  assert.match(pages, /'did-start-navigation'[^\n]*shut\(\)/)
  assert.doesNotMatch(pages, /on\('will-navigate', shut\)|on\('will-redirect', shut\)/, 'a prevented navigation must not shut the guest')
  assert.match(pages, /'did-stop-loading'[^\n]*guestNet\.settle\(/)
  assert.match(pages, /guestNet\.commit\(/); assert.match(pages, /guestNet\.drop\(/); assert.match(pages, /!guestNet\.allows\(id\)/)
  const dlg = src('pageDialogs.ts')
  assert.match(dlg, /cancelled\.delete\(wc\.id\)/)
  const fl = dlg.slice(dlg.indexOf('export function confirmFileLink'))
  assert.match(fl, /noteCancelled\(wc\)/); assert.doesNotMatch(fl, /cancelled\.set\(/, 'confirmFileLink writes the map only through noteCancelled')
  const nc = dlg.slice(dlg.indexOf('export function noteCancelled'), dlg.indexOf('export function confirmFileLink'))
  assert.match(nc, /once\('destroyed'/); assert.match(nc, /cancelled\.set\(/)
})

test('wiring: popups.ts does not import pageDialogs (import cycle through web.ts); web.ts injects confirmFileLink', () => {
  const src = (f: string) => readFileSync(new URL(`../main/${f}`, import.meta.url), 'utf8')
  assert.doesNotMatch(src('popups.ts'), /from '\.\/pageDialogs'/)
  assert.doesNotMatch(src('popups.ts'), /confirmFileLink/)
  assert.match(src('popups.ts'), /o\.confirmLink\(/)
  assert.match(src('web.ts'), /installPopupHandling\([^\n]*confirmLink: confirmFileLink/)
})

test('GuestNet: a prevented navigation leaves a net-on page with its network; one that never commits gets it back', () => {
  const g = new GuestNet()
  g.commit(7, true)
  // a click on a link that web.ts prevents: will-navigate only, no did-start-navigation, so nothing runs here
  assert.equal(g.allows(7), true, 'prevented link: still has network')
  g.start(7); assert.equal(g.allows(7), false, 'a real navigation shuts it')
  g.settle(7, true, true); assert.equal(g.allows(7), false, 'still loading: stays shut')
  g.settle(7, true, false); assert.equal(g.allows(7), true, 'stopped without committing (204, failed load): the old page is back')
  g.start(7); g.commit(7, false); g.settle(7, false, false); assert.equal(g.allows(7), false, 'net-on swapped for net-off stays shut')
  g.settle(99, true, false); assert.equal(g.allows(99), false, 'unknown guest stays shut')
})
