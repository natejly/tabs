import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openLibraryTab } from '../library'
import { showChat } from '../stage'
import { pageCsp } from '../../src/shared/htmlPage'

// HTML files open as real web pages (a web tab in file mode): relative assets load from the file's own folder through a scoped protocol, "point at" sends the element with its file,
// an edit reloads the page and keeps the scroll, and nothing outside the folder (or the data folder) can be read. Fixture files only, a scripted model, no network.
const SHOTS = '/tmp/claude-1001/html-pages'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const HTML = (title: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Pg page</title><link rel="stylesheet" href="pg-style.css"></head><body>
<h1 id="title">${title}</h1><img id="pic" src="pg-pic.png" width="60" height="60" alt="pixel"><p id="note">A note to point at</p><button id="go" onclick="window.fired=1">Go</button>
<div style="height:3000px"></div><script>window.fired=0</script></body></html>`
const CSS = 'body{margin:0;font:20px sans-serif;background:#fff;color:#111} h1{color:rgb(255,0,0);margin:12px} p,button{margin:12px}'
type Env = { url: string; token: string; app: import('@playwright/test').ElectronApplication }
const api = (env: Env) => async (m: string, p: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
  return r.json()
}
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const inGuest = <T,>(env: Env, id: number, js: string) => env.app.evaluate(({ webContents }, [i, code]) => webContents.fromId(i as number)!.executeJavaScript(code as string) as Promise<T>, [id, js] as const)
/** What the page-file session answers for an address, as the page itself would get it (status, content type, policy header). */
const fetchPage = (env: Env, url: string) => env.app.evaluate(async ({ session }, u) => { const r = await session.fromPartition('htmlpage').fetch(u as string).catch(() => null); if (!r) return { status: 0, type: null, csp: null, text: '' }; return { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), text: (await r.text()).slice(0, 200) } }, url)
async function centre(page: Page, env: Env, g: number, sel: string) {
  const r = JSON.parse(await inGuest<string>(env, g, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`)) as { x: number; y: number; width: number; height: number }
  const b = (await page.locator('.web-view').first().boundingBox())!
  const z = await env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)!.getZoomFactor(), g)
  return { x: b.x + (r.x + r.width / 2) * z, y: b.y + (r.y + r.height / 2) * z }
}
test.use({ keys: false, loopback: false }) // loopback off: production's address guard (a page must not reach the app server, loopback or the LAN)

test('an HTML file opens as a styled page; point at sends the element and its file; an edit reloads it; nothing outside its folder is served', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` })
  const call = api(env)
  await page.locator('.rail').waitFor()
  const bot = ((await call('GET', '/api/agents')) as { id: string; name: string }[])[0]!
  const created = await call('POST', '/api/files', { agentId: bot.id, name: 'pg-page.html', text: HTML('Hello page') })
  await call('POST', '/api/files', { agentId: bot.id, name: 'pg-style.css', text: CSS })

  // open it from the Library (a sibling css and image sit beside it)
  const lib = await openLibraryTab(page, bot.name)
  await lib.getByLabel(`Choose files to add to ${bot.name}'s library`, { exact: true }).setInputFiles([{ name: 'pg-pic.png', mimeType: 'image/png', buffer: PNG }])
  await expect(lib.locator('.lib-card-name', { hasText: /^pg-pic\.png$/ })).toBeVisible({ timeout: 30_000 })
  await lib.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^pg-page\.html$/ }) }).getByRole('button').first().dblclick()
  await expect.poll(() => guestOf(env, 'tabspage://'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, 'tabspage://'))!

  // it renders styled, with its image, in a web tab whose address chip is the file
  await expect.poll(() => inGuest<string>(env, g, 'getComputedStyle(document.getElementById("title")).color'), { timeout: 10_000 }).toBe('rgb(255, 0, 0)')
  await expect.poll(() => inGuest<number>(env, g, 'document.getElementById("pic").naturalWidth')).toBe(1)
  await expect(page.locator('.wtb-file')).toContainText('File')
  await expect(page.locator('.wtb-file-name')).toHaveText('pg-page.html')
  await expect(page.locator('.wtb .ab')).toHaveCount(0)
  await shot('page')

  // security: its own session (no app origin, no cookies), the policy header, and nothing outside the folder
  const pageUrl = await inGuest<string>(env, g, 'location.href')
  const origin = pageUrl.replace(/^(tabspage:\/\/[a-f0-9]{32}).*/, '$1')
  expect(await inGuest<string>(env, g, 'typeof require + typeof process + typeof window.desktop')).toBe('undefinedundefinedundefined')
  expect(await inGuest<string>(env, g, 'document.cookie')).toBe('')
  const ok = await fetchPage(env, `${origin}/pg-style.css`)
  expect(ok.status).toBe(200); expect(ok.type).toContain('text/css')
  const doc = await fetchPage(env, pageUrl)
  expect(doc.csp, 'the served policy keeps every request on the page').toBe(pageCsp(false))
  for (const bad of ['/../x', '/%2e%2e/x', '/..%2fx', '/sub/%2e%2e/%2e%2e/x', '/nope.css']) expect((await fetchPage(env, origin + bad)).status, bad).toBe(404)
  expect((await fetchPage(env, 'tabspage://' + '0'.repeat(32) + '/pg-style.css')).status, 'an unregistered origin is cancelled before it is served').toBe(0)
  expect(await inGuest<string>(env, g, 'fetch("/..%2fpg-style.css").then((r) => String(r.status), () => "blocked")')).toBe('404') // the browser itself folds a plain `..` back into the root; an encoded slash reaches the server and is refused
  // no internet by default (a stub proxy stands in for a public host): nothing leaves; "Allow internet for this page" lifts it, still never loopback, the app server, the LAN or a file
  const seen: string[] = []
  const stub = createServer((req, res) => { seen.push(req.url ?? ''); res.setHeader('access-control-allow-origin', '*'); res.end('from-the-internet') })
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r))
  await env.app.evaluate(({ session }, rules) => session.fromPartition('htmlpage').setProxy({ proxyRules: rules as string }), `http=127.0.0.1:${(stub.address() as AddressInfo).port}`)
  const reach = (u: string) => inGuest<string>(env, g, `fetch(${JSON.stringify(u)}).then((r) => r.text(), () => "blocked")`)
  expect(await reach('http://203.0.113.5/data'), 'a page without the switch cannot fetch outside').toBe('blocked')
  expect(await reach('/pg-style.css'), 'its own sibling is still readable').not.toBe('blocked')
  expect(seen, 'nothing reached the network').toEqual([])
  await expect.poll(() => env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)!.isLoading(), g), { timeout: 15_000 }).toBe(false) // the switch re-navigates: let the first load finish so it is not aborted mid-way (ERR_ABORTED -3)
  await page.locator('.wtb-net input[role="switch"]').click()
  await expect.poll(() => inGuest<string>(env, g, 'location.href').then((u) => u.replace(/^(tabspage:\/\/[a-f0-9]{32}).*/, '$1')), { timeout: 15_000 }).not.toBe(origin) // its own origin now
  await expect.poll(() => reach('http://203.0.113.5/data'), { timeout: 15_000 }).toBe('from-the-internet')
  expect(seen).toContain('http://203.0.113.5/data')
  expect(await reach('/pg-style.css'), 'a page with the internet has no sibling files').toBe('Not found')
  for (const u of ['http://127.0.0.1:1/', `http://127.0.0.1:${new URL(env.url).port}/api/health`, env.url + '/api/agents', 'http://192.168.1.10/', 'http://169.254.169.254/latest/meta-data/', 'http://localhost:4000/', 'file:///etc/hostname']) expect(await reach(u), u).toBe('blocked')
  expect(seen.filter((x) => !x.startsWith('http://203.0.113.5/')), 'nothing blocked reached the network').toEqual([])
  // a prevented navigation (a script's location= has no click behind it) must not take the internet away from a page that was given it
  await inGuest(env, g, 'location.href = "https://example.com/away"').catch(() => {})
  await page.waitForTimeout(500)
  expect(await reach('http://203.0.113.5/data'), 'a prevented navigation leaves the network as it was').toBe('from-the-internet')
  const hits = seen.length

  // a folder on this computer: the file's own folder only, no `..`, no symlink out, never the data folder
  const outside = mkdtempSync(join(tmpdir(), 'pg-out-')), site = mkdtempSync(join(tmpdir(), 'pg-site-'))
  writeFileSync(join(outside, 'secret.txt'), 'SECRET'); writeFileSync(join(site, 'index.html'), '<!doctype html><link rel=stylesheet href=a.css><p>hi</p>'); writeFileSync(join(site, 'a.css'), 'p{color:red}')
  symlinkSync(join(outside, 'secret.txt'), join(site, 'link.txt')); symlinkSync(join(env.root, 'data'), join(site, 'dataroot'))
  const opened = await page.evaluate((p) => window.desktop.htmlPage!.open({ kind: 'path', path: p }), join(site, 'index.html'))
  expect(opened.ok).toBe(true)
  const dirOrigin = (opened as { url: string }).url.replace(/^(tabspage:\/\/[a-f0-9]{32}).*/, '$1')
  expect((await fetchPage(env, `${dirOrigin}/a.css`)).status).toBe(200)
  for (const bad of ['/link.txt', '/dataroot/settings.json', '/../' + site.split('/').pop() + '-x', '/%2e%2e/%2e%2e/etc/passwd']) expect((await fetchPage(env, dirOrigin + bad)).status, bad).toBe(404)
  expect((await page.evaluate(() => window.desktop.htmlPage!.open({ kind: 'path', path: '/etc/hostname' }))).ok, 'not an html file').toBe(false)

  // point at: the pick carries the element and the file path (the Bot's page chip, then the stored attachment)
  await page.locator('.wtb .wtb-pick').click()
  await expect(page.locator('.pick-layer')).toBeVisible()
  const c = await centre(page, env, g, '#note')
  await page.mouse.move(c.x - 4, c.y); await page.mouse.move(c.x, c.y)
  await expect(page.locator('.pick-hit .pick-tag')).toHaveText('p')
  await shot('pointing')
  await page.mouse.click(c.x, c.y)
  await expect(page.locator('.pick-layer')).toHaveCount(0)
  await showChat(page)
  await expect(page.locator('.page-chip-el')).toContainText('A note to point at')
  await shot('chip')
  await page.getByRole('textbox', { name: 'Message' }).click()
  await page.keyboard.type('make this bigger')
  await page.keyboard.press('Enter')
  let att: { id: string; web?: { url: string; element?: { selector?: string } } } | undefined
  await expect.poll(async () => {
    const es = ((await call('GET', `/api/agents/${bot.id}/transcript?limit=500`)).entries as { body: { kind: string; attachments?: NonNullable<typeof att>[] } }[]).map((e) => e.body)
    att = es.find((b) => b.kind === 'user_message' && b.attachments?.some((x) => x.web?.element))?.attachments?.[0]
    return !!att
  }, { timeout: 30_000 }).toBe(true)
  expect(att!.web!.url).toBe('library:pg-page.html')
  expect(att!.web!.element!.selector).toBe('#note')
  const body = JSON.stringify(await call('GET', `/api/attachments/${att!.id}`))
  expect(body).toContain('File: pg-page.html'); expect(body).toContain('A note to point at'); expect(body).toContain('<p id=\\"note\\"')
  expect(await inGuest<number>(env, g, 'window.fired'), 'the picking click never reached the page').toBe(0)

  // an edit reloads the page and keeps the scroll
  await page.keyboard.press(`${MOD}+t`) // away and back is not needed: the tab reloads in the background too
  await page.locator('.top-rail .bs-tab', { hasText: 'Pg page' }).locator('[role="tab"]').first().click().catch(() => {})
  await inGuest(env, g, 'window.scrollTo(0, 400)')
  await expect.poll(() => inGuest<number>(env, g, 'window.scrollY')).toBe(400)
  const cur = await call('GET', `/api/files/${created.id}`)
  await call('PUT', `/api/files/${created.id}`, { baseVersion: cur.version, text: HTML('Edited by a Bot') })
  await expect.poll(() => inGuest<string>(env, g, 'document.getElementById("title").textContent'), { timeout: 15_000 }).toBe('Edited by a Bot')
  await expect.poll(() => inGuest<number>(env, g, 'window.scrollY'), { timeout: 5000 }).toBeGreaterThan(300)
  await shot('reloaded')
  expect(await inGuest<string>(env, g, 'fetch("http://203.0.113.5/data").then((r) => r.text(), () => "blocked")'), 'an edited page loses the internet it was given').toBe('blocked')
  expect(seen.length, 'the edited page reached nothing').toBe(hits)
  stub.close()

  // View source and back
  await page.getByRole('button', { name: 'View source' }).click()
  await expect(page.locator('.web-source')).toContainText('Edited by a Bot')
  await shot('source')
  await page.getByRole('button', { name: 'View page' }).click()
  await expect(page.locator('.web-source')).toHaveCount(0)
})

test('a file page with no internet cannot send UDP through WebRTC (STUN/TURN bypass the CSP and webRequest)', async ({ page, env }) => {
  test.setTimeout(120_000)
  const call = api(env)
  await page.locator('.rail').waitFor()
  const bot = ((await call('GET', '/api/agents')) as { id: string; name: string }[])[0]!
  await call('POST', '/api/files', { agentId: bot.id, name: 'rtc-page.html', text: '<!doctype html><title>rtc</title><p>x</p>' })
  let got = 0
  const udp = createSocket('udp4'); udp.on('message', () => { got++ }); await new Promise<void>((r) => udp.bind(0, '127.0.0.1', r))
  const port = udp.address().port
  const lib = await openLibraryTab(page, bot.name)
  await lib.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^rtc-page\.html$/ }) }).getByRole('button').first().dblclick()
  await expect.poll(() => guestOf(env, 'tabspage://'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, 'tabspage://'))!
  await inGuest(env, g, `(()=>{const c=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}',username:'u',credential:'c'}]});c.createDataChannel('d');c.createOffer().then((o)=>c.setLocalDescription(o))})()`).catch(() => {})
  await page.waitForTimeout(4000)
  udp.close()
  expect(got, 'no datagram left the page').toBe(0)
})
