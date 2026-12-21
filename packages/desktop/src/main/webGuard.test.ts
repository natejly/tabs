import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_CHORDS } from '../shared/appChords'
import { WEB_PARTITION, isWebNav, isWebUrl, searchUrl, webTarget } from '../shared/webUrl'
import { chromeGlobals, isGoogleSignInHost } from '../shared/chromeGlobals'
import { cookiesForSite, googleSignedIn, downloadName, chromeUA, forwardsKey, popupDecision, popupTitle, zoomedLevel, levelPercent, percentLevel, guardWebAttach, isWebPartition, jarDetails, siteOfUrl, webPopup } from './webGuard'

test('allowed and blocked top-level addresses', () => {
  for (const u of ['https://example.com/', 'http://localhost:3000/x', 'http://192.168.1.2/', 'about:blank']) assert.equal(isWebNav(u), true, u)
  for (const u of ['file:///etc/passwd', 'chrome://settings', 'devtools://devtools/bundled/x.html', 'javascript:alert(1)', 'data:text/html,hi', 'blob:https://a.com/1', 'boathouse://connect/x', 'canvas://f', 'ftp://a.com', 'https://user:pw@example.com/', 'view-source:https://a.com', 'about:srcdoc', '']) assert.equal(isWebNav(u), false, u)
  assert.equal(isWebUrl('about:blank'), false) // only a start page, never a link target
})

test('attach: preferences are overwritten, preload dropped, partition pinned; a bad first src is refused', () => {
  const prefs: Record<string, unknown> = { preload: '/x.js', preloadURL: 'file:///x', nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false }
  const params = { src: 'https://example.com', partition: 'persist:something-else' }
  assert.equal(guardWebAttach(prefs, params), true)
  assert.equal(prefs.preload, undefined); assert.equal(prefs.preloadURL, undefined)
  assert.deepEqual([prefs.nodeIntegration, prefs.contextIsolation, prefs.sandbox, prefs.webSecurity, prefs.webviewTag, prefs.allowRunningInsecureContent], [false, true, true, true, false, false])
  assert.equal(prefs.plugins, true) // the built-in PDF viewer
  assert.equal(params.partition, WEB_PARTITION)
  assert.equal(guardWebAttach({}, { src: 'file:///etc/hosts' }), false)
  assert.equal(guardWebAttach({}, { src: 'javascript:alert(1)' }), false)
  assert.equal(guardWebAttach({}, {}), true) // blank start
})

test('attach: JavaScript is pinned on (owner and Bot tabs) beside the hardening, even if the renderer asked it off', () => {
  for (const partition of [WEB_PARTITION, 'persist:bot-abc']) {
    const prefs: Record<string, unknown> = { javascript: false }
    assert.equal(guardWebAttach(prefs, { src: 'https://example.com', partition }), true)
    assert.deepEqual([prefs.javascript, prefs.sandbox, prefs.contextIsolation, prefs.nodeIntegration], [true, true, true, false], partition)
  }
})

test('profiles: Private and a named profile attach with their own partition; a malformed one is pinned to Default', () => {
  for (const partition of ['boathouse-web-private', 'persist:boathouse-web-p-abc12345']) {
    const params = { src: 'about:blank', partition }
    assert.equal(isWebPartition(partition), true)
    assert.equal(guardWebAttach({}, params), true)
    assert.equal(params.partition, partition)
  }
  const evil = { src: 'about:blank', partition: 'persist:boathouse-web-p-../x' }
  assert.equal(isWebPartition(evil.partition), false)
  assert.equal(guardWebAttach({}, evil), true)
  assert.equal(evil.partition, WEB_PARTITION)
})

test('popups: a web address opens as a tab, anything else is dropped (permissions: sitePerms.test.ts)', () => {
  assert.deepEqual(webPopup('https://example.com/a'), { open: true, url: 'https://example.com/a' })
  for (const u of ['javascript:void(0)', 'file:///x', 'data:text/html,x', 'chrome://gpu', '']) assert.deepEqual(webPopup(u), { open: false }, u)
})

test('address bar: URL or search', () => {
  assert.equal(webTarget('example.com')!.url, 'https://example.com/')
  assert.equal(webTarget('localhost:3000/a')!.url, 'http://localhost:3000/a')
  assert.equal(webTarget('http://a.com/x?y=1')!.url, 'http://a.com/x?y=1')
  assert.deepEqual(webTarget('best pizza'), { url: 'https://www.google.com/search?q=best%20pizza', search: true })
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'chrome://settings', 'https://u:p@a.com/']) assert.equal(webTarget(bad)!.search, true, bad)
  assert.equal(webTarget('  '), null)
})

test('address bar: bare domain, full URL, words, and one search URL per engine', () => {
  assert.deepEqual(webTarget('github.com'), { url: 'https://github.com/', search: false })
  assert.deepEqual(webTarget('https://github.com/a?b=1'), { url: 'https://github.com/a?b=1', search: false })
  assert.equal(webTarget('hello')!.search, true)
  assert.equal(webTarget('a b.com')!.search, true)
  const want = { google: 'https://www.google.com/search?q=a%20%26%20b', duckduckgo: 'https://duckduckgo.com/?q=a%20%26%20b', bing: 'https://www.bing.com/search?q=a%20%26%20b', brave: 'https://search.brave.com/search?q=a%20%26%20b' } as const
  for (const [engine, url] of Object.entries(want)) assert.equal(webTarget('a & b', engine as keyof typeof want)!.url, url, engine)
  assert.equal(webTarget('example.com', 'bing')!.search, false) // an address never goes to the engine
  assert.equal(searchUrl('x', undefined), 'https://www.google.com/search?q=x')
})

test('downloads: a name cannot leave the folder or overwrite', () => {
  assert.equal(downloadName('../../etc/passwd', () => false), '.._.._etc_passwd'.replace(/^\.+/, ''))
  assert.equal(downloadName('a.pdf', (n) => n === 'a.pdf'), 'a (1).pdf')
  assert.equal(downloadName('', () => false), 'download')
})

const J = (domain: string, name: string, over: object = {}) => ({ name, value: `V_${name}`, domain, path: '/', secure: true, httpOnly: true, session: false, expirationDate: 2_000_000_000, sameSite: 'lax', ...over })
test('logins: example.com includes app.example.com, excludes evil-example.com and example.com.evil.net; expired and other sites out', () => {
  const jar = [J('.example.com', 'a'), J('app.example.com', 'b'), J('evil-example.com', 'c'), J('example.com.evil.net', 'd'), J('notexample.com', 'e'), J('.example.com', 'old', { expirationDate: 5 }), J('.other.org', 'f')]
  assert.deepEqual(cookiesForSite(jar, 'example.com').map((c) => c.name), ['a', 'b'])
  assert.equal(cookiesForSite([J('.example.com', 's', { session: true, expirationDate: undefined })], 'example.com')[0]!.expires, undefined)
  assert.equal(siteOfUrl('https://app.example.co.uk/x'), 'example.co.uk')
  assert.equal(siteOfUrl('https://a.b.example.com/'), 'example.com')
  assert.equal(siteOfUrl('file:///x'), null)
})
test('googleSignedIn: SID or __Secure-1PSID on google.com only; no other site, no expired cookie', () => {
  assert.equal(googleSignedIn([J('.google.com', 'SID')]), true)
  assert.equal(googleSignedIn([J('.google.com', '__Secure-1PSID')]), true)
  assert.equal(googleSignedIn([J('.google.com', 'NID')]), false)
  assert.equal(googleSignedIn([J('.evil-google.com', 'SID'), J('google.com.evil.net', 'SID'), J('.other.org', 'SID')]), false)
  assert.equal(googleSignedIn([J('.google.com', 'SID', { expirationDate: 5 })]), false)
  assert.equal(googleSignedIn([]), false)
})
test('logins back into the tab: only that site is written, host-only cookies stay host-only', () => {
  const c = (host: string) => ({ host, name: 'n', value: 'v', path: '/', secure: true, httpOnly: false, sameSite: 'None' as const, expires: 2_000_000_000 })
  assert.equal(jarDetails(c('.evil-example.com'), 'example.com'), null)
  assert.equal(jarDetails(c('example.com.evil.net'), 'example.com'), null)
  assert.equal(jarDetails(c('app.example.com'), 'example.com')!.domain, undefined)
  assert.deepEqual([jarDetails(c('.example.com'), 'example.com')!.domain, jarDetails(c('.example.com'), 'example.com')!.url, jarDetails(c('.example.com'), 'example.com')!.sameSite], ['.example.com', 'https://example.com/', 'no_restriction'])
})

const press = (key: string, code: string, o: { meta?: boolean; control?: boolean; alt?: boolean; shift?: boolean; type?: string } = {}, mac = true, ownerTab = false) =>
  forwardsKey({ type: 'keyDown', key, code, shift: false, meta: false, control: false, alt: false, ...o }, mac, ownerTab)

test('every app shortcut leaves a page for the app, from the one list in shared/appChords.ts', () => {
  for (const [id, chord] of Object.entries(APP_CHORDS)) {
    const p = chord.split('+'), k = p[p.length - 1]!
    const code = k === '[' ? 'BracketLeft' : k === ']' ? 'BracketRight' : k === '\\' ? 'Backslash' : /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k
    const o = { shift: p.includes('Shift'), alt: p.includes('Alt'), ...(p[0] === 'Ctrl' ? (p[1] === 'Mod' ? { control: true, meta: true } : { control: true }) : { meta: true }) } // Ctrl+Mod is ⌃⌘
    assert.equal(press(k, code, o), true, `${id} ${chord}`)
  }
  assert.equal(press('b', 'KeyB', { meta: true }), true, '⌘B toggles the sidebar even from a page (the owner\'s call over bold)')
  assert.equal(press('b', 'KeyB', { control: true }, false), true, 'Ctrl+B off the Mac')
  assert.equal(press('ß', 'KeyB', { meta: true, alt: true }), true, '⌘⌥B is the Bookmark manager (P94); a coding session tab keeps it for its branch picker in the renderer')
  assert.equal(press('j', 'KeyJ', { meta: true }), false, '⌘J is gone')
  // What the layout, tab and Details keys really send: Shift turns 1 into ! and [ into {, Option+Shift+D into a symbol.
  for (const [key, code] of [['{', 'BracketLeft'], ['}', 'BracketRight'], ['T', 'KeyT'], ['I', 'KeyI'], ['C', 'KeyC'], ['E', 'KeyE'], ['B', 'KeyB']]) assert.equal(press(key!, code!, { meta: true, shift: true }), true, `⌘⇧${code}`)
  assert.equal(press('Î', 'KeyD', { meta: true, shift: true, alt: true }), true, '⌘⌥⇧D Dev mode')
  assert.equal(press('A', 'KeyA', { meta: true, shift: true }), true, '⌘⇧A jumps to the waiting approval from a page too (KeyNav focus-approval)')
  assert.equal(press('A', 'KeyA', { control: true, shift: true }, false), true, 'Ctrl+Shift+A off the Mac')
  assert.equal(press('D', 'KeyD', { meta: true, shift: true }), true, '⌘⇧D bookmarks every page (P94); the stage hands it to a coding tab for its diff')
  assert.equal(press('Tab', 'Tab', { control: true, shift: true }), true, 'Ctrl+Shift+Tab')
  for (const [key, code] of [['¡', 'Digit1'], ['™', 'Digit2'], ['£', 'Digit3'], ['[', 'BracketLeft'], [']', 'BracketRight']]) assert.equal(press(key!, code!, { meta: true, alt: code.startsWith('Digit') }), true, `⌘${code} (⌥ on the digits): layouts, back, forward`)
  assert.equal(press('!', 'Digit1', { meta: true, shift: true }), false, '⌘⇧1 is the system\'s, not the app\'s')
  assert.equal(press('ArrowUp', 'ArrowUp', { meta: true, alt: true }), true, '⌘⌥↑ previous Bot')
  assert.equal(press('Tab', 'Tab', { control: true }), true, 'Ctrl+Tab recent Bots, on the Mac too')
  assert.equal(press('3', 'Digit3', { control: true }), true, 'Ctrl+3 section on the Mac')
  for (const d of ['4', '5', '9']) assert.equal(press(d, `Digit${d}`, { control: true }), false, `Ctrl+${d} stays with the page: only three sections`)
  for (const d of ['1', '9']) assert.equal(press(d, `Digit${d}`, { meta: true }), true, `⌘${d} picks a Bot or site`)
})

test('editing keys, zoom, Esc and every key without ⌘/Ctrl stay with the page', () => {
  for (const [key, code] of [['c', 'KeyC'], ['v', 'KeyV'], ['x', 'KeyX'], ['a', 'KeyA'], ['z', 'KeyZ'], ['p', 'KeyP'], ['s', 'KeyS'], ['=', 'Equal'], ['-', 'Minus'], ['0', 'Digit0'], ['ArrowLeft', 'ArrowLeft'], ['ArrowUp', 'ArrowUp'], ['Tab', 'Tab'], ['Enter', 'Enter'], ['Escape', 'Escape']]) {
    assert.equal(press(key!, code!, { meta: true }), false, `⌘${key}`)
  }
  assert.equal(press('ArrowRight', 'ArrowRight', { meta: true }), false, '⌘→ stays with the page (line end in its fields); no tab switch from inside a page')
  assert.equal(press('ArrowLeft', 'ArrowLeft', { control: true }, false), false, 'Ctrl+← off the Mac')
  assert.equal(press('z', 'KeyZ', { meta: true, shift: true }), false, '⌘⇧Z redo')
  for (const [key, code] of [['b', 'KeyB'], ['t', 'KeyT'], ['.', 'Period'], [',', 'Comma'], ['1', 'Digit1'], ['\\', 'Backslash'], ['[', 'BracketLeft'], ['Tab', 'Tab']]) assert.equal(press(key!, code!), false, `plain ${key}`)
  assert.equal(press('.', 'Period', { control: true }), false, 'Ctrl+. is the page\'s on macOS')
  assert.equal(press('b', 'KeyB', { meta: true, control: true }), false, '⌘ and Ctrl together are not a shortcut')
  assert.equal(press('b', 'KeyB', { meta: true }, false), false, '⌘B off the Mac is not the app\'s (Ctrl is)')
  assert.equal(press('b', 'KeyB', { meta: true, type: 'keyUp' }), false, 'key up never forwards')
  assert.equal(press('b', 'KeyB', { meta: true, shift: true }), true, '⌘⇧B is the layout')
  assert.equal(press('b', 'KeyB', { meta: true, alt: true, shift: true }), false, '⌘⌥⇧B is nobody\'s')
})

test('⌘R is the owner Browser tab\'s only: a Bot tab or a frame keeps it', () => {
  assert.equal(press('r', 'KeyR', { meta: true }, true, true), true)
  assert.equal(press('r', 'KeyR', { meta: true }, true, false), false)
})

test('bot partitions: `persist:bot-<id>` is a web partition and keeps its own session; any other partition is pinned to the owner\'s or left to the Preview guard', () => {
  assert.equal(isWebPartition(WEB_PARTITION), true)
  assert.equal(isWebPartition('persist:bot-abc_1'), true)
  for (const p of ['persist:bot-', 'persist:bot-a/b', 'persist:bot-../boathouse-web', 'persist:bot-' + 'x'.repeat(65), 'bot-abc', 'persist:boathouse-web2', 'preview:abc', '', undefined]) assert.equal(isWebPartition(p), false, String(p))
  const params = { src: 'about:blank', partition: 'persist:bot-abc_1' }
  const prefs: Record<string, unknown> = { preload: '/x.js', nodeIntegration: true, sandbox: false }
  assert.equal(guardWebAttach(prefs, params), true)
  assert.equal(params.partition, 'persist:bot-abc_1')
  assert.deepEqual([prefs.preload, prefs.nodeIntegration, prefs.sandbox, prefs.contextIsolation], [undefined, false, true, true], 'a bot tab is as locked down as the owner\'s')
  const evil = { src: 'about:blank', partition: 'persist:bot-../x' }
  guardWebAttach({}, evil)
  assert.equal(evil.partition, WEB_PARTITION)
  assert.equal(guardWebAttach({}, { src: 'file:///etc/hosts', partition: 'persist:bot-abc' }), false)
})

test('NM-012: web pages keep their own scrollbars, no scrollbar-hiding CSS is injected into a guest page', async () => {
  const guard = await import('./webGuard')
  assert.equal('NO_SCROLLBAR_CSS' in guard, false)
  const { readFileSync } = await import('node:fs')
  for (const f of ['./web.ts', './webGuard.ts']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /::-webkit-scrollbar|NO_SCROLLBAR_CSS|scrollbar-width/, f)
  }
})

test('chromeUA: Electron and the app token are stripped, a plain Chrome UA stays', () => {
  const base = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)'
  const want = `${base} Chrome/130.0.6723.191 Safari/537.36`
  assert.equal(chromeUA(`${base} Boathouse/0.1.0 Chrome/130.0.6723.191 Electron/33.4.11 Safari/537.36`, 'Boathouse'), want)
  assert.equal(chromeUA(`${base} boathouse/0.1.0 Chrome/130.0.6723.191 Electron/33.4.11 Safari/537.36`, 'Boathouse'), want)
  assert.equal(chromeUA(`${base} Boathouse/1.2 Chrome/130.0.6723.191 Electron/33.4.11 Safari/537.36`, 'Boathouse'), want)
  assert.equal(chromeUA(`${base} Chrome/130.0.6723.191 Electron/33.4.11 Safari/537.36`, 'Boathouse'), want)
  assert.equal(chromeUA(want, 'Boathouse'), want) // idempotent
  assert.equal(chromeUA(want, ''), want)
})

test('zoom keys step through Chrome\'s list (25..500), 0 resets to the default, anything else is not a zoom key', () => {
  const pct = (k: string, from: number, reset?: number) => levelPercent(zoomedLevel(k, percentLevel(from), reset)!)
  assert.equal(pct('=', 100), 110); assert.equal(pct('+', 110), 125); assert.equal(pct('=', 125), 150); assert.equal(pct('=', 150), 175)
  assert.equal(pct('-', 100), 90); assert.equal(pct('_', 90), 80)
  assert.equal(pct('=', 500), 500); assert.equal(pct('-', 25), 25) // the ends stay put
  assert.equal(pct('=', 120), 125) // a level set elsewhere snaps to the next step
  assert.equal(zoomedLevel('0', 3), 0); assert.equal(zoomedLevel('0', 3, percentLevel(125)), percentLevel(125))
  for (const k of ['a', '1', 'Enter', 'ArrowUp', '[', '']) assert.equal(zoomedLevel(k, 0), null, k)
})

test('popups: window.open with features is a popup window, target=_blank and ⌘-click are tabs, the rest is dropped', () => {
  assert.deepEqual(popupDecision('https://a.com/oauth', 'new-window', 'width=480,height=600'), { kind: 'popup', width: 480, height: 600 })
  assert.deepEqual(popupDecision('https://a.com/oauth', 'new-window', 'popup'), { kind: 'popup', width: 500, height: 650 })
  assert.deepEqual(popupDecision('https://a.com/', 'new-window', 'height=5000, Width = 50'), { kind: 'popup', width: 200, height: 1600 })
  assert.deepEqual(popupDecision('about:blank', 'new-window', ''), { kind: 'popup', width: 500, height: 650 })
  for (const u of ['file:///etc/hosts', 'javascript:1', 'chrome://gpu', 'data:text/html,x']) assert.deepEqual(popupDecision(u, 'new-window', ''), { kind: 'deny' }, u)
  assert.deepEqual(popupDecision('https://a.com/x', 'foreground-tab', ''), { kind: 'tab', url: 'https://a.com/x', background: false })
  assert.deepEqual(popupDecision('https://a.com/x', 'background-tab', ''), { kind: 'tab', url: 'https://a.com/x', background: true }) // ⌘/Ctrl-click, middle-click
  assert.deepEqual(popupDecision('https://a.com/x', 'new-window', ''), { kind: 'popup', width: 1000, height: 700 }) // shift-click opens a window, as Chrome (was a foreground tab before row chrome-behavior-061)
  for (const d of ['background-tab', 'foreground-tab']) for (const u of ['file:///x', 'javascript:1', 'chrome://gpu', 'data:text/html,x', 'about:blank']) assert.deepEqual(popupDecision(u, d, ''), { kind: 'deny' }, `${d} ${u}`)
  for (const u of ['about:blank', 'file:///x', 'javascript:1']) assert.deepEqual(popupDecision(u, 'foreground-tab', ''), { kind: 'deny' }, u)
  assert.equal(popupDecision('https://a.com/', 'other', '').kind, 'tab')
})

test('popup titles show where the page is; every web tab attach asks main to decide popups', () => {
  assert.equal(popupTitle('https://accounts.google.com/o/oauth2/auth?x=1', 'Sign in'), 'accounts.google.com \u2014 Sign in')
  assert.equal(popupTitle('http://localhost:3000/x', ''), 'localhost:3000')
  assert.equal(popupTitle('about:blank', ''), 'Popup')
  const bot: Record<string, unknown> = { src: 'https://a.com', partition: 'persist:bot-abc123', allowpopups: 'true' }
  const owner: Record<string, unknown> = { src: 'https://a.com', allowpopups: 'true' }
  guardWebAttach({}, bot as never); guardWebAttach({}, owner as never)
  assert.equal(bot.allowpopups, 'true'); assert.equal(owner.allowpopups, 'true')
})

test('googleSignin: only the sign-in host matches, and chromeGlobals fills window.chrome', () => {
  assert.equal(isGoogleSignInHost('accounts.google.com'), true)
  assert.equal(isGoogleSignInHost('ACCOUNTS.google.com'), true)
  for (const h of ['google.com', 'docs.google.com', 'accounts.google.com.evil.test', 'evilaccounts.google.com']) assert.equal(isGoogleSignInHost(h), false)
  const g = globalThis as unknown as { window?: unknown }
  g.window = { chrome: {} }
  chromeGlobals()
  const c = (g.window as { chrome: { app: { isInstalled: boolean }; csi: () => object; loadTimes: () => object } }).chrome
  assert.equal(c.app.isInstalled, false)
  assert.equal(typeof c.csi(), 'object')
  assert.equal(typeof c.loadTimes(), 'object')
  delete g.window
})
